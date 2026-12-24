// Live reads: Soroban simulations on testnet and mainnet, Horizon accounts, LayerZero Scan.
import { EVM_EID } from "./data";
import { Account, Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const MAINNET_RPC = "https://mainnet.sorobanrpc.com";
const HORIZON = { testnet: "https://horizon-testnet.stellar.org", mainnet: "https://horizon.stellar.org" };
const LZ_API = "https://scan-testnet.layerzero-api.com/v1";

type Net = "testnet" | "mainnet";
const servers: Record<Net, rpc.Server> = { testnet: new rpc.Server(TESTNET_RPC), mainnet: new rpc.Server(MAINNET_RPC) };
const passphrase: Record<Net, string> = { testnet: Networks.TESTNET, mainnet: Networks.PUBLIC };
// Simulation needs a source account in the envelope, not a funded one.
const source = Keypair.random().publicKey();

export const arg = {
  u32: (n: number) => xdr.ScVal.scvU32(n),
  u64: (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" }),
  addr: (a: string) => Address.fromString(a).toScVal(),
  sym: (s: string) => xdr.ScVal.scvSymbol(s),
};

export interface Read {
  val: xdr.ScVal | null;
  ledger: number;
}

/** A read-only contract call through simulateTransaction. Throws with the host error on a contract error. */
export async function simulate(net: Net, contract: string, fn: string, args: xdr.ScVal[] = []): Promise<Read> {
  const tx = new TransactionBuilder(new Account(source, "0"), { fee: "100", networkPassphrase: passphrase[net] })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  for (let i = 1; ; i++) {
    try {
      const sim = await servers[net].simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error.split("\n")[0]);
      return { val: sim.result ? sim.result.retval : null, ledger: sim.latestLedger };
    } catch (e: any) {
      // The contract's own answer is final. A busy public RPC ("preflight queue full") is worth asking again.
      if (i === 4 || String(e?.message).startsWith("HostError")) throw e;
      await new Promise((r) => setTimeout(r, i * 700));
    }
  }
}

export const native = (v: xdr.ScVal | null): any => (v ? scValToNative(v) : null);

/** A contract instance on testnet: when it expires and which wasm it runs. */
export interface Instance {
  liveUntil: number;
  latest: number;
  wasmHash: string | null;
}
export async function instance(id: string): Promise<Instance> {
  const s = servers.testnet;
  const [e, l] = await Promise.all([s.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent), s.getLatestLedger()]);
  const d = e.val;
  if (d.type !== "contractData" || d.contractData.val.type !== "scvContractInstance") throw new Error("not a contract instance");
  const exe = d.contractData.val.instance.executable;
  const wasm = exe.type === "contractExecutableWasm" ? Array.from(exe.wasmHash.value, (x) => x.toString(16).padStart(2, "0")).join("") : null;
  return { liveUntil: e.liveUntilLedgerSeq ?? 0, latest: l.sequence, wasmHash: wasm };
}

// ---------- Arbitrum Sepolia ----------

export const EVM_RPC = "https://sepolia-rollup.arbitrum.io/rpc";

const EVM_BACKUP = "https://arbitrum-sepolia-rpc.publicnode.com";

/** One JSON-RPC call on Arbitrum Sepolia. Asks a second public RPC when the first does not answer. */
export async function evmRpc(method: string, params: unknown[]): Promise<any> {
  let last: unknown;
  for (const url of [EVM_RPC, EVM_BACKUP, EVM_RPC]) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json();
      if (!j.error) return j.result;
      last = new Error(j.error.message ?? `${method} failed`);
      if (j.error.code === 3) break; // the contract reverted
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** eth_call on Arbitrum Sepolia; returns the raw 0x result. */
export async function ethCall(to: string, data: string): Promise<string> {
  return String(await evmRpc("eth_call", [{ to, data }, "latest"]));
}

/** Runs tasks with at most `n` in flight, so one page load does not open dozens of requests at once. */
export async function pool<T>(tasks: (() => Promise<T>)[], n = 6): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  return out;
}

// ---------- the Relayer's Item ----------

export interface CallArg {
  type: string;
  value: string;
}
export interface Call {
  target: string;
  func: string;
  args: CallArg[];
}
export interface Item {
  status: "Queued" | "Executed" | "Cancelled" | "Expired" | "Rejected";
  reason: number;
  guid: string;
  bodyHash: string;
  calls: Call[];
  callsXdrHex: string;
  deadline: number;
  eta: number;
  queuedAt: number;
  queuedLedger: number;
  doneAt: number;
  doneLedger: number;
}

const hex = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// SDK 17 XDR values are tagged classes: read `.type`, then the field it names.
const mapOf = (v: xdr.ScVal) => (v.type === "scvMap" ? (v.map ?? []) : []);
const vecOf = (v: xdr.ScVal) => (v.type === "scvVec" ? (v.vec ?? []) : []);
const symOf = (v: xdr.ScVal) => (v.type === "scvSymbol" ? v.sym.toString() : "");

function field(m: xdr.ScVal, key: string): xdr.ScVal {
  const e = mapOf(m).find((x) => symOf(x.key) === key);
  if (!e) throw new Error(`Item has no field ${key}`);
  return e.val;
}

function argOf(v: xdr.ScVal): CallArg {
  const type = v.type.replace(/^scv/, "").toLowerCase();
  const n = scValToNative(v);
  let value: string;
  if (n instanceof Uint8Array) value = hex(n);
  else if (typeof n === "bigint" || typeof n === "number" || typeof n === "boolean") value = String(n);
  else if (typeof n === "string") value = n;
  else value = JSON.stringify(n, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
  return { type, value };
}

/** Parses Option<Item> from relayer.item(). Keeps call arguments as typed values. */
export function parseItem(v: xdr.ScVal | null): Item | null {
  if (!v || v.type === "scvVoid") return null;
  const callsVal = field(v, "calls");
  const calls: Call[] = vecOf(callsVal).map((c) => ({
    target: scValToNative(field(c, "target")),
    func: symOf(field(c, "func")),
    args: vecOf(field(c, "args")).map(argOf),
  }));
  const st = scValToNative(field(v, "status"));
  const num = (k: string) => Number(scValToNative(field(v, k)));
  return {
    status: (Array.isArray(st) ? st[0] : st) as Item["status"],
    reason: num("reason"),
    guid: hex(scValToNative(field(v, "guid"))),
    bodyHash: hex(scValToNative(field(v, "body_hash"))),
    calls,
    callsXdrHex: callsVal.toXdr("hex"),
    deadline: num("deadline"),
    eta: num("eta"),
    queuedAt: num("queued_at"),
    queuedLedger: num("queued_ledger"),
    doneAt: num("done_at"),
    doneLedger: num("done_ledger"),
  };
}

// ---------- Horizon ----------

export interface ClassicAccount {
  id: string;
  thresholds: { low: number; med: number; high: number };
  signers: { key: string; weight: number }[];
  lastModified: string;
}

export async function account(net: Net, id: string): Promise<ClassicAccount> {
  const r = await fetch(`${HORIZON[net]}/accounts/${id}`);
  if (!r.ok) throw new Error(`Horizon ${net} answered ${r.status} for ${id}`);
  const j = await r.json();
  return {
    id,
    thresholds: { low: j.thresholds.low_threshold, med: j.thresholds.med_threshold, high: j.thresholds.high_threshold },
    signers: (j.signers ?? []).map((s: any) => ({ key: s.key, weight: s.weight })),
    lastModified: j.last_modified_time,
  };
}

// ---------- LayerZero Scan (testnet) ----------

export interface LzMsg {
  guid: string;
  status: string; // CONFIRMING, INFLIGHT, DELIVERED, FAILED, ...
  statusMessage: string;
  srcTx?: string;
  srcTs?: number;
  dvnStatus?: string;
  dvnTs?: number;
  dvnNames: string[];
  dstTx?: string;
  dstTs?: number;
  dstStatus?: string;
  lane?: number;
  nonce?: number;
}

function parseLz(m: any): LzMsg {
  const dvns = Object.values(m?.verification?.dvn?.dvns ?? {}) as any[];
  const dvnTs = dvns.map((d) => Number(d?.blockTimestamp)).filter((t) => t > 0);
  const out: LzMsg = {
    guid: String(m?.guid ?? ""),
    status: String(m?.status?.name ?? "UNKNOWN"),
    statusMessage: String(m?.status?.message ?? ""),
    srcTx: m?.source?.tx?.txHash,
    srcTs: Number(m?.source?.tx?.blockTimestamp) || undefined,
    dvnStatus: m?.verification?.dvn?.status,
    dvnTs: dvnTs.length ? Math.max(...dvnTs) : undefined,
    dvnNames: m?.config?.inboundConfig?.requiredDVNNames ?? [],
    dstTx: m?.destination?.tx?.txHash,
    dstTs: Number(m?.destination?.tx?.blockTimestamp) || undefined,
    dstStatus: m?.destination?.status,
  };
  // Writ message = version (1) | lane (1) | nonce (8, big-endian) | deadline (8) | body.
  const p: string | undefined = m?.source?.tx?.payload;
  if (typeof p === "string" && /^0x01[0-9a-f]{34}/i.test(p)) {
    out.lane = parseInt(p.slice(4, 6), 16);
    out.nonce = Number(BigInt("0x" + p.slice(6, 22)));
  }
  return out;
}

async function lzGet(path: string): Promise<LzMsg[]> {
  const r = await fetch(LZ_API + path);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`LayerZero Scan answered ${r.status}`);
  const j = await r.json();
  return Array.isArray(j?.data) ? j.data.map(parseLz) : [];
}

/** Every message the Broadcaster sent, newest first (first page of 100). */
export const lzByOapp = (broadcaster: string) => lzGet(`/messages/oapp/${EVM_EID}/${broadcaster.toLowerCase()}?limit=100`);
export const lzByTx = (tx: string) => lzGet(`/messages/tx/${tx}`);
