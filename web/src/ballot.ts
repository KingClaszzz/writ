// The open vote: a visitor signs a ballot with a key made in this tab, ../../api/ballot.ts pays the
// Arbitrum Sepolia gas, and this tab runs the result on Stellar with an account friendbot funds.
// Everything shown is read from the two chains, so a second visitor sees the same round.
import { Contract, Keypair, Networks, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET_RPC, arg, ethCall, evmRpc, native, parseItem, simulate, type Item } from "./chain";
import { D, EVM_EID, link } from "./data";
import { dur, esc } from "./format";
import { icon } from "./ui";

const O = D.open;
const PARAMETER = 1;
const ULN302 = "CCMLPCAWCPIIMXOHJJKU3NZLOFTT2O6QTB2UUFPN6SEHLK35QRHVKKMB"; // LayerZero registry, stellar-testnet receiveUln302
const CLOSED = "0x98db4f24682cd1fc2581dbf80d771dc62529c4f6acf6a73011bf2548b36b34cd"; // Closed(uint64,uint8,uint32[3],bytes32)
const PACKET_SENT = "0x1ab700d4ced0c005b164c0f789fd09fcbb0156d4c2041b8a3bfbcd961cd1567f"; // PacketSent(bytes,bytes,address)
/** LayerZero's executor normally delivers well before this many seconds. After it, this tab delivers. */
const PATIENCE = 90;
/** Pays for this tab's Stellar transactions. It has no role: anyone may deliver, execute or expire. */
const me = Keypair.random();
const server = new rpc.Server(TESTNET_RPC);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;
const pct = (fee: string | number) => `${(Number(fee) / 1e8).toFixed(2)}%`;
const word = (n: number) => n.toString(16).padStart(64, "0");
const words = (h: string) => (h.replace(/^0x/, "").match(/.{64}/g) ?? []).map((w) => Number(BigInt("0x" + w)));
const unhex = (h: string) => Uint8Array.from(h.replace(/^0x/, "").match(/../g) ?? [], (x) => parseInt(x, 16));

// ---------- state ----------

interface Closed {
  tx: string;
  choice: number;
  tally: number[];
}
interface View {
  round: number;
  closesAt: number;
  nextOpensAt: number;
  tally: number[];
  fee: string;
  /** The round on screen: the visitor's own, else the latest one that was sent. */
  shown: number;
  closed: Closed | null;
  item: Item | null;
}
interface Mine {
  round: number;
  choice: number;
  voteTx?: string;
  executeTx?: string;
  deliverTx?: string;
  feeBefore: string;
  sentAt?: number;
}
let view: View | null = null;
let mine: Mine | null = null;
let error = "";
let readError = false;
const closedCache = new Map<number, Closed>();

// ---------- reads ----------

async function closedLog(round: number): Promise<Closed | null> {
  const hit = closedCache.get(round);
  if (hit) return hit;
  const from = (block: number) => evmRpc("eth_getLogs", [{ address: O!.ballot, topics: [CLOSED, "0x" + word(round)], fromBlock: "0x" + block.toString(16), toBlock: "latest" }]);
  // The backup RPC only searches 50,000 blocks at a time, about three and a half hours.
  const logs = await from(O!.ballotBlock).catch(async () => from(Number(await evmRpc("eth_blockNumber", [])) - 49_000));
  if (!logs.length) return null;
  const w = logs[0].data.slice(2).match(/.{64}/g)!.map((x: string) => Number(BigInt("0x" + x) & 0xffffffffn));
  const c = { tx: logs[0].transactionHash, choice: w[0], tally: w.slice(1, 4) };
  closedCache.set(round, c);
  return c;
}

const itemOf = async (round: number) => parseItem((await simulate("testnet", O!.relayer, "item", [arg.u32(PARAMETER), arg.u64(round)])).val);

async function read(): Promise<View> {
  const call = (data: string) => ethCall(O!.ballot, data).then(words);
  const [[round], [closesAt], [nextOpensAt], fee] = await Promise.all([call("0x146ca531"), call("0x39a3a99a"), call("0x8f548e04"), simulate("testnet", O!.pool, "fee")]);
  const shown = mine?.round ?? (closesAt || !round ? round : round - 1);
  const [tally, closed, item] = await Promise.all([call("0x0c8ec717" + word(shown)), shown < round ? closedLog(shown) : null, shown < round ? itemOf(shown) : null]);
  // The last round is out of the RPC's reach: show the next one, so the visitor can still vote.
  if (shown < round && !closed && !mine) return { round, closesAt, nextOpensAt, tally: [0, 0, 0], fee: String(native(fee.val)), shown: round, closed: null, item: null };
  return { round, closesAt, nextOpensAt, tally, fee: String(native(fee.val)), shown, closed, item };
}

// ---------- the relay on Arbitrum Sepolia ----------

const WHY: Record<string, string> = {
  AlreadyVoted: "This key already voted in this round.",
  RoundFull: "This round has its 40 ballots. Vote in the next one.",
  NotFunded: "The ballot has run out of testnet ETH for LayerZero fees.",
  RelayOutOfGas: "The relay has run out of testnet ETH.",
  NoRelayKey: "This copy of the site has no relay key, so it cannot put ballots on chain.",
  RpcFailed: "Arbitrum Sepolia’s RPC did not answer. Try again.",
};

async function relay(body: object): Promise<string> {
  const urls = ["/api/ballot", ...(O!.site ? [`${O!.site}/api/ballot`] : [])];
  let last = "NoRelayKey";
  for (const url of urls) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (j?.tx) return j.tx;
    if (j?.error) last = j.error;
    if (last !== "NoRelayKey") break;
  }
  throw new Error(last);
}

async function mined(tx: string) {
  for (let i = 0; i < 40; i++) {
    const r = await evmRpc("eth_getTransactionReceipt", [tx]).catch(() => null);
    if (r) {
      if (r.status !== "0x1") throw new Error("RoundOver");
      return r;
    }
    await sleep(1000);
  }
  throw new Error("RpcFailed");
}

/** Ends a finished round. Another tab may do it first; that is fine. The caller asks again if an RPC was busy. */
async function closeRound() {
  const tx = await relay({ close: true }).catch((e) => {
    if (["StillOpen", "RpcFailed"].includes(e.message)) return null;
    throw e;
  });
  if (tx) await mined(tx).catch(() => null);
}

// ---------- this tab's transactions on Stellar ----------

let funded: Promise<unknown> | null = null;
function fund() {
  funded ??= fetch(`https://friendbot.stellar.org/?addr=${me.publicKey()}`).then((r) => {
    if (!r.ok) throw new Error("friendbot did not fund this tab");
  });
  return funded.catch((e) => {
    funded = null;
    throw e;
  });
}

async function send(contract: string, fn: string, args: xdr.ScVal[]): Promise<string> {
  await fund();
  const tx = new TransactionBuilder(await server.getAccount(me.publicKey()), { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(60)
    .build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(me);
  const r = await server.sendTransaction(ready);
  for (let i = 0; i < 40; i++) {
    const done = await server.getTransaction(r.hash).catch(() => null);
    if (done?.status === "SUCCESS") return r.hash;
    if (done?.status === "FAILED") break;
    await sleep(1000);
  }
  throw new Error(`${fn} did not succeed`);
}

/** Same steps as scripts/deliver.ts: commit the DVN's verification if needed, then call lz_receive. */
async function deliver(round: number): Promise<string | null> {
  const c = await closedLog(round);
  if (!c) return null;
  const receipt = await evmRpc("eth_getTransactionReceipt", [c.tx]);
  const log = receipt.logs.find((l: any) => l.topics[0] === PACKET_SENT);
  const data = unhex(log.data);
  const at = Number(BigInt("0x" + log.data.slice(2, 66)));
  const len = Number(BigInt("0x" + log.data.slice(2 + at * 2, 66 + at * 2)));
  // Packet v1: version(1) nonce(8) srcEid(4) sender(32) dstEid(4) receiver(32) | guid(32) message
  const p = data.slice(at + 32, at + 32 + len);
  const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
  const nonce = new DataView(p.buffer, p.byteOffset).getBigUint64(1);
  const sender = p.slice(13, 45), guid = p.slice(81, 113), message = p.slice(113);
  const inbound = await simulate("testnet", O!.endpoint, "inbound_payload_hash", [arg.addr(O!.relayer), arg.u32(EVM_EID), bytes(sender), arg.u64(nonce)]);
  if (!native(inbound.val)) {
    const { keccak256 } = await import("ethers");
    const args = [bytes(p.slice(0, 81)), bytes(unhex(keccak256(p.slice(81))))];
    if (!native((await simulate("testnet", ULN302, "verifiable", args)).val)) return null; // the DVN has not attested yet
    await send(ULN302, "commit_verification", args);
  }
  const origin = xdr.ScVal.scvMap(
    ([["nonce", arg.u64(nonce)], ["sender", bytes(sender)], ["src_eid", arg.u32(EVM_EID)]] as const).map(([k, val]) => new xdr.ScMapEntry({ key: arg.sym(k), val })),
  );
  return send(O!.relayer, "lz_receive", [arg.addr(me.publicKey()), origin, bytes(guid), bytes(message), bytes(new Uint8Array(0)), arg.i128(0)]);
}

/** Runs every round up to the visitor's own, in order, as the Relayer requires. */
async function settle() {
  const m = mine!;
  while (mine === m && !m.executeTx) {
    const nonces = await simulate("testnet", O!.relayer, "nonces", [arg.u32(PARAMETER)]).catch(() => null);
    if (!nonces) {
      await sleep(4000);
      continue;
    }
    const [queue, exec] = native(nonces.val).map(Number);
    if (exec > m.round) return; // another tab ran it
    if (queue <= exec) {
      if (now() > (m.sentAt ?? now()) + PATIENCE) {
        const tx = await deliver(exec).catch(() => null);
        if (tx && exec === m.round) m.deliverTx = tx;
      }
    } else {
      // Read before the item: while the item is still queued, this is the fee it will replace.
      const fee = await simulate("testnet", O!.pool, "fee").then((f) => String(native(f.val)), () => null);
      const it = await itemOf(exec).catch(() => null);
      if (fee && it?.status === "Queued" && exec === m.round) m.feeBefore = fee;
      if (it && now() > it.deadline) await send(O!.relayer, "expire", [arg.u32(PARAMETER), arg.u64(exec)]).catch(() => null);
      else if (it && now() > it.eta + 1) {
        const tx = await send(O!.relayer, "execute", [arg.u32(PARAMETER), arg.u64(exec)]).catch(() => null);
        if (tx && exec === m.round) m.executeTx = tx;
        continue;
      }
    }
    await sleep(4000);
  }
}

// ---------- one vote, start to end ----------

const KEEP = "writ-vote";
/** Remembers the vote in this tab, so a refresh can carry on with it. Storage can be blocked; the vote works without. */
function keep(vote: { m: Mine; tx: string; at: number } | null) {
  try {
    if (vote) sessionStorage.setItem(KEEP, JSON.stringify(vote));
    else sessionStorage.removeItem(KEEP);
  } catch {}
}

/** Signs a ballot with a one-time key and returns the relay's transaction. */
async function sendBallot(m: Mine): Promise<string> {
  let v = await read();
  if (v.closesAt && now() >= v.closesAt) {
    // The last visitor left before their round was closed.
    await closeRound();
    v = await read();
  }
  if (!v.closesAt && now() < v.nextOpensAt) throw new Error("NotOpenYet");
  m.round = v.round;
  m.feeBefore = v.fee;
  const { Wallet } = await import("ethers");
  const signature = await Wallet.createRandom().signTypedData(
    { name: "Writ Open Ballot", version: "1", chainId: 421614, verifyingContract: O!.ballot },
    { Ballot: [{ name: "round", type: "uint64" }, { name: "choice", type: "uint8" }] },
    { round: m.round, choice: m.choice },
  );
  return relay({ round: m.round, choice: m.choice, signature });
}

/** Follows a vote to the pool. After a refresh, `sent` is the ballot that is already on its way. */
async function castVote(m: Mine, sent?: string) {
  if (mine && !finished()) return;
  error = "";
  mine = m;
  // Show this round from the click on, not the last one's finished steps, until the next read.
  if (view && view.shown !== m.round) view = { ...view, shown: m.round, tally: [0, 0, 0], closed: null, item: null };
  paint();
  try {
    void fund().catch(() => {}); // settle() asks again if this fails
    const tx = sent ?? (await sendBallot(m));
    keep({ m, tx, at: now() });
    await mined(tx);
    m.voteTx = tx;
    await refresh();
    // The ballot is on chain now, so a read that fails is only a reason to read again.
    while (((await read().catch(() => null))?.round ?? m.round) === m.round) {
      if (view?.closesAt && now() > view.closesAt + 1) await closeRound();
      await sleep(1500);
    }
    m.sentAt = now();
    await refresh();
    await settle();
    await refresh();
  } catch (e: any) {
    const code = String(e?.message ?? e);
    if (code === "NotOpenYet") error = ""; // the card shows the countdown
    else if (["RoundOver", "WrongRound"].includes(code)) error = "The round closed just before your ballot arrived. Vote in the next one.";
    else error = WHY[code] ?? code.slice(0, 140);
    if (!m.sentAt) mine = null;
    await refresh();
  }
  keep(null);
}

/** Picks up a vote from before a refresh. A round takes under three minutes, so an older one is over. */
function resume() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEEP) ?? "null");
    if (kept && now() - kept.at < 900) void castVote(kept.m, kept.tx);
  } catch {}
}

const finished = () => !!view?.item && view.item.status !== "Queued" && view.shown === mine?.round;

// ---------- the card ----------

type Step = { name: string; state: "done" | "current" | "todo"; note: string; tx?: [string, string] };

function steps(v: View): Step[] {
  const it = v.item, c = v.closed, own = mine?.round === v.shown ? mine : null;
  const at = (n: number) => `<span data-countdown="${n}">${dur(Math.max(0, n - now()))}</span>`;
  const list: Step[] = [
    own
      ? { name: "Your ballot", state: own.voteTx ? "done" : "current", note: own.voteTx ? `Counted on Arbitrum Sepolia for ${pct(O!.fees[own.choice])}` : "Signed in this tab, waiting for Arbitrum Sepolia", tx: own.voteTx ? [own.voteTx, link.evmTx(own.voteTx)] : undefined }
      : sum(v.tally)
        ? { name: "Ballots", state: "done", note: `${sum(v.tally)} counted on Arbitrum Sepolia` }
        : { name: "You vote", state: "todo", note: "This tab signs, a relay puts it on Arbitrum Sepolia" },
    {
      name: "Vote closes",
      state: c ? "done" : v.closesAt && !(own && !own.voteTx) ? "current" : "todo",
      note: c ? `${pct(O!.fees[c.choice])} won with ${c.tally[c.choice]} of ${sum(c.tally)}, sent over LayerZero` : v.closesAt && now() < v.closesAt ? `in ${at(v.closesAt)}` : v.closesAt ? "Closing the round" : "30 seconds after the first ballot",
      tx: c ? [c.tx, link.evmTx(c.tx)] : undefined,
    },
    {
      name: "Arrives on Stellar",
      state: it ? "done" : c ? "current" : "todo",
      note: it ? `The Relayer checked it and queued it${own?.deliverTx ? ". LayerZero’s executor was slow, so this tab delivered it" : ""}` : c ? "Waiting for LayerZero’s verifier and executor" : "The Relayer checks sender, order and scope",
      tx: own?.deliverTx ? [own.deliverTx, link.stellarTx(own.deliverTx)] : undefined,
    },
    {
      name: "Runs on Curve’s pool",
      state: it && it.status !== "Queued" ? "done" : it ? "current" : "todo",
      note: !it ? "After a 60 second delay" : it.status === "Queued" ? (now() < it.eta ? `Delay ends in ${at(it.eta)}` : own ? "Running" : "Ready. The next voter’s tab runs it") : it.status === "Executed" ? own ? `${own.executeTx ? "Run by this tab: the" : "The"} fee ${own.feeBefore === O!.fees[c!.choice] ? "stayed at" : `went from ${pct(own.feeBefore)} to`} ${pct(O!.fees[c!.choice])}` : `The pool charges ${pct(O!.fees[c!.choice])}` : `Ended as ${it.status.toLowerCase()}`,
      tx: own?.executeTx ? [own.executeTx, link.stellarTx(own.executeTx)] : undefined,
    },
  ];
  return list;
}

const sum = (t: number[]) => t.reduce((a, b) => a + b, 0);

function inner(): string {
  if (!view) {
    return `<div class="ballot-head"><h2>What should this Curve pool charge?</h2><p>${readError ? "The testnets did not answer. Trying again." : "Reading the pool on Stellar testnet"}</p></div>`;
  }
  const v = view;
  const running = !!mine && !finished();
  const live = v.closesAt > 0 && now() < v.closesAt && !running;
  const wait = !v.closesAt && now() < v.nextOpensAt ? v.nextOpensAt : 0;
  const locked = running || wait > 0;
  const tally = v.shown === v.round || running ? v.tally : [0, 0, 0];
  const choices = O!.fees
    .map((f, i) => {
      const picked = mine?.choice === i && running;
      return `<button type="button" class="choice${picked ? " is-picked" : ""}" data-vote="${i}"${locked ? ' aria-disabled="true"' : ""}><span class="choice-v num">${pct(f)}</span><span class="choice-n">${picked ? `${icon("check", 14)}Your vote` : tally[i] ? `${tally[i]} ${tally[i] === 1 ? "vote" : "votes"}` : f === v.fee ? "Now" : "Vote"}</span></button>`;
    })
    .join("");
  const line = error
    ? `<span class="ballot-error">${icon("info", 14)}${esc(error)}</span>`
    : running
      ? "Keep this tab open. It runs the result on Stellar when the delay ends."
      : wait
        ? `The next vote opens in <span data-countdown="${wait}">${dur(wait - now())}</span>.`
        : live
          ? `A vote is open for <span data-countdown="${v.closesAt}">${dur(v.closesAt - now())}</span>. Join it.`
          : finished()
            ? "Done. You can vote again."
            : "Pick one. No wallet: this tab makes a one-time key and signs, and we pay the testnet gas.";
  const title = running || finished() ? `Your vote, round ${v.shown + 1}` : live ? `The open vote, round ${v.shown + 1}` : v.closed ? `The last vote, round ${v.shown + 1}` : "What happens next";
  return `<div class="ballot-head"><h2>What should this Curve pool charge?</h2><p>The fee on Stellar testnet is <strong class="num">${pct(v.fee)}</strong>. The vote runs on Arbitrum.</p></div>
    <div class="choices" role="group" aria-label="Pool fee">${choices}</div>
    <p class="ballot-line"${line.includes("data-countdown") ? "" : ' aria-live="polite"'}>${line}</p>
    <h3 class="ballot-k">${title}</h3><ol class="ballot-steps">${steps(v).map((s) => `<li class="is-${s.state}"><span class="dot">${s.state === "done" ? icon("check", 12) : ""}</span><span class="ballot-step"><strong>${s.name}</strong><span>${s.note}</span></span>${s.tx ? `<a class="ib" href="${esc(s.tx[1])}" target="_blank" rel="noopener" aria-label="Open the transaction for: ${esc(s.name)}">${icon("external")}</a>` : ""}</li>`).join("")}</ol>
    <p class="ballot-note">An open demo with its own pool, apart from the deployment in the dashboard. One key, one vote, and keys are free, so it shows the path and not a fair election. ${v.round} ${v.round === 1 ? "round" : "rounds"} sent so far.</p>`;
}

/** The card. Its state lives here, so a page re-render does not lose a vote. */
export function ballotCard(): string {
  if (!O?.ballot) return "";
  queueMicrotask(watch);
  return `<section class="ballot" id="vote" data-ballot aria-label="Open vote">${inner()}</section>`;
}

let last = "";
function paint() {
  const el = document.querySelector<HTMLElement>("[data-ballot]");
  if (!el) return;
  const html = inner();
  // Countdowns tick in place, so only repaint when something else changed.
  const sig = html.replace(/(data-countdown="\d+">)[^<]*/g, "$1");
  if (sig === last && el.childElementCount) return;
  last = sig;
  const focus = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-vote]")?.dataset.vote;
  el.innerHTML = html;
  if (focus) el.querySelector<HTMLElement>(`[data-vote="${focus}"]`)?.focus({ preventScroll: true });
}

async function refresh() {
  try {
    view = await read();
    readError = false;
  } catch {
    readError = true;
  }
  paint();
}

let watching = false;
/** Polls while the card is on the page and the tab is visible, or while a vote is running. */
async function watch() {
  if (watching) return;
  watching = true;
  last = "";
  while (document.querySelector("[data-ballot]") || (mine && !finished())) {
    const busy = mine && !finished();
    if (!view || !document.hidden || busy) await refresh();
    // A voter may have left before their round ended. Anyone may close it, so an open page does.
    if (!busy && view?.closesAt && now() > view.closesAt + 8 && !document.hidden) await closeRound().catch(() => {});
    const soon = view && (view.closesAt > 0 || view.item?.status === "Queued" || now() < view.nextOpensAt);
    // Repaint each second for the moments a countdown ends; read the chains less often.
    for (let i = 0; i < (busy || soon ? 3 : 12); i++) {
      await sleep(1000);
      if (view) paint();
    }
  }
  watching = false;
}

export function installBallot(root: HTMLElement) {
  if (O?.ballot) resume();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && document.querySelector("[data-ballot]")) void refresh();
  });
  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-vote]");
    if (b && b.getAttribute("aria-disabled") !== "true" && view) void castVote({ round: view.round, choice: Number(b.dataset.vote), feeBefore: view.fee });
  });
}
