// Deploys the open demo: a second Writ, same wasm and same Broadcaster code, whose PARAMETER lane
// belongs to OpenBallot, so anyone can vote from the web page without a wallet or funds.
// It has its own Curve factory and pool. It shares no contract with the main deployment.
//   npm run open            deploy, hand Curve's admin to the Agent, then drop every operator role
//   npm run open -- fund    top up the ballot (LayerZero fees) and the relay key (gas)
//   npm run open -- rounds  read every round from both chains into evidence/open.json, no keys needed
// Each step is saved in deployments.open, so a run that stops can be started again.
import { ContractFactory, Contract, JsonRpcProvider, Wallet, getCreateAddress, formatEther, parseEther, ZeroAddress } from "ethers";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ROOT, SOURCE_EID, STELLAR_EID, LANES, key, friendbot, upload, deploy, invoke, read, sv, log, saveDeployments, deployments, contractIdFor, encodeBody, StrKey } from "./lib.ts";
import { EVM_RPC, artifact, evmWallet } from "./evm.ts";

const FACTORY_WASM = "0738851daec0513310d9714f0d2757002f2a1102c22f3b23e9cf340bd1170834"; // the same code as npm run curve
const POOL_WASM = "a14b7606884d4a493145600c1538052ef7fbd3ab509302c0be54dbeb06c96984";
const UNIT = 10_000_000n;
const OFFPEG = 200_000_000_000n;
const FEES = [1_000_000n, 4_000_000n, 10_000_000n]; // 0.01%, 0.04%, 0.10% (1e10 = 100%)
const DELAYS = [60, 60, 0]; // the shortest the Relayer allows
const GAS = 10_000_000n;
const NOBODY = "0x000000000000000000000000000000000000dEaD"; // the EMERGENCY lane is unused here

if (process.argv[2] === "rounds") {
  await rounds();
  process.exit(0);
}

/** What happened in each round, from the ballot's events and the Relayer's items. Nothing is typed in. */
async function rounds() {
  const { open } = deployments();
  const evm = new JsonRpcProvider(EVM_RPC);
  const ballot = new Contract(open.ballot, ["event Closed(uint64 indexed round, uint8 choice, uint32[3] tally, bytes32 guid)"], evm);
  const out = [];
  for (const e of (await ballot.queryFilter("Closed", open.ballotBlock)) as any[]) {
    const it = await read(open.relayer, "item", [sv.u32(LANES.PARAMETER), sv.u64(e.args.round)]);
    const sentAt = (await evm.getBlock(e.blockNumber))!.timestamp;
    const seconds = (t: unknown) => (Number(t) ? Number(t) - sentAt : null);
    out.push({
      round: Number(e.args.round) + 1,
      tally: e.args.tally.map(Number),
      fee: open.fees[Number(e.args.choice)],
      closeTx: e.transactionHash,
      sentAt: new Date(sentAt * 1000).toISOString(),
      status: it ? it.status[0] : "not delivered yet",
      arrivedAfterSeconds: it ? seconds(it.queued_at) : null,
      doneAfterSeconds: it ? seconds(it.done_at) : null,
    });
  }
  writeFileSync(join(ROOT, "evidence", "open.json"), JSON.stringify({ readAt: new Date().toISOString(), ballot: open.ballot, relayer: open.relayer, rounds: out }, null, 2) + "\n");
  for (const r of out) log(`round ${r.round}: ${r.tally.join("/")} -> fee ${r.fee}, ${r.status}, arrived after ${r.arrivedAfterSeconds} s, done after ${r.doneAfterSeconds} s`);
}

const deployer = key("STELLAR_DEPLOYER");
const guardian = key("STELLAR_GUARDIAN");
const w = evmWallet();
const relay = new Wallet(process.env.BALLOT_RELAY_KEY ?? "", w.provider);
const D = deployments();
const o = D.open ?? {};
const save = (patch: Record<string, unknown>) => {
  Object.assign(o, patch);
  saveDeployments({ open: o });
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fund() {
  for (const [to, target] of [[o.ballot, "0.007"], [relay.address, "0.002"]] as const) {
    const missing = parseEther(target) - (await w.provider!.getBalance(to));
    if (missing <= 0n) continue;
    const r = await (await w.sendTransaction({ to, value: missing })).wait();
    log("sent", formatEther(missing), "Arbitrum Sepolia ETH to", to, r!.hash);
  }
}
if (process.argv[2] === "fund") {
  await fund();
  process.exit(0);
}

// 1. Curve's factory and a pool, like npm run curve. The deployer is the first admin; step 5 hands it over.
await friendbot(deployer.publicKey());
const me = sv.addr(deployer.publicKey());
if (!o.factory) {
  const r = await deploy(deployer, FACTORY_WASM, [me, me]);
  save({ factory: r.id, factoryTx: r.hash });
}
if (!o.pool) {
  await invoke(deployer, o.factory, "register_implementation", [sv.u32(2), sv.bytes(Buffer.from(POOL_WASM, "hex"))]);
  await invoke(deployer, o.factory, "set_implementation_deployable", [sv.u32(2), sv.u32(0), sv.bool(true)]);
  const params = sv.struct({
    amplification: sv.i128(1000),
    asset_types: sv.vec([sv.u32(0), sv.u32(0)]),
    coins: sv.vec(D.curve.tokens.map((t: any) => sv.addr(t.contract))),
    fee: sv.i128(FEES[0]),
    ma_exp_time: sv.u64(866),
    methods: sv.vec([]),
    name: sv.str("TUSDA / TUSDB open"),
    offpeg_fee_multiplier: sv.i128(OFFPEG),
    oracles: sv.vec([]),
    symbol: sv.str("TUSDOPEN"),
    wasm_hash: sv.bytes(Buffer.from(POOL_WASM, "hex")),
  });
  const r = await invoke(deployer, o.factory, "deploy_plain_pool", [me, params]);
  save({ pool: r.result.pool, poolTx: r.hash });
}
if (!o.liquidityTx) {
  const a = sv.i128(100_000n * UNIT);
  const r = await invoke(deployer, o.pool, "add_liquidity", [me, sv.vec([a, a]), sv.i128(0), me]);
  save({ liquidityTx: r.hash });
}
log("factory", o.factory, "pool", o.pool);

// 2. Agent and Relayer. OWNERSHIP can only accept the factory; PARAMETER can only set the pool fee.
if (!o.relayer) {
  const agentHash = await upload(deployer, readFileSync(join(ROOT, "contracts", "wasm", "writ_agent.wasm")));
  const relayerHash = await upload(deployer, readFileSync(join(ROOT, "contracts", "wasm", "writ_relayer.wasm")));
  const scopes = [
    { lane: LANES.OWNERSHIP, target: o.factory, func: "accept_transfer_ownership" },
    { lane: LANES.PARAMETER, target: o.pool, func: "set_new_fee" },
  ];
  const salt = Buffer.from(Keypair.random().rawPublicKey());
  const agent = await deploy(deployer, agentHash, [sv.addr(contractIdFor(deployer.publicKey(), salt))]);
  const relayer = await deploy(deployer, relayerHash, [
    me,
    sv.addr(D.writ.endpoint),
    me,
    sv.addr(agent.id),
    sv.addr(guardian.publicKey()),
    sv.vec(DELAYS.map((d) => sv.u64(d))),
    sv.vec(scopes.map((s) => sv.struct({ func: sv.sym(s.func), lane: sv.u32(s.lane), target: sv.addr(s.target) }))),
  ], salt);
  save({ endpoint: D.writ.endpoint, agent: agent.id, agentTx: agent.hash, agentWasm: agentHash, relayer: relayer.id, relayerTx: relayer.hash, relayerWasm: relayerHash, guardian: guardian.publicKey(), delays: DELAYS, scopes });
}
log("agent", o.agent, "relayer", o.relayer);

// 3. Broadcaster and OpenBallot, which name each other: the ballot's address is known in advance.
if (!o.ballot) {
  const nonce = await w.getNonce();
  const ballotAt = getCreateAddress({ from: w.address, nonce: nonce + 1 });
  const B = artifact("Broadcaster"), O = artifact("OpenBallot");
  const b = await new ContractFactory(B.abi, B.bytecode, w).deploy(D.evm.endpoint, w.address, STELLAR_EID, w.address, ballotAt, NOBODY);
  await b.deploymentTransaction()!.wait();
  const bodies = FEES.map((f) => encodeBody([{ target: o.pool, func: "set_new_fee", args: [sv.i128(f), sv.i128(OFFPEG)] }]));
  const c = await new ContractFactory(O.abi, O.bytecode, w).deploy(await b.getAddress(), GAS, bodies);
  const rc = await c.deploymentTransaction()!.wait();
  if ((await c.getAddress()) !== ballotAt) throw new Error("the ballot is not at the address the Broadcaster expects");
  save({ broadcaster: await b.getAddress(), broadcasterTx: b.deploymentTransaction()!.hash, ballot: ballotAt, ballotTx: rc!.hash, ballotBlock: rc!.blockNumber, fees: FEES.map(String), offpegFeeMultiplier: String(OFFPEG) });
}
log("broadcaster", o.broadcaster, "ballot", o.ballot);

// 4. Peers, both ways.
const b = new Contract(o.broadcaster, artifact("Broadcaster").abi, w);
if (!o.peersSet) {
  await (await b.setPeer(STELLAR_EID, "0x" + Buffer.from(StrKey.decodeContract(o.relayer)).toString("hex"))).wait();
  const peer = Buffer.alloc(32);
  Buffer.from(o.broadcaster.slice(2), "hex").copy(peer, 12);
  await invoke(deployer, o.relayer, "set_peer", [sv.u32(SOURCE_EID), sv.bytes(peer), me]);
  save({ peersSet: true });
}

// 5. The factory's admin moves to the Agent: the deployer offers it, one OWNERSHIP message accepts it.
if (!o.commitTx) {
  const r = await invoke(deployer, o.factory, "commit_transfer_ownership", [sv.addr(o.agent), sv.u64(Math.floor(Date.now() / 1000) + 3 * 86_400)]);
  save({ commitTx: r.hash });
}
if (!o.acceptSendTx) {
  const body = encodeBody([{ target: o.factory, func: "accept_transfer_ownership", args: [] }]);
  const r = await (await b.broadcast(body, 0, GAS, { value: await b.quote(body, GAS) })).wait();
  save({ acceptSendTx: r.hash });
}
if (!o.acceptTx) {
  log("accept message sent", o.acceptSendTx, "waiting for Stellar");
  for (let i = 0; ; i++) {
    const it = await read(o.relayer, "item", [sv.u32(LANES.OWNERSHIP), sv.u64(0)]);
    if (it && Date.now() / 1000 > Number(it.eta) + 6) break;
    if (i > 60) throw new Error("not delivered in 5 minutes: npm run deliver -- " + o.acceptSendTx + " --open, then npm run open again");
    await sleep(5000);
  }
  const r = await invoke(deployer, o.relayer, "execute", [sv.u32(LANES.OWNERSHIP), sv.u64(0)]);
  save({ acceptTx: r.hash });
}
log("factory admin:", await read(o.factory, "admin"));

// 6. Nobody can change peers, DVNs or the Relayer after this.
if (!o.lockedAt) {
  await invoke(deployer, o.relayer, "set_delegate", [sv.none(), me]);
  await invoke(deployer, o.relayer, "renounce_ownership", []);
  await (await b.setDelegate(ZeroAddress)).wait();
  await (await b.renounceOwnership()).wait();
  save({ lockedAt: new Date().toISOString() });
}
log("Relayer owner:", (await read(o.relayer, "owner")) ?? "none", "| Broadcaster owner:", await b.owner());
await fund();
log("open demo is ready");
