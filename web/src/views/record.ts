// The ledger (#/messages) and one message (#/m/<lane>-<nonce>).
import { LANES, REASONS, laneLabel, link, versionOf, type LaneName } from "../data";
import { amp, argHint, argName, delay, esc, int, label, mult, pct, short, tokens, utc } from "../format";
import { changes, crossing, freshness } from "../crossing";
import { S, groupOf, messages, settled, type Group, type Msg } from "../store";
import { counts, decision, emptyRecord, errorLine, ledgerNow, ledgerSkeleton, ledgerTable } from "../parts";
import { ext, hash, icon, skeleton } from "../ui";

// ---------- #/messages ----------

const GROUPS: [Group | "", string][] = [
  ["", "All"],
  ["executed", "Executed"],
  ["waiting", "Queued or in flight"],
  ["stopped", "Refused, cancelled or expired"],
];

export function messagesPage(q: URLSearchParams): string {
  const status = (q.get("status") ?? "") as Group | "";
  const lane = (q.get("lane") ?? "").toUpperCase() as LaneName | "";
  const all = messages();
  const list = all.filter((m) => (!status || groupOf(m.state) === status) && (!lane || m.lane === lane));
  const href = (s: string, l: string) => {
    const p = new URLSearchParams();
    if (s) p.set("status", s);
    if (l) p.set("lane", l.toLowerCase());
    const qs = p.toString();
    return `#/app/messages${qs ? "?" + qs : ""}`;
  };
  const chip = (h: string, text: string, on: boolean) => `<a class="chip" href="${h}"${on ? ' aria-current="true"' : ""}>${esc(text)}</a>`;
  const filters = `<nav class="filters" aria-label="Filter messages">
    <div class="chips" role="group" aria-label="Status">${GROUPS.map(([g, t]) => chip(href(g, lane), t, g === status)).join("")}</div>
    <div class="chips" role="group" aria-label="Lane">${[["", "All lanes"], ...LANES.map((l) => [l, laneLabel(l as LaneName)])].map(([l, t]) => chip(href(status, l), t, l === lane)).join("")}</div>
  </nav>`;
  let body: string;
  if (!settled()) body = ledgerSkeleton();
  else if (!all.length) body = emptyRecord();
  else if (!list.length) body = `<div class="empty"><p>No message matches these filters.</p><p><a href="#/app/messages">Show all messages</a></p></div>`;
  else body = ledgerTable(list);
  return `<section class="page" aria-labelledby="h1">
    <h1 id="h1" class="page-h">Every message on testnet</h1>
    <p class="page-lead">Read from each Writ Relayer on Stellar testnet, joined with LayerZero Scan and the evidence file the vote script writes. A message stays on the Relayer it was sent to, so an earlier version’s messages keep their own lane numbers.</p>
    ${errorLine()}
    ${counts(all)}
    ${freshness()}
    ${filters}
    ${body}
  </section>`;
}

// ---------- #/m/<id> ----------

function valuesTable(rows: [string, string, string?][], heads: string[]): string {
  return `<div class="table-wrap"><table class="kv">
    <thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td data-label="${esc(heads[i])}">${c ?? ""}</td>`)).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

function liveValues(): string {
  const c = S.core;
  if (!c) return S.coreError ? `<p class="muted">Current values are not readable right now.</p>` : skeleton(3);
  const p = c.pool, f = c.factory;
  const v = (x: string | null) => (x === null ? `<span class="muted">not readable</span>` : `<span class="num">${esc(x)}</span>`);
  return `${valuesTable(
    [
      ["Pool fee", v(p.fee !== null ? pct(p.fee) : null)],
      ["Off-peg fee multiplier", v(p.offpeg !== null ? mult(p.offpeg) : null)],
      ["Amplification A", v(p.aPrecise !== null ? amp(p.aPrecise) : null)],
      ["1,000 TUSDA buys", v(p.quote !== null ? `${tokens(p.quote)} TUSDB` : null)],
      ["Factory admin", f.admin ? `${hash(f.admin, link.stellarAny(f.admin), "factory admin", "stellar.expert")} ${esc(label(f.admin) === short(f.admin) ? "" : label(f.admin))}` : v(null)],
      ["Factory pending admin", f.futureAdmin ? `${hash(f.futureAdmin.admin, link.stellarAny(f.futureAdmin.admin), "pending admin", "stellar.expert")} until ${utc(f.futureAdmin.deadline)}` : `<span class="muted">none</span>`],
      ["Factory fee receiver", f.feeReceiver ? `${hash(f.feeReceiver, link.stellarAny(f.feeReceiver), "fee receiver", "stellar.expert")} ${esc(label(f.feeReceiver) === short(f.feeReceiver) ? "" : label(f.feeReceiver))}` : v(null)],
    ],
    ["Value", "Now"],
  )}<p class="muted">Read from the pool and factory at testnet ledger ${ledgerNow("testnet")}.</p>`;
}

function whatChanged(m: Msg): string {
  const b = m.run?.before, a = m.run?.after;
  let body: string;
  if (b && a && m.state === "executed") {
    const rows = changes(b, a).map(
      (c) => [c.label, `<span class="num">${esc(c.before)}</span>`, c.changed ? `<span class="num after">${esc(c.after)}</span> <span class="tag">changed</span>` : `<span class="num muted">${esc(c.after)}</span> <span class="muted">same</span>`] as [string, string, string],
    );
    body = `${valuesTable(rows, ["Value", `Before, ledger ${int(b.ledger)}`, `After, ledger ${int(a.ledger)}`])}
      <p class="muted">Both reads are simulations the vote script ran on testnet, the first just before <code>execute</code>, the second after it. From <code>evidence/runs.json</code>, run <code>${esc(m.run!.id)}</code>.</p>`;
  } else if (m.state === "executed") {
    body = `<p>No before and after reads for this message in the evidence file. These are the values now.</p>${liveValues()}`;
  } else if (groupOf(m.state) === "stopped") {
    body = `<p>Nothing changed: this message did not run.</p>`;
  } else {
    body = `<p>Nothing has changed yet. These are the values now.</p>${liveValues()}`;
  }
  return `<section class="block" aria-labelledby="changed-h"><h2 id="changed-h">What changed</h2>${body}</section>`;
}

function decoded(m: Msg): string {
  const it = m.item;
  let body: string;
  if (it && it.calls.length) {
    const agent = versionOf(m.relayer)?.agent ?? "unknown";
    const lines: string[] = [`Call via agent (${agent}):`];
    it.calls.forEach((c, i) => {
      const last = i === it.calls.length - 1;
      const t = last ? " " : "│";
      lines.push(`${last ? "└" : "├"}─ To: ${c.target}${label(c.target) !== short(c.target) ? `  (${label(c.target)})` : ""}`);
      lines.push(`${t}  ├─ Function: ${c.func}`);
      lines.push(`${t}  └─ Inputs: ${c.args.length ? "" : "none"}`);
      c.args.forEach((x, j) => {
        const hint = argHint(c.func, j, x.value);
        lines.push(`${t}       ${argName(c.func, j)}  ${x.value} ${x.type}${hint ? `  (${hint})` : ""}`);
      });
    });
    const bytes = it.callsXdrHex.length / 2;
    body = `<pre class="tree">${esc(lines.join("\n"))}</pre>
      <details class="raw"><summary>Raw calls as stored on Stellar, XDR hex, ${int(bytes)} bytes</summary>
        <div class="raw-body"><button type="button" class="btn btn-small" data-copy="${it.callsXdrHex}">Copy hex</button><pre>${it.callsXdrHex}</pre></div>
      </details>`;
  } else if (it) {
    body = `<p>The Relayer does not store the calls of a message it refuses. It keeps the body hash, ${hash(it.bodyHash, undefined, "body hash")}, which is keccak256 of the body the Broadcaster sent.</p>
      ${m.run?.description ? `<p>The vote script describes this body as: ${esc(m.run.description)}.</p>` : ""}
      ${m.srcTx ? `<p>The full body is in the <code>Broadcast</code> event of the ${ext(link.evmTx(m.srcTx), "Arbitrum Sepolia transaction")}.</p>` : ""}`;
  } else {
    body = `<p>Not on Stellar yet, so there are no decoded calls to show. ${m.srcTx ? `The body is in the <code>Broadcast</code> event of the ${ext(link.evmTx(m.srcTx), "Arbitrum Sepolia transaction")}.` : ""}</p>`;
  }
  return `<section class="block" aria-labelledby="decoded-h"><h2 id="decoded-h">The order, decoded</h2>${body}</section>`;
}

type Result = "pass" | "fail" | "pending" | "none";
function checks(m: Msg): string {
  const it = m.item, c = S.core;
  const rows: { req: string; res: Result; detail: string }[] = [];
  // The peer of the Relayer this message went to, read live.
  const rawPeer = m.current ? c?.peer : S.peers.get(m.relayer);
  const peer = rawPeer ? `0x${rawPeer.slice(-40)}` : null;
  const bc = versionOf(m.relayer)?.broadcaster?.toLowerCase();
  rows.push({
    req: "Sent by the Relayer’s registered peer on Arbitrum Sepolia",
    res: it ? "pass" : "pending",
    detail: it
      ? `The generated lz_receive accepts only the peer set for Arbitrum Sepolia, and this item exists. Peer of the ${m.ver} Relayer now: ${peer ?? (m.current || S.peers.has(m.relayer) ? "none set" : "not read yet")}${peer && bc ? (peer.toLowerCase() === bc ? `, the Writ ${m.ver} Broadcaster` : ", which is not the Broadcaster in the deployment file") : ""}.`
      : "Checked when the message arrives on Stellar.",
  });
  rows.push({ req: "Next nonce on its lane", res: it ? "pass" : "pending", detail: it ? `Queued as nonce ${m.nonce}; the Relayer reverts any other nonce, so nothing is skipped or replayed.` : "Checked on arrival." });
  const bad = it && it.status === "Rejected";
  const decodeFail = bad && (it!.reason === 109 || it!.reason === 110);
  rows.push({
    req: "Body is a list of 1 to 8 Soroban calls",
    res: !it ? "pending" : decodeFail ? "fail" : "pass",
    detail: decodeFail ? `${it!.reason} ${REASONS[it!.reason].name}: ${REASONS[it!.reason].text}` : it ? (bad ? "Decoded." : `Decoded into ${it.calls.length} ${it.calls.length === 1 ? "call" : "calls"}.`) : "Checked on arrival.",
  });
  const scopeFail = bad && it!.reason === 108;
  const pairs = it?.calls.map((x) => `${x.func} on ${label(x.target)}`).join(", ");
  rows.push({
    req: `Every call is in the ${laneLabel(m.lane).toLowerCase()} lane’s scope table`,
    res: !it ? "pending" : decodeFail ? "none" : scopeFail ? "fail" : "pass",
    detail: scopeFail ? `108 FunctionNotAllowed: ${REASONS[108].text} See the scope table on the keys page.` : decodeFail ? "Not checked, because the body did not decode." : it ? `Allowed: ${pairs}.` : "Checked on arrival.",
  });
  const sepoliaHash = m.run?.bodyHash;
  rows.push({
    req: "Body hash on Stellar equals the one recorded on Arbitrum Sepolia",
    res: !it || !sepoliaHash ? "none" : sepoliaHash.toLowerCase() === it.bodyHash.toLowerCase() ? "pass" : "fail",
    detail: !it ? "Compared once the item exists." : !sepoliaHash ? `Stellar has ${short(it.bodyHash)}; the evidence file has no Arbitrum Sepolia record to compare it with.` : `Stellar ${short(it.bodyHash)}, Arbitrum Sepolia Broadcast event ${short(sepoliaHash)}.`,
  });
  if (it && it.status !== "Rejected" && !(it.status === "Expired" && it.doneAt === it.queuedAt)) {
    const d = it.eta - it.queuedAt;
    if (it.status === "Executed") {
      rows.push({ req: `Waited for the lane’s delay (${delay(d)})`, res: it.doneAt >= it.eta ? "pass" : "fail", detail: `Queued ${utc(it.queuedAt)}, eta ${utc(it.eta)}, ran ${utc(it.doneAt)}.` });
      rows.push({ req: "Ran before its deadline", res: it.doneAt <= it.deadline ? "pass" : "fail", detail: `Deadline ${utc(it.deadline)}.` });
    } else if (it.status === "Cancelled") {
      rows.push({ req: "Guardian cancelled before the eta", res: it.doneAt < it.eta ? "pass" : "fail", detail: `Cancelled ${utc(it.doneAt)}, eta was ${utc(it.eta)}.` });
    } else if (it.status === "Queued") {
      rows.push({ req: `Waits for the lane’s delay (${delay(d)})`, res: "pending", detail: `Eta ${utc(it.eta)}, deadline ${utc(it.deadline)}.` });
    }
  }
  const RES: Record<Result, string> = {
    pass: `${icon("check", 16)}Pass`,
    fail: `${icon("x", 16)}Fail`,
    pending: `${icon("clock", 16)}Not yet`,
    none: "Not checked",
  };
  return `<section class="block" aria-labelledby="checks-h"><h2 id="checks-h">Checks</h2>
    <ul class="checks">${rows
      .map((r) => `<li class="check is-${r.res}"><p class="check-req">${esc(r.req)}</p><p class="check-res">${RES[r.res]}</p><p class="check-detail">${esc(r.detail)}</p></li>`)
      .join("")}</ul>
  </section>`;
}

function proofs(m: Msg): string {
  const e = m.run?.evm ?? {}, st = m.run?.stellar ?? {}, it = m.item;
  const rows: [string, string][] = [];
  const evm = (h?: string) => (h ? hash(h, link.evmTx(h), "Arbitrum Sepolia transaction", "Arbiscan") : "");
  if (e.proposeTx) rows.push(["Proposal created on Arbitrum Sepolia", evm(e.proposeTx)]);
  if (e.voteTx) rows.push(["Vote cast on Arbitrum Sepolia", evm(e.voteTx)]);
  if (m.srcTx) rows.push([m.lane === "EMERGENCY" ? "Broadcast by the emergency key" : "Proposal executed, order broadcast", evm(m.srcTx)]);
  if (e.governor) rows.push(["Governor", hash(e.governor, link.evmAddr(e.governor), "Governor", "Arbiscan")]);
  if (e.proposalId) rows.push(["Proposal id", `<code class="long">${esc(e.proposalId)}</code>`]);
  if (e.feePaidEth) rows.push(["ETH sent with the broadcast", `<span class="num">${esc(e.feePaidEth)} ETH</span> <span class="muted">(LayerZero refunds what it does not use)</span>`]);
  const guid = it?.guid ?? m.lz?.guid ?? m.run?.lz?.guid;
  if (guid) rows.push(["LayerZero guid", hash(guid, m.srcTx ? link.lzTx(m.srcTx) : undefined, "LayerZero guid", "LayerZero Scan")]);
  if (m.lz) rows.push(["LayerZero Scan status", `${esc(m.lz.status.toLowerCase())}${m.lz.statusMessage ? `, ${esc(m.lz.statusMessage)}` : ""}`]);
  const dst = m.run?.lz?.deliverTx ?? m.lz?.dstTx ?? m.run?.lz?.dstTx;
  if (dst) rows.push([m.run?.lz?.deliverTx ? "Delivered by hand (npm run deliver)" : "Delivered to the Relayer", hash(dst.replace(/^0x/, ""), link.stellarTx(dst), "Stellar delivery transaction", "stellar.expert")]);
  if (it) rows.push(["Queued at", `<span class="num">${utc(it.queuedAt)}</span>, ${ext(link.stellarLedger(it.queuedLedger), `ledger ${int(it.queuedLedger)}`)}`]);
  if (st.executeTx) rows.push(["Executed on Stellar", hash(st.executeTx, link.stellarTx(st.executeTx), "Stellar execute transaction", "stellar.expert")]);
  if (st.cancelTx) rows.push(["Cancelled by the guardian", hash(st.cancelTx, link.stellarTx(st.cancelTx), "Stellar cancel transaction", "stellar.expert")]);
  if (it?.doneLedger) rows.push(["Settled at", `<span class="num">${utc(it.doneAt)}</span>, ${ext(link.stellarLedger(it.doneLedger), `ledger ${int(it.doneLedger)}`)}`]);
  if (it) rows.push(["Body hash on Stellar", hash(it.bodyHash, undefined, "body hash")]);
  if (m.run?.bodyHash) rows.push(["Body hash on Arbitrum Sepolia", hash(m.run.bodyHash, undefined, "Arbitrum Sepolia body hash")]);
  rows.push([`Relayer (Writ ${m.ver})`, hash(m.relayer, link.stellarContract(m.relayer), "Relayer", "stellar.expert")]);
  return `<section class="block" aria-labelledby="proof-h"><h2 id="proof-h">Every proof</h2>
    <dl class="proofs">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
    <p class="muted">${m.run ? `Arbitrum Sepolia transactions from <code>evidence/runs.json</code>, run <code>${esc(m.run.id)}</code>. ` : ""}Stellar values read live from the Relayer.</p>
  </section>`;
}

export function messagePage(id: string, first: boolean): string {
  const m = messages().find((x) => x.id === id);
  if (!m) {
    if (!settled()) return `<section class="page" aria-busy="true"><h1 id="h1" class="page-h">Message ${esc(id)}</h1>${skeleton(5)}</section>`;
    const [l, n] = id.split("-");
    // Only an id of the live Relayer ("parameter-0") can be checked against its nonces.
    const lane = LANES.find((x) => x.toLowerCase() === l);
    const next = lane && S.core ? S.core.nonces[LANES.indexOf(lane)][0] : null;
    return `<section class="page" aria-labelledby="h1">
      <p class="crumb"><a href="#/app/messages">All messages</a></p>
      <h1 id="h1" class="page-h">No message ${esc(id)} on this deployment</h1>
      ${errorLine()}
      <p>${lane && next !== null ? `The ${laneLabel(lane).toLowerCase()} lane has ${next} ${next === 1 ? "message" : "messages"} on the live Relayer, numbered from 0${next ? ` to ${next - 1}` : ""}; nonce ${esc(n)} is not one of them.` : "Message addresses look like #/app/m/parameter-0: a lane, then a nonce. A message on an earlier Relayer starts with its version, as in #/app/m/v2-parameter-0."}</p>
      <p><a href="#/app/messages">See every message</a></p>
    </section>`;
  }
  return `<section class="page" aria-labelledby="h1">
    <p class="crumb"><a href="#/app/messages">All messages</a></p>
    <h1 id="h1" class="page-h decision-h">${esc(decision(m))}</h1>
    ${errorLine()}
    ${crossing(m, { animate: first })}
    ${whatChanged(m)}
    ${decoded(m)}
    ${checks(m)}
    ${proofs(m)}
  </section>`;
}
