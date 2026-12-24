// Sets up Curve's own Stellar contracts on testnet, in the same shape as mainnet:
// a factory whose admin is a classic 3-of-5 multisig, and one 2-coin pool with liquidity.
//
// The factory and pool code are the mainnet wasm hashes below. That code is already installed
// on testnet, so this script only instantiates it; it never copies Curve's bytes.
// Writ is not affiliated with Curve.
import { Asset, Operation, key, friendbot, submit, invoke, read, deploy, codeExists, sv, log, saveDeployments, deployments, PASSPHRASE } from "./lib.ts";

const FACTORY_WASM = "0738851daec0513310d9714f0d2757002f2a1102c22f3b23e9cf340bd1170834"; // mainnet CC2DWZ5R...KYS5
const POOL_WASM = "a14b7606884d4a493145600c1538052ef7fbd3ab509302c0be54dbeb06c96984"; // mainnet CDBO7EYI...5NJQ
const UNIT = 10_000_000n; // SAC tokens have 7 decimals

const deployer = key("STELLAR_DEPLOYER");
const issuer = key("TOKEN_ISSUER");
const admin = key("CURVE_ADMIN");
const signers = [1, 2, 3, 4, 5].map((i) => key(`CURVE_SIGNER_${i}`));
const three = signers.slice(0, 3);

const d = deployments().curve ?? {};
const save = (patch: Record<string, unknown>) => {
  Object.assign(d, patch);
  saveDeployments({ curve: d });
};

for (const k of [deployer, issuer, admin]) await friendbot(k.publicKey());
log("accounts funded by friendbot");

for (const h of [FACTORY_WASM, POOL_WASM]) {
  if (!(await codeExists(h))) throw new Error(`wasm ${h} is not on testnet (archived or removed)`);
}

// 1. The admin account becomes 3-of-5, like GAZAA5GX...52VQ on mainnet: five signers of weight 1,
//    thresholds 3/3/3, master key weight 0.
if (!d.multisigTx) {
  const ops = [
    ...signers.map((s) => Operation.setOptions({ signer: { ed25519PublicKey: s.publicKey(), weight: 1 } })),
    Operation.setOptions({ masterWeight: 0, lowThreshold: 3, medThreshold: 3, highThreshold: 3 }),
  ];
  const r = await submit(admin, ops);
  save({ admin: admin.publicKey(), signers: signers.map((s) => s.publicKey()), multisigTx: r.hash });
  log("admin is now 3-of-5", r.hash);
}

// 2. Two test assets and their Stellar Asset Contracts. The deployer gets the supply.
const assets = [new Asset("TUSDA", issuer.publicKey()), new Asset("TUSDB", issuer.publicKey())];
if (!d.tokens) {
  await submit(deployer, assets.map((a) => Operation.changeTrust({ asset: a })));
  await submit(issuer, assets.map((a) => Operation.payment({ destination: deployer.publicKey(), asset: a, amount: "1000000" })));
  for (const a of assets) {
    await submit(deployer, Operation.createStellarAssetContract({ asset: a })).catch((e) => {
      if (!String(e).includes("ExistingValue")) throw e;
    });
  }
  save({ tokens: assets.map((a) => ({ code: a.getCode(), issuer: a.getIssuer(), contract: a.contractId(PASSPHRASE) })) });
  log("tokens", d.tokens);
}

// 3. Factory with the multisig as admin and fee receiver.
if (!d.factory) {
  const r = await deploy(deployer, FACTORY_WASM, [sv.addr(admin.publicKey()), sv.addr(admin.publicKey())]);
  save({ factory: r.id, factoryTx: r.hash });
  log("factory", r.id);
}

// 4. The multisig registers the 2-coin pool code and makes it deployable (3 of 5 keys sign).
if (!d.registerTx) {
  const r1 = await invoke(admin.publicKey(), d.factory, "register_implementation", [sv.u32(2), sv.bytes(Buffer.from(POOL_WASM, "hex"))], three);
  const r2 = await invoke(admin.publicKey(), d.factory, "set_implementation_deployable", [sv.u32(2), sv.u32(0), sv.bool(true)], three);
  save({ registerTx: r1.hash, deployableTx: r2.hash });
  log("implementation registered and deployable", r1.hash, r2.hash);
}

// 5. A pool with mainnet's USDT0/USDC settings: A 1000, fee 0.005%, off-peg multiplier 20.
if (!d.pool) {
  const params = sv.struct({
    amplification: sv.i128(1000),
    asset_types: sv.vec([sv.u32(0), sv.u32(0)]),
    coins: sv.vec(d.tokens.map((t: any) => sv.addr(t.contract))),
    fee: sv.i128(500_000),
    ma_exp_time: sv.u64(866),
    methods: sv.vec([]),
    name: sv.str("TUSDA / TUSDB"),
    offpeg_fee_multiplier: sv.i128(200_000_000_000n),
    oracles: sv.vec([]),
    symbol: sv.str("TUSDATUSDB"),
    wasm_hash: sv.bytes(Buffer.from(POOL_WASM, "hex")),
  });
  const r = await invoke(deployer, d.factory, "deploy_plain_pool", [sv.addr(deployer.publicKey()), params]);
  save({ pool: r.result.pool, poolTx: r.hash });
  log("pool", d.pool);
}

// 6. Liquidity: 100,000 of each coin.
if (!d.liquidityTx) {
  const amount = 100_000n * UNIT;
  const r = await invoke(deployer, d.pool, "add_liquidity", [
    sv.addr(deployer.publicKey()),
    sv.vec([sv.i128(amount), sv.i128(amount)]),
    sv.i128(0),
    sv.addr(deployer.publicKey()),
  ]);
  save({ liquidityTx: r.hash });
  log("liquidity added", r.hash);
}

log("factory admin:", await read(d.factory, "admin"));
log("pool fee:", await read(d.pool, "fee"), "A:", await read(d.pool, "a_precise"));
log("quote 1,000 TUSDA -> TUSDB:", await read(d.pool, "get_dy", [sv.u32(0), sv.u32(1), sv.i128(1000n * UNIT)]));
