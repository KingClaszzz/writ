// Shared helpers for the testnet scripts: Stellar RPC, signing, deployments file.
import "dotenv/config";
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RPC_URL = process.env.STELLAR_RPC ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);

/** Asks again when a public RPC is busy. For reads only. */
export async function retry<T>(ask: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await ask();
    } catch (e) {
      if (i === 5) throw e;
      await new Promise((r) => setTimeout(r, 500 * i));
    }
  }
}
// The reads every script uses. A contract's refusal is a normal result here, so it is not asked again.
for (const name of ["simulateTransaction", "getLatestLedger", "getLedgerEntries"] as const) {
  const ask = (server[name] as (...a: unknown[]) => Promise<unknown>).bind(server);
  Object.assign(server, { [name]: (...a: unknown[]) => retry(() => ask(...a)) });
}

export const STELLAR_EID = 40600;
// The vote runs on Arbitrum Sepolia. Ethereum Sepolia (40161) was the first choice; see docs/DESIGN.md.
export const SOURCE_EID = 40231;
export const LANES = { OWNERSHIP: 0, PARAMETER: 1, EMERGENCY: 2 } as const;
export type Lane = keyof typeof LANES;

// ---------- keys and files ----------

export function key(name: string): Keypair {
  const s = process.env[name];
  if (!s) throw new Error(`${name} is not set in .env (run: npm run keys)`);
  return Keypair.fromSecret(s);
}

const DEPLOY_FILE = join(ROOT, "deployments", "testnet.json");

export function deployments(): Record<string, any> {
  return existsSync(DEPLOY_FILE) ? JSON.parse(readFileSync(DEPLOY_FILE, "utf8")) : {};
}

export function saveDeployments(patch: Record<string, any>) {
  mkdirSync(dirname(DEPLOY_FILE), { recursive: true });
  const next = { ...deployments(), ...patch };
  writeFileSync(DEPLOY_FILE, JSON.stringify(next, null, 2) + "\n");
  return next;
}

export function log(...a: unknown[]) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}

// ---------- ScVal builders ----------

export const sv = {
  addr: (a: string) => Address.fromString(a).toScVal(),
  sym: (s: string) => xdr.ScVal.scvSymbol(s),
  str: (s: string) => xdr.ScVal.scvString(s),
  u32: (n: number) => xdr.ScVal.scvU32(n),
  u64: (n: bigint | number) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: bigint | number) => nativeToScVal(BigInt(n), { type: "i128" }),
  bool: (b: boolean) => xdr.ScVal.scvBool(b),
  bytes: (b: Buffer) => xdr.ScVal.scvBytes(b),
  vec: (v: xdr.ScVal[]) => xdr.ScVal.scvVec(v),
  none: () => xdr.ScVal.scvVoid(),
  /** A #[contracttype] struct: a map with keys sorted by name. */
  struct: (o: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(o)
        .sort()
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })),
    ),
};

export type CallSpec = { target: string; func: string; args: xdr.ScVal[] };

/** XDR of Vec<Call>, the body a governance message carries. */
export function encodeBody(calls: CallSpec[]): Buffer {
  return Buffer.from(sv.vec(calls.map((c) => sv.struct({ args: sv.vec(c.args), func: sv.sym(c.func), target: sv.addr(c.target) }))).toXDR());
}

/** Inverse of encodeBody, for display: [{ target, func, args }]. Throws if the bytes are not that shape. */
export function decodeBody(body: Uint8Array): { target: string; func: string; args: unknown[] }[] {
  return scValToNative(xdr.ScVal.fromXDR(Buffer.from(body)));
}

// ---------- transactions ----------

export type Sent = { hash: string; ledger: number; createdAt: number; result: any };

/**
 * Builds, simulates, signs and submits one operation. `source` pays and is the source account;
 * `signers` sign the envelope (defaults to `source`). A classic multisig source passes its signer keys.
 */
export async function submit(source: string | Keypair, ops: xdr.Operation | xdr.Operation[], signers?: Keypair[], sorobanData?: xdr.SorobanTransactionData): Promise<Sent> {
  const srcId = typeof source === "string" ? source : source.publicKey();
  const sign = signers ?? [source as Keypair];
  const list = Array.isArray(ops) ? ops : [ops];
  const account = await server.getAccount(srcId);
  const b = new TransactionBuilder(account, { fee: "10000000", networkPassphrase: PASSPHRASE }).setTimeout(180);
  for (const op of list) b.addOperation(op);
  if (sorobanData) b.setSorobanData(sorobanData);
  let tx = b.build();
  const isSoroban = list.some((op) => ["invokeHostFunction", "extendFootprintTtl", "restoreFootprint"].includes(opType(op)));
  if (isSoroban) {
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
    if (process.env.DEBUG_FEES) console.log("resource fee (stroops):", sim.minResourceFee);
    tx = rpc.assembleTransaction(tx, sim).build();
  }
  tx.sign(...sign);
  const res = await server.sendTransaction(tx);
  if (res.status === "ERROR") throw new Error(`send failed: ${JSON.stringify((res.errorResult as any)?.result)}`);
  const done = await server.pollTransaction(res.hash, { attempts: 90, sleepStrategy: () => 1000 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`tx ${res.hash} ${done.status}${"resultXdr" in done && done.resultXdr ? " " + JSON.stringify((done.resultXdr as any).result) : ""}`);
  }
  const rv = "returnValue" in done && done.returnValue ? scValToNative(done.returnValue) : undefined;
  return { hash: res.hash, ledger: done.ledger, createdAt: Number(done.createdAt), result: rv };
}

export function invoke(source: string | Keypair, contract: string, fn: string, args: xdr.ScVal[], signers?: Keypair[]) {
  return submit(source, new Contract(contract).call(fn, ...args), signers);
}

/** Read-only call through simulation. Returns the native value, throws on contract error. */
export async function read(contract: string, fn: string, args: xdr.ScVal[] = []): Promise<any> {
  // Simulation does not need a funded source account.
  const acct = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: PASSPHRASE }).addOperation(new Contract(contract).call(fn, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

export async function upload(source: Keypair, wasm: Buffer): Promise<string> {
  const h = Buffer.from(hash(wasm)).toString("hex");
  if (await codeExists(h)) return h;
  await submit(source, Operation.uploadContractWasm({ wasm }));
  return h;
}

export async function deploy(source: Keypair, wasmHash: string, args: xdr.ScVal[], salt?: Buffer): Promise<Sent & { id: string }> {
  const s = salt ?? Buffer.from(Keypair.random().rawPublicKey());
  const r = await submit(
    source,
    Operation.createCustomContract({ address: Address.fromString(source.publicKey()), wasmHash: Buffer.from(wasmHash, "hex"), salt: s, constructorArgs: args }),
  );
  return { ...r, id: typeof r.result === "string" ? r.result : contractIdFor(source.publicKey(), s) };
}

export function contractIdFor(deployer: string, salt: Buffer): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(PASSPHRASE)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(Buffer.from(hash(preimage.toXDR())));
}

export async function codeExists(wasmHashHex: string): Promise<boolean> {
  const k = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHashHex, "hex") }));
  const r = await server.getLedgerEntries(k);
  return r.entries.length > 0;
}

export async function friendbot(pub: string) {
  const acct = await server.getAccount(pub).catch(() => null);
  if (acct) return;
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
  if (!r.ok) throw new Error(`friendbot ${pub}: ${r.status}`);
}

export async function latestLedger() {
  return (await server.getLatestLedger()).sequence;
}

export { Asset, Operation, StrKey, xdr, Keypair, Address, scValToNative };

// SDK 17 operations carry `body.type`; older XDR objects expose `body().switch().name`.
function opType(op: any): string {
  return typeof op.body === "function" ? op.body().switch().name : String(op.body?.type);
}
