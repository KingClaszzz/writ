// One place that holds what the page has read, refreshes it, and tells the views.
import { D, LANES, MAINNET, PREV, REASONS, RUNS, EVM_EID, VERSIONS, laneId, versionOf, type LaneName, type Run } from "./data";
import { account, arg, lzByOapp, lzByTx, native, parseItem, pool, simulate, type ClassicAccount, type Item, type LzMsg } from "./chain";

export const REFRESH_MS = 15_000;

export interface Core {
  ledger: number;
  readAt: number; // ms
  agent: string;
  guardian: string;
  owner: string | null;
  peer: string | null; // bytes32 hex
  delays: number[];
  nonces: [number, number][]; // per lane: (next to queue, lowest not final)
  agentRelayer: string | null;
  pool: { fee: bigint | null; offpeg: bigint | null; aPrecise: bigint | null; quote: bigint | null };
  factory: { admin: string | null; feeReceiver: string | null; futureAdmin: { admin: string; deadline: number } | null };
}

export interface Mainnet {
  ledger: number;
  readAt: number;
  admin: string | null;
  futureAdmin: string | null;
  account: ClassicAccount | null;
}

export type State = "executed" | "waiting" | "inflight" | "refused" | "cancelled" | "expired";
export type Group = "executed" | "waiting" | "stopped";
export const groupOf = (s: State): Group => (s === "executed" ? "executed" : s === "waiting" || s === "inflight" ? "waiting" : "stopped");

export interface Msg {
  id: string; // "parameter-0" on the live Relayer, "v2-parameter-0" on an earlier one
  relayer: string;
  ver: string; // "v3"
  current: boolean;
  lane: LaneName;
  laneId: number;
  nonce: number;
  item: Item | null;
  run: Run | null;
  lz: LzMsg | null;
  state: State;
  sentAt: number | null; // unix seconds, Arbitrum Sepolia block time
  srcTx: string | null; // the Arbitrum Sepolia transaction that called broadcast
}

/** What a simulation of execute(lane, nonce) on the item's own Relayer says right now. */
export interface Ready {
  ok: boolean;
  error: string | null;
  ledger: number;
}

export const S = {
  started: false,
  core: null as Core | null,
  coreError: null as string | null,
  /** Keyed by message id. Ids of the live Relayer have no version prefix. */
  items: new Map<string, Item>(),
  itemAt: new Map<string, { relayer: string; lane: number; nonce: number }>(),
  /** relayer.peer(Arbitrum Sepolia) of each earlier Relayer that has messages, read live. */
  peers: new Map<string, string | null>(),
  itemsRead: false,
  ready: new Map<string, Ready>(),
  lz: [] as (LzMsg & { relayer: string })[],
  lzError: null as string | null,
  lzRead: false,
  mainnet: null as Mainnet | null,
  mainnetError: null as string | null,
};

const listeners = new Set<() => void>();
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const emit = () => listeners.forEach((f) => f());

/** "parameter-0" on the live Relayer, "v2-parameter-0" on an earlier one. */
export function msgId(relayer: string, lane: number, nonce: number) {
  const v = versionOf(relayer);
  const pre = v?.current ? "" : `${v?.tag ?? relayer.slice(0, 6).toLowerCase()}-`;
  return `${pre}${LANES[lane].toLowerCase()}-${nonce}`;
}
const FINAL = new Set(["Executed", "Cancelled", "Expired", "Rejected"]);
const R = D.writ.relayer;
const hexOf = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Earlier Relayers whose messages the page shows: the one just replaced, and any a run names. */
const OTHERS = [...new Set([PREV?.relayer, ...RUNS.map((r) => r.relayer)])].filter((r): r is string => !!r && r !== R);
/** The Relayer a run went to. A run without the field is from before v3 recorded it. */
export const runRelayer = (r: Run) => r.relayer ?? R;

async function maybe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

async function readCore(): Promise<Core> {
  const lanes = [0, 1, 2];
  const [agent, guardian, owner, peer, agentRelayer, ...rest] = await Promise.all([
    simulate("testnet", R, "agent"),
    simulate("testnet", R, "guardian"),
    simulate("testnet", R, "owner"),
    simulate("testnet", R, "peer", [arg.u32(EVM_EID)]),
    maybe(simulate("testnet", D.writ.agent, "relayer")),
    ...lanes.map((l) => simulate("testnet", R, "nonces", [arg.u32(l)])),
    ...lanes.map((l) => simulate("testnet", R, "delay", [arg.u32(l)])),
  ]);
  const nonces = rest.slice(0, 3).map((r) => (native(r!.val) as bigint[]).map(Number) as [number, number]);
  const delays = rest.slice(3, 6).map((r) => Number(native(r!.val)));
  const P = D.curve.pool, F = D.curve.factory;
  const [fee, offpeg, a, quote, admin, future, receiver] = await Promise.all([
    maybe(simulate("testnet", P, "fee")),
    maybe(simulate("testnet", P, "offpeg_fee_multiplier")),
    maybe(simulate("testnet", P, "a_precise")),
    maybe(simulate("testnet", P, "get_dy", [arg.u32(0), arg.u32(1), arg.i128(10_000_000_000n)])),
    maybe(simulate("testnet", F, "admin")),
    maybe(simulate("testnet", F, "future_admin")),
    maybe(simulate("testnet", F, "fee_receiver")),
  ]);
  const big = (r: { val: any } | null) => (r ? (native(r.val) as bigint) : null);
  const peerBytes = native(peer.val) as Uint8Array | null;
  const fut = future ? native(future.val) : null;
  return {
    ledger: Math.max(agent.ledger, fee?.ledger ?? 0),
    readAt: Date.now(),
    agent: native(agent.val),
    guardian: native(guardian.val),
    owner: native(owner.val),
    peer: peerBytes ? hexOf(peerBytes) : null,
    delays,
    nonces,
    agentRelayer: agentRelayer ? native(agentRelayer.val) : null,
    pool: { fee: big(fee), offpeg: big(offpeg), aPrecise: big(a), quote: big(quote) },
    factory: {
      admin: admin ? native(admin.val) : null,
      feeReceiver: receiver ? native(receiver.val) : null,
      futureAdmin: fut ? { admin: String(fut.admin), deadline: Number(fut.deadline) } : null,
    },
  };
}

async function readNonces(relayer: string): Promise<number[]> {
  const r = await Promise.all([0, 1, 2].map((l) => simulate("testnet", relayer, "nonces", [arg.u32(l)])));
  return r.map((x) => Number((native(x.val) as bigint[])[0]));
}

async function readItems(core: Core) {
  const lists: [string, number[]][] = [[R, core.nonces.map(([next]) => next)]];
  // Earlier Relayers keep their own queues: read them from that Relayer, not the live one.
  for (const rel of OTHERS) {
    const [next, peer] = await Promise.all([maybe(readNonces(rel)), S.peers.has(rel) ? null : maybe(simulate("testnet", rel, "peer", [arg.u32(EVM_EID)]))]);
    if (peer) {
      const b = native(peer.val) as Uint8Array | null;
      S.peers.set(rel, b ? hexOf(b) : null);
    }
    if (next) lists.push([rel, next]);
  }
  const tasks: (() => Promise<void>)[] = [];
  for (const [rel, nexts] of lists) {
    nexts.forEach((next, lane) => {
      for (let n = 0; n < next; n++) {
        const key = msgId(rel, lane, n);
        const have = S.items.get(key);
        if (have && FINAL.has(have.status)) continue; // a final item never changes
        tasks.push(async () => {
          const it = parseItem((await simulate("testnet", rel, "item", [arg.u32(lane), arg.u64(n)])).val);
          if (it) {
            S.items.set(key, it);
            S.itemAt.set(key, { relayer: rel, lane, nonce: n });
          }
        });
      }
    });
  }
  await pool(tasks);
  S.itemsRead = true;
}

/** A queued item past its eta: simulate execute(lane, nonce) on its own Relayer, so "ready" is a read, not a guess. */
async function readReady() {
  const now = Date.now() / 1000;
  const due = [...S.items].filter(([, it]) => it.status === "Queued" && now >= it.eta && now <= it.deadline);
  for (const id of [...S.ready.keys()]) if (!due.some(([k]) => k === id)) S.ready.delete(id);
  await pool(
    due.map(([id]) => async () => {
      const at = S.itemAt.get(id);
      if (!at) return;
      try {
        const r = await simulate("testnet", at.relayer, "execute", [arg.u32(at.lane), arg.u64(at.nonce)]);
        S.ready.set(id, { ok: true, error: null, ledger: r.ledger });
      } catch (e) {
        const msg = String((e as Error).message ?? e);
        // Only a host error is an answer; a network error leaves the last answer in place.
        if (/HostError|Error\(/.test(msg)) S.ready.set(id, { ok: false, error: msg, ledger: 0 });
      }
    }),
  );
}

/** A failed simulation in words: the Writ reason when the code is one, else the contract error as reported. */
export function failure(error: string | null): string {
  const code = /Error\(Contract, #(\d+)\)/.exec(error ?? "")?.[1];
  if (code) {
    const r = REASONS[Number(code)];
    return r ? `${code} ${r.name}, ${r.text.charAt(0).toLowerCase()}${r.text.slice(1).replace(/\.$/, "")}` : `contract error ${code}`;
  }
  const t = (error ?? "").trim();
  return t ? (t.length > 160 ? `${t.slice(0, 160)}…` : t) : "no reason given";
}

async function readLz() {
  // Every Broadcaster on Arbitrum Sepolia, each tagged with the Relayer it sends to.
  const sources = VERSIONS.filter((v) => v.arbitrum && v.broadcaster && (v.current || OTHERS.includes(v.relayer)));
  if (sources.length) {
    S.lz = (await Promise.all(sources.map(async (v) => (await lzByOapp(v.broadcaster!)).map((m) => ({ ...m, relayer: v.relayer }))))).flat();
  } else {
    // No Broadcaster in the deployment file yet: look up only the runs in the evidence file.
    const runs = RUNS.filter((r) => r.evm?.executeTx);
    S.lz = (await pool(runs.map((r) => async () => (await lzByTx(r.evm.executeTx!)).map((m) => ({ ...m, relayer: runRelayer(r) }))))).flat();
  }
  S.lzRead = true;
}

export async function readMainnet() {
  try {
    const [admin, future, acct] = await Promise.all([
      simulate("mainnet", MAINNET.factory, "admin"),
      simulate("mainnet", MAINNET.factory, "future_admin"),
      account("mainnet", MAINNET.admin),
    ]);
    const fut = native(future.val);
    S.mainnet = { ledger: admin.ledger, readAt: Date.now(), admin: native(admin.val), futureAdmin: fut ? String(fut.admin) : null, account: acct };
    S.mainnetError = null;
  } catch (e) {
    S.mainnetError = String((e as Error).message ?? e);
  }
  emit();
}

let busy = false;
export async function refresh() {
  if (busy) return;
  busy = true;
  try {
    const core = await readCore();
    S.core = core;
    S.coreError = null;
    await readItems(core);
    await readReady();
  } catch (e) {
    S.coreError = String((e as Error).message ?? e);
  }
  try {
    await readLz();
    S.lzError = null;
  } catch (e) {
    S.lzError = String((e as Error).message ?? e);
  }
  busy = false;
  emit();
}

export function start() {
  if (S.started) return;
  S.started = true;
  refresh();
  readMainnet();
  setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, REFRESH_MS);
}

// ---------- messages: the Stellar items, the LayerZero messages and the evidence runs, joined ----------

function stateOf(item: Item | null, run: Run | null, lz: LzMsg | null): State {
  const s = item?.status ?? (lz ? undefined : run?.stellar?.status);
  switch (s) {
    case "Executed":
      return "executed";
    case "Queued":
      return "waiting";
    case "Rejected":
      return "refused";
    case "Cancelled":
      return "cancelled";
    case "Expired":
      return "expired";
  }
  return "inflight";
}

export function messages(): Msg[] {
  const byId = new Map<string, { relayer: string; lane: number; nonce: number; item: Item | null; run: Run | null; lz: LzMsg | null }>();
  const slot = (relayer: string, lane: number, nonce: number) => {
    const id = msgId(relayer, lane, nonce);
    if (!byId.has(id)) byId.set(id, { relayer, lane, nonce, item: null, run: null, lz: null });
    return byId.get(id)!;
  };
  for (const [id, item] of S.items) {
    const at = S.itemAt.get(id);
    if (at) slot(at.relayer, at.lane, at.nonce).item = item;
  }
  for (const m of S.lz) {
    if (m.lane === undefined || m.nonce === undefined || m.lane > 2) continue;
    const s = slot(m.relayer, m.lane, m.nonce);
    // A message to an earlier Relayer can share a lane and nonce with a live item; the guid tells them apart.
    if (s.item && m.guid && s.item.guid.toLowerCase() !== m.guid.toLowerCase()) continue;
    if (!s.lz) s.lz = m;
  }
  for (const r of RUNS) {
    if (r.nonce === undefined || !LANES.includes(r.lane)) continue;
    const s = slot(runRelayer(r), laneId(r.lane), Number(r.nonce));
    // A run from another deployment has a different guid: leave it out rather than mix records.
    const guid = s.item?.guid ?? s.lz?.guid;
    if (guid && r.lz?.guid && guid.toLowerCase() !== r.lz.guid.toLowerCase()) continue;
    s.run = r;
  }
  // LayerZero messages found by transaction hash (no Broadcaster address known) carry no parsed payload
  // when the API omits it: attach them to their run by guid.
  for (const m of S.lz) {
    for (const s of byId.values()) {
      if (!s.lz && m.guid && (s.run?.lz?.guid === m.guid || s.item?.guid === m.guid)) s.lz = m;
    }
  }
  const out: Msg[] = [];
  for (const [id, s] of byId) {
    const sentAt = s.lz?.srcTs ?? (s.run?.evm?.sentAt ? Date.parse(s.run.evm.sentAt) / 1000 : null);
    const v = versionOf(s.relayer);
    out.push({
      id,
      relayer: s.relayer,
      ver: v?.tag ?? "earlier",
      current: s.relayer === R,
      lane: LANES[s.lane],
      laneId: s.lane,
      nonce: s.nonce,
      item: s.item,
      run: s.run,
      lz: s.lz,
      state: stateOf(s.item, s.run, s.lz),
      sentAt,
      srcTx: s.lz?.srcTx ?? s.run?.evm?.executeTx ?? null,
    });
  }
  const t = (m: Msg) => m.sentAt ?? m.item?.queuedAt ?? 0;
  return out.sort((a, b) => t(b) - t(a) || b.laneId - a.laneId || b.nonce - a.nonce);
}

/** The message a run produced, if it is known yet. */
export const messageOf = (r: Run) => messages().find((m) => m.run?.id === r.id) ?? null;

/** True once the first read has finished, whether it worked or not. */
export const settled = () => S.core !== null || S.coreError !== null;

/**
 * What the views depend on, minus the ledger number and read time that change on every refresh.
 * When this is unchanged the page only updates those two in place, so focus, scroll and open panels stay put.
 */
export function signature(extra = ""): string {
  const now = Date.now() / 1000;
  const strip = <T extends object | null>(o: T) => (o ? { ...o, ledger: 0, readAt: 0 } : o);
  const timing = [...S.items.values()].filter((i) => i.status === "Queued").map((i) => [now >= i.eta, now > i.deadline]);
  return JSON.stringify(
    [strip(S.core), [...S.items], S.lz, S.coreError, S.lzError, strip(S.mainnet), S.mainnetError, S.itemsRead, timing, [...S.ready].map(([k, r]) => [k, r.ok, r.error]), extra],
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
  );
}
