// Pieces several pages share: the decision line, the ledger table, counts and the data-state lines.
import { CUR, D, PREV, REASONS, RUNS, laneLabel, link, onEvm, versionOf, type Challenge } from "./data";
import { ago, describeCalls, dur, esc, int, label, utc, utcDate, utcTime } from "./format";
import { S, groupOf, messageOf, messages, runRelayer, type Msg } from "./store";
import { hash, icon, pill, skeleton } from "./ui";

export function decision(m: Msg): string {
  if (m.item?.calls.length) return describeCalls(m.item.calls);
  if (m.run?.description) return m.run.description;
  return `${laneLabel(m.lane)} message ${m.nonce}`;
}

export const msgHref = (m: Msg) => `#/app/m/${m.id}`;

/** The one Stellar transaction that best proves where the message ended up. */
function stellarRecord(m: Msg): string {
  const it = m.item;
  const tx = m.run?.stellar?.executeTx ?? m.run?.stellar?.cancelTx ?? m.lz?.dstTx ?? m.run?.lz?.dstTx;
  if (tx) return hash(tx.replace(/^0x/, ""), link.stellarTx(tx), "Stellar transaction", "stellar.expert");
  if (it) {
    const n = it.doneLedger || it.queuedLedger;
    return `<a href="${link.stellarLedger(n)}" target="_blank" rel="noopener" class="mono-link">ledger ${int(n)}</a>`;
  }
  return `<span class="muted">not on Stellar yet</span>`;
}

function outcome(m: Msg): string {
  const it = m.item;
  if (m.state === "executed" && it && m.sentAt) return `<span class="num">${dur(it.doneAt - m.sentAt)}</span>`;
  if (m.state === "executed" && it) return `<span class="num">ran ${utcTime(it.doneAt)}</span>`;
  if (m.state === "waiting" && it) return `<span class="num">runs after ${utcTime(it.eta)}</span>`;
  if (m.state === "refused" && it) return `<span class="num">${it.reason} ${esc(REASONS[it.reason]?.name ?? "")}</span>`;
  if (m.state === "cancelled") return "by the guardian";
  return `<span class="muted">none yet</span>`;
}

export function ledgerTable(list: Msg[]): string {
  const rows = list
    .map(
      (m) => `<tr data-href="${msgHref(m)}">
        <td data-label="Status">${pill(m.state)}</td>
        <td data-label="Action" class="action"><a href="${msgHref(m)}">${esc(decision(m))}</a></td>
        <td data-label="Lane"><span>${laneLabel(m.lane)} <span class="muted num">#${m.nonce}, ${esc(m.ver)}</span></span></td>
        <td data-label="Sent">${m.sentAt ? `<time title="${utc(m.sentAt)}" data-ago="${m.sentAt * 1000}">${esc(ago(m.sentAt))}</time>` : `<span class="muted">not recorded</span>`}</td>
        <td data-label="Result">${outcome(m)}</td>
        <td data-label="On Stellar">${stellarRecord(m)}</td>
      </tr>`,
    )
    .join("");
  return `<div class="table-wrap"><table class="ledger">
    <thead><tr><th scope="col">Status</th><th scope="col">Action</th><th scope="col">Lane</th><th scope="col">Sent</th><th scope="col">Result</th><th scope="col">On Stellar</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

export function ledgerSkeleton(): string {
  return `<div class="table-wrap" aria-busy="true"><p class="visually-hidden">Reading the Relayer on Stellar testnet.</p>${skeleton(4)}</div>`;
}

/** Counts computed from what was read. Hidden when nothing was read. */
export function counts(list: Msg[]): string {
  if (!S.core || !list.length) return "";
  const g = { executed: 0, waiting: 0, stopped: 0 };
  for (const m of list) g[groupOf(m.state)]++;
  const times = list
    .filter((m) => m.state === "executed" && m.sentAt && m.item)
    .map((m) => m.item!.doneAt - m.sentAt!)
    .sort((a, b) => a - b);
  // A range, not a median: there are few runs, and one waited hours for a hand delivery.
  const span = !times.length ? "" : times.length === 1 ? dur(times[0]) : `${dur(times[0])} to ${dur(times[times.length - 1])}`;
  const n = list.length;
  const vers = [...new Set(list.map((m) => m.ver))];
  return `<p class="counts num">${n} ${n === 1 ? "message" : "messages"} on Writ ${vers.join(" and ")}: ${g.executed} executed, ${g.waiting} queued or in flight, ${g.stopped} stopped.${
    span ? ` From the Arbitrum Sepolia transaction to execution on Stellar: ${span}, delays included.` : ""
  }</p>`;
}

/** The error line: keep what was read, say what failed and when it will try again. */
export function errorLine(): string {
  const parts: string[] = [];
  if (S.coreError) {
    parts.push(
      S.core
        ? `Can’t reach the Stellar testnet RPC. Showing data read at ${utcTime(S.core.readAt / 1000)}. Retrying every 15 s.`
        : `Can’t reach the Stellar testnet RPC (${S.coreError}). Retrying every 15 s.`,
    );
  }
  if (S.lzError) parts.push(`LayerZero Scan did not answer (${S.lzError}), so transit times may be missing.`);
  return parts.length ? `<p class="error-line" role="status">${esc(parts.join(" "))}</p>` : "";
}

export const emptyRecord = () => !S.core ? `<p class="muted">Nothing to list until the Relayer on Stellar testnet can be read.</p>` : `<div class="empty">
  <p><strong>No messages on this deployment yet.</strong> The Relayer on Stellar testnet has queued nothing, and LayerZero Scan shows nothing sent to it.</p>
  <p>The first one appears here after a vote: <code>npm run vote -- set-fee 1000000</code>. <a href="#/run">See how to run it</a>.</p>
</div>`;

/** The latest ledger a live read saw. Updated in place on every refresh (see main.ts tick). */
export function ledgerNow(net: "testnet" | "mainnet"): string {
  const n = net === "testnet" ? S.core?.ledger : S.mainnet?.ledger;
  return `<span class="num" data-ledger="${net}">${n ? int(n) : ""}</span>`;
}

// ---------- the challenge (evidence/challenge.json) ----------

export function challengeCount(c: Challenge) {
  const total = c.results.length;
  const evm = c.results.filter((r) => onEvm(r.call)).length;
  return { total, refused: c.results.filter((r) => r.refused).length, evm, stellar: total - evm };
}

/** "testnet ledger 6,381,685, 2026-12-22 09:34:48 UTC" */
export function challengeWhen(c: Challenge): string {
  const t = c.ranAt ? Date.parse(c.ranAt) : NaN;
  return [c.stellarLedger ? `testnet ledger ${int(c.stellarLedger)}` : "", Number.isFinite(t) ? utc(t / 1000) : ""].filter(Boolean).join(", ");
}

export function attackTable(c: Challenge): string {
  const rows = c.results
    .map((r) => {
      const chain = onEvm(r.call) ? "Arbitrum Sepolia" : "Stellar testnet";
      const res = r.refused
        ? `<span class="yes">${icon("shieldCheck", 14)}Refused</span><code>${esc(r.error ?? "")}</code>`
        : `<span class="no">${icon("x", 14)}${r.error ? "Script error" : "Went through"}</span>${r.error ? `<code>${esc(r.error)}</code>` : ""}`;
      return `<tr><th scope="row" data-label="Attempt">${esc(r.attack.replace(/ \(Arbitrum Sepolia\)$/, ""))}<span class="attack-chain">${chain}</span></th><td data-label="Call"><code>${esc(r.call).replace(/([.(])/g, "$1<wbr>")}</code></td><td data-label="Result"><div class="attack-res">${res}</div></td></tr>`;
    })
    .join("");
  return `<div class="table-wrap"><table class="attacks">
    <thead><tr><th scope="col">Attempt</th><th scope="col">Call</th><th scope="col">Result</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

// ---------- Curve's testnet factory admin ----------

/** Where Curve's testnet factory admin stands, in words, from the live read. */
export function adminLine(): string {
  const c = S.core;
  if (!c) return "";
  const a = c.factory.admin, f = c.factory.futureAdmin;
  if (a === CUR.agent) return `Done. The Writ ${CUR.tag} Agent is the factory admin, so only a vote carried by the ${CUR.tag} Relayer can act as admin.`;
  if (PREV && a === PREV.agent) {
    if (f?.admin === CUR.agent)
      return `Step 1 of 2 done: a ${PREV.tag} ownership vote proposed the ${CUR.tag} Agent, valid until ${utc(f.deadline)}. Step 2, a ${CUR.tag} ownership vote that runs accept_transfer_ownership, has not executed yet, so the ${PREV.tag} Agent is still the admin.`;
    return `The Writ ${PREV.tag} Agent is the factory admin, so ${PREV.tag} votes still act as admin. Moving it to the ${CUR.tag} Agent takes two ownership votes: commit_transfer_ownership through ${PREV.tag}, then accept_transfer_ownership through ${CUR.tag}.`;
  }
  if (a === D.curve.admin)
    return f?.admin === CUR.agent
      ? `Step 1 of 2 done: the multisig proposed the Agent, valid until ${utc(f.deadline)}. Step 2, an ownership vote that runs accept_transfer_ownership, has not executed yet.`
      : "Not started. The 3-of-5 multisig is still the factory admin, as on mainnet.";
  return `The admin is ${a ? label(a) : "unknown"}, which is neither the multisig nor a Writ Agent.`;
}

const ADMIN_ACTIONS = new Set(["accept-ownership", "move-admin", "take-over"]);
const ADMIN_FUNCS = new Set(["accept_transfer_ownership", "commit_transfer_ownership"]);

/** Every step that moved the factory admin: the multisig's commit, then each ownership vote, oldest first.
 *  A vote is taken from evidence/runs.json, or from the Relayers when its run is not recorded yet. */
export function adminSteps(): string {
  const rows: string[] = [];
  const commit = D.curve.commitTx;
  if (commit) rows.push(`<dt>Multisig commit</dt><dd>${hash(commit, link.stellarTx(commit), "multisig commit transaction", "stellar.expert")}</dd>`);
  const votes: { t: number; tag: string; m: Msg | null; text: string }[] = RUNS.filter((r) => ADMIN_ACTIONS.has(r.action)).map((r) => ({
    t: Date.parse(r.startedAt ?? "0") / 1000,
    tag: versionOf(runRelayer(r))?.tag ?? "",
    m: messageOf(r),
    text: r.description,
  }));
  for (const m of messages()) {
    if (!m.run && m.lane === "OWNERSHIP" && m.item?.calls.some((c) => ADMIN_FUNCS.has(c.func))) votes.push({ t: m.sentAt ?? m.item.queuedAt, tag: m.ver, m, text: decision(m) });
  }
  for (const v of votes.sort((a, b) => a.t - b.t)) {
    const when = v.t ? `${utcDate(v.t)}, ` : "";
    const what = esc(v.m ? decision(v.m) : v.text);
    rows.push(`<dt>${when}${esc(v.tag)} vote</dt><dd>${v.m ? `${pill(v.m.state)} <a href="${msgHref(v.m)}">${what}</a>` : `<span class="muted">not on Stellar yet:</span> ${what}`}</dd>`);
  }
  return rows.length ? `<dl class="facts compact">${rows.join("")}</dl>` : "";
}
