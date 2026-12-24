// The crossing: one message drawn as five steps across the line between Arbitrum Sepolia and Stellar testnet.
import { REASONS, link, type Snapshot } from "./data";
import { amp, ago, delay, dur, esc, int, label, local, mult, pct, tokens, utc, utcDate, utcTime } from "./format";
import { S, failure, type Msg } from "./store";
import { hash, icon, pill } from "./ui";
import { ledgerNow } from "./parts";

export type StepState = "done" | "current" | "todo" | "stopped" | "skipped";
interface Proof {
  value: string;
  href: string;
  what: string;
  where: string;
}
export interface Step {
  name: string;
  state: StepState;
  line: string;
  time?: number;
  timeLabel?: string;
  proof?: Proof | null;
  note?: string;
}

export interface Change {
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

/** What the evidence file says changed between the read before execution and the read after. */
export function changes(b?: Snapshot, a?: Snapshot): Change[] {
  if (!b || !a) return [];
  const row = (l: string, f: (s: Snapshot) => string | null | undefined): Change => {
    const x = f(b) ?? "not readable", y = f(a) ?? "not readable";
    return { label: l, before: x, after: y, changed: x !== y };
  };
  const q = (s: Snapshot) => (s.pool.quote1000 ? `${tokens(s.pool.quote1000)} TUSDB` : null);
  return [
    row("Pool fee", (s) => (s.pool.fee ? pct(s.pool.fee) : null)),
    row("Off-peg fee multiplier", (s) => (s.pool.offpegFeeMultiplier ? mult(s.pool.offpegFeeMultiplier) : null)),
    row("Amplification A", (s) => (s.pool.aPrecise ? amp(s.pool.aPrecise) : null)),
    row("1,000 TUSDA buys", q),
    row("Factory admin", (s) => (s.factory.admin ? label(s.factory.admin) : null)),
    row("Factory pending admin", (s) => (s.factory.futureAdmin ? label(s.factory.futureAdmin.admin) : "none")),
    // Runs recorded before the vote script read the fee receiver have no such field.
    ...("feeReceiver" in b.factory || "feeReceiver" in a.factory ? [row("Factory fee receiver", (s) => (s.factory.feeReceiver ? label(s.factory.feeReceiver) : null))] : []),
  ];
}

/** The execute call for a message, named on its own Relayer. */
const execCall = (m: Msg) => `execute(${m.laneId}, ${m.nonce}) on the ${m.ver} Relayer`;

/** What the simulation of execute says for a queued item whose delay is over. */
export function readiness(m: Msg): { line: string; ok: boolean | null } {
  const r = S.ready.get(m.id);
  if (!r) return { line: `The delay is over. Simulating ${execCall(m)} to see whether it would run now.`, ok: null };
  if (r.ok) return { line: `Ready. A simulation of ${execCall(m)} succeeds at ledger ${int(r.ledger)}, so anyone can run it now.`, ok: true };
  const dl = m.item ? ` It stays queued until a run succeeds or its deadline, ${utc(m.item.deadline)}, passes.` : "";
  return { line: `The delay is over, but ${execCall(m)} would fail now: ${failure(r.error)}.${dl}`, ok: false };
}

const stellarProof = (h: string | null | undefined, what: string): Proof | null =>
  h ? { value: h.replace(/^0x/, ""), href: link.stellarTx(h), what, where: "stellar.expert" } : null;

export function steps(m: Msg): Step[] {
  const now = Date.now() / 1000;
  const it = m.item, run = m.run, lz = m.lz;
  const governed = m.lane !== "EMERGENCY";
  const out: Step[] = [];

  // 1. The Arbitrum Sepolia side.
  out.push({
    name: governed ? "Voted" : "Sent",
    state: "done",
    line: governed
      ? "The vote passed on Arbitrum Sepolia and the Governor called the Broadcaster."
      : "The emergency key called the Broadcaster on Arbitrum Sepolia. This lane has no vote.",
    time: m.sentAt ?? undefined,
    proof: m.srcTx ? { value: m.srcTx, href: link.evmTx(m.srcTx), what: "Arbitrum Sepolia transaction", where: "Arbiscan" } : null,
    note: m.srcTx ? undefined : "Arbitrum Sepolia transaction not in the record",
  });

  // 2. LayerZero verification.
  const verified = !!it || lz?.dvnStatus === "SUCCEEDED" || lz?.status === "DELIVERED" || lz?.status === "FAILED";
  const dvn = lz?.dvnNames.length ? `The ${lz.dvnNames.join(" and ")} DVN` : "LayerZero’s DVN";
  const lzProof = m.srcTx ? { value: m.srcTx, href: link.lzTx(m.srcTx), what: "LayerZero message", where: "LayerZero Scan" } : null;
  out.push(
    verified
      ? { name: "Verified", state: "done", line: `${dvn} verified it.`, time: lz?.dvnTs, proof: lzProof, note: lzProof ? undefined : "No LayerZero record found" }
      : { name: "Verified", state: "current", line: lz?.statusMessage ? `LayerZero: ${lz.statusMessage}.` : "Waiting for LayerZero to verify it.", proof: lzProof },
  );

  // 3. Arrival at the Relayer.
  // When the executor did not deliver, `npm run deliver` records its own transaction in the run.
  const byHand = !!run?.lz?.deliverTx;
  const dstTx = run?.lz?.deliverTx ?? lz?.dstTx ?? run?.lz?.dstTx ?? null;
  const handNote = byHand ? " LayerZero’s executor did not deliver it, so it was delivered with npm run deliver." : "";
  let stoppedAt3 = false;
  if (it) {
    const at = { time: it.queuedAt, proof: stellarProof(dstTx, "Stellar delivery transaction"), note: dstTx ? undefined : `ledger ${int(it.queuedLedger)}` };
    if (it.status === "Rejected") {
      stoppedAt3 = true;
      const r = REASONS[it.reason];
      out.push({ name: "Refused", state: "stopped", line: `The Relayer refused it: ${it.reason} ${r?.name ?? "unknown"}. ${r?.text ?? ""}`, ...at });
    } else if (it.status === "Expired" && it.doneAt === it.queuedAt) {
      stoppedAt3 = true;
      out.push({ name: "Expired", state: "stopped", line: "It arrived after its deadline, so the Relayer marked it expired.", ...at });
    } else {
      const d = it.eta - it.queuedAt;
      out.push({ name: "Queued", state: "done", line: (d > 0 ? `The Relayer checked the lane’s scope and queued it with a ${delay(d)} delay.` : "The Relayer checked the lane’s scope and queued it with no delay.") + handNote, ...at });
    }
  } else if (lz?.status === "FAILED") {
    out.push({ name: "Queued", state: "current", line: `Delivery to Stellar failed and can be retried. LayerZero: ${lz.statusMessage || "failed"}.` });
  } else {
    out.push({ name: "Queued", state: verified ? "current" : "todo", line: verified ? "Waiting for the LayerZero executor to deliver it to the Relayer." : "Not yet" });
  }

  // 4. Execution, cancellation or expiry.
  let stoppedAt4 = false;
  if (!it || stoppedAt3) {
    out.push({ name: "Executed", state: stoppedAt3 ? "skipped" : "todo", line: stoppedAt3 ? "Not run" : "Not yet" });
  } else if (it.status === "Executed") {
    const funcs = [...new Set(it.calls.map((c) => c.func))].join(" and ");
    const tx = run?.stellar?.executeTx;
    out.push({
      name: "Executed",
      state: "done",
      line: `After the delay the Agent called ${funcs || "the target"} on Curve.`,
      time: it.doneAt,
      proof: stellarProof(tx, "Stellar execute transaction"),
      note: tx ? undefined : `ledger ${int(it.doneLedger)}`,
    });
  } else if (it.status === "Queued") {
    const line =
      now < it.eta
        ? `Waiting for its delay. The guardian can cancel it until ${utcTime(it.eta)}.`
        : now <= it.deadline
          ? readiness(m).line
          : "Past its deadline without being run. Anyone can mark it expired.";
    out.push({ name: "Executed", state: "current", line, time: it.eta, timeLabel: "can run after" });
  } else if (it.status === "Cancelled") {
    stoppedAt4 = true;
    const tx = run?.stellar?.cancelTx;
    out.push({ name: "Cancelled", state: "stopped", line: "The guardian cancelled it before its eta. Nothing ran.", time: it.doneAt, proof: stellarProof(tx, "Stellar cancel transaction"), note: tx ? undefined : `ledger ${int(it.doneLedger)}` });
  } else {
    stoppedAt4 = true;
    out.push({ name: "Expired", state: "stopped", line: "Nobody ran it before its deadline. Nothing ran.", time: it.doneAt, note: `ledger ${int(it.doneLedger)}` });
  }

  // 5. The state change, read from the target.
  if (it?.status === "Executed") {
    const ch = changes(run?.before, run?.after).filter((c) => c.changed);
    const target = it.calls[0]?.target;
    out.push({
      name: "Changed",
      state: "done",
      line: !run?.after
        ? "No before and after reads for this message in the evidence file. Current values are on the message page."
        : ch.length
          ? ch.map((c) => `${c.label} ${c.before} to ${c.after}`).join(". ") + "."
          : "The values read before and after are the same.",
      time: run?.after ? Date.parse(run.after.readAt) / 1000 : undefined,
      proof: target ? { value: target, href: link.stellarContract(target), what: "target contract", where: "stellar.expert" } : null,
      note: run?.after ? `read at ledger ${int(run.after.ledger)}` : undefined,
    });
  } else {
    out.push({ name: "Changed", state: stoppedAt3 || stoppedAt4 ? "skipped" : "todo", line: stoppedAt3 || stoppedAt4 ? "Not run" : "Not yet" });
  }

  // Never show one hash as if it were two proofs.
  for (let i = 1; i < out.length; i++) {
    if (out[i].proof && out[i - 1].proof && out[i].proof!.value === out[i - 1].proof!.value && out[i].proof!.href === out[i - 1].proof!.href) {
      out[i].proof = null;
      out[i].note = "same transaction";
    }
  }
  return out;
}

/** The status sentence and the measured total for a message. */
export function headline(m: Msg): { sentence: string; total: string } {
  const now = Date.now() / 1000;
  const it = m.item;
  const from = m.lane === "EMERGENCY" ? "the emergency key’s transaction" : "the vote’s transaction";
  switch (m.state) {
    case "executed": {
      const c = changes(m.run?.before, m.run?.after).find((x) => x.changed);
      // Before the live Relayer read arrives, a recorded run can say "executed" with no item yet.
      const runDone = m.run?.stellar?.doneAt ? Date.parse(m.run.stellar.doneAt) / 1000 : NaN;
      const done = it ? it.doneAt : Number.isFinite(runDone) ? runDone : null;
      const total = m.sentAt && done ? done - m.sentAt : null;
      const what = c ? `The ${c.label.charAt(0).toLowerCase() + c.label.slice(1)} changed on Stellar testnet` : "Executed on Stellar testnet";
      return {
        sentence: total !== null ? `${what} ${dur(total)} after ${from}.` : done ? `${what} at ${utc(done)}.` : `${what}.`,
        total: total !== null ? `${dur(total)} end to end${it ? `, ${delay(it.eta - it.queuedAt)} of it the lane’s delay` : ""}` : "",
      };
    }
    case "waiting":
      if (!it) return { sentence: "Queued on Stellar.", total: "" };
      return now < it.eta
        ? { sentence: `Queued on Stellar. It can run after ${utcTime(it!.eta)}, and until then the guardian can cancel it.`, total: `<span data-countdown="${it!.eta}">${dur(it!.eta - now)}</span> until it can run` }
        : now <= it.deadline
          ? { sentence: readiness(m).line, total: `delay ended at ${utcTime(it!.eta)}` }
          : { sentence: "Past its deadline without being run. Anyone can mark it expired.", total: `deadline was ${utcTime(it.deadline)}` };
    case "inflight": {
      const f = m.lz?.status === "FAILED";
      return {
        sentence: f
          ? `Delivery to Stellar failed: ${m.lz!.statusMessage || "no reason given"}. LayerZero keeps it verified, so it can be delivered again.`
          : `${m.sentAt ? `Sent from Arbitrum Sepolia at ${utc(m.sentAt)}.` : "Sent from Arbitrum Sepolia."} ${m.lz?.statusMessage ? `LayerZero: ${m.lz.statusMessage}.` : "Waiting for LayerZero to verify and deliver it."}`,
        total: m.sentAt && !f ? `<span data-since="${m.sentAt}">${esc(dur(now - m.sentAt))}</span> since it was sent` : "",
      };
    }
    case "refused": {
      const r = REASONS[it?.reason ?? 0];
      return { sentence: `Refused on Stellar, as designed. ${r ? r.text : "The Relayer recorded a rejection."}`, total: r ? `reason ${it!.reason} ${r.name}` : "" };
    }
    case "cancelled":
      return { sentence: "Cancelled by the guardian before its eta. Nothing ran.", total: "" };
    case "expired":
      return { sentence: "Expired before it ran. Nothing changed.", total: "" };
  }
}

const NODE: Record<StepState, string> = {
  done: icon("check", 12),
  current: "",
  todo: "",
  stopped: icon("x", 12),
  skipped: "",
};
const SR: Record<StepState, string> = { done: "done", current: "in progress", todo: "not reached", stopped: "stopped here", skipped: "not run" };

function renderSteps(list: Step[], t0: number | undefined): string {
  return list
    .map((s, i) => {
      const next = list[i + 1];
      const seg = next ? (next.state === "skipped" ? "none" : next.state === "todo" ? "rule" : "ink") : "";
      const time =
        s.time !== undefined
          ? `<p class="step-time"><time datetime="${new Date(s.time * 1000).toISOString()}" title="${esc(local(s.time))}">${s.timeLabel ? `${esc(s.timeLabel)} ` : ""}${utcTime(s.time)}</time>${
              t0 !== undefined && i > 0 && !s.timeLabel ? `<span class="off">+${dur(s.time - t0)}</span>` : ""
            }</p>`
          : "";
      const proof = s.proof ? `<div class="step-proof">${hash(s.proof.value, s.proof.href, s.proof.what, s.proof.where)}</div>` : s.note ? `<p class="step-note">${esc(s.note)}</p>` : "";
      return `<li class="step is-${s.state}" style="--i:${i}">
        ${seg ? `<span class="seg seg-${seg}" aria-hidden="true"></span>` : ""}
        <span class="node" aria-hidden="true">${NODE[s.state]}</span>
        <h3 class="step-name">${esc(s.name)}<span class="visually-hidden">, ${SR[s.state]}</span></h3>
        <p class="step-line">${esc(s.line)}</p>
        ${time}${proof}
      </li>`;
    })
    .join("");
}

const EMPTY_STEPS: Step[] = [
  { name: "Voted", state: "todo", line: "A Governor vote passes on Arbitrum Sepolia and calls the Broadcaster." },
  { name: "Verified", state: "todo", line: "LayerZero’s DVN verifies the message." },
  { name: "Queued", state: "todo", line: "The Relayer checks the lane’s scope and queues it with a delay." },
  { name: "Executed", state: "todo", line: "After the delay anyone can run it, and the Agent makes the call." },
  { name: "Changed", state: "todo", line: "The pool or factory reads back the new value." },
];

export function freshness(): string {
  const c = S.core;
  if (!c) return "";
  return `<p class="fresh">Read from Stellar testnet at ledger ${ledgerNow("testnet")}, <span data-read="testnet">${esc(ago(c.readAt / 1000))}</span>.</p>`;
}

/** The crossing panel. `decision` is the serif line above the steps (the hero shows it; the message page has it as h1). */
export function crossing(m: Msg | null, opts: { decision?: string; animate?: boolean; href?: string; head?: boolean } = {}): string {
  const draw = opts.animate ? " draw" : "";
  const head = opts.head !== false;
  if (!m) {
    return `<div class="xpanel${draw}">
      ${head ? `<div class="xhead"><p class="xsentence"><strong>No message has crossed on this deployment yet.</strong> Run <code>npm run vote -- set-fee 1000000</code> and its five steps appear here, each with its time and proof.</p></div>` : ""}
      ${sides()}
      <ol class="steps">${renderSteps(EMPTY_STEPS, undefined)}</ol>
      ${head ? freshness() : ""}
    </div>`;
  }
  const list = steps(m);
  const h = headline(m);
  const date = m.sentAt ?? m.item?.queuedAt;
  if (!head) {
    return `<div class="xpanel${draw}">
      ${sides()}
      <ol class="steps" aria-label="Steps from Arbitrum Sepolia to Stellar testnet">${renderSteps(list, m.sentAt ?? undefined)}</ol>
    </div>`;
  }
  return `<div class="xpanel${draw}">
    <div class="xhead">
      ${opts.decision ? `<p class="decision">${opts.href ? `<a href="${esc(opts.href)}">${esc(opts.decision)}</a>` : esc(opts.decision)}</p>` : ""}
      <div class="xstatus">
        ${pill(m.state)}
        <p class="xsentence">${esc(h.sentence)}</p>
        ${h.total ? `<p class="xtotal">${h.total}</p>` : ""}
      </div>
      <p class="xmeta"><span>${m.lane.charAt(0) + m.lane.slice(1).toLowerCase()} lane, nonce ${m.nonce}, Writ ${esc(m.ver)}</span>${date ? `<span>${utcDate(date)}, times in UTC</span>` : ""}</p>
    </div>
    ${sides()}
    <ol class="steps" aria-label="Steps from Arbitrum Sepolia to Stellar testnet">${renderSteps(list, m.sentAt ?? undefined)}</ol>
    ${freshness()}
  </div>`;
}

const sides = () => `<div class="sides" aria-hidden="true"><span>Arbitrum Sepolia</span><span>Stellar testnet</span></div>`;
