// Dashboard pages: overview (#/app), deployment (#/app/deployment) and health (#/app/health).
import { StrKey } from "@stellar/stellar-sdk";
import { CHALLENGE, CUR, D, LANES, PREV, REASONS, RUNS, VERSIONS, explorer, laneLabel, link, nameOf, type Version } from "../data";
import { amp, delay, esc, pct, short, utcDate } from "../format";
import { crossing, freshness } from "../crossing";
import { S, messageOf, messages, runRelayer, settled } from "../store";
import { adminLine, adminSteps, attackTable, challengeCount, challengeWhen, decision, emptyRecord, errorLine, ledgerNow, ledgerSkeleton, ledgerTable, msgHref } from "../parts";
import { H, checks, loadHealth, tally, type Check } from "../health";
import { liveAttack } from "../attack";
import { command, ext, hash, icon, pill, skeleton } from "../ui";

const head = (title: string, lead: string) => `<header class="page-head"><h1 id="h1" class="page-h">${esc(title)}</h1><p class="page-lead">${lead}</p></header>`;

// ---------- overview ----------

function laneCard(i: number): string {
  const c = S.core;
  const lane = LANES[i];
  const funcs = new Set(D.writ.scopes.filter((s) => s.lane === i).map((s) => s.func)).size;
  const mine = messages().filter((m) => m.laneId === i && m.current);
  const last = mine.sort((a, b) => b.nonce - a.nonce)[0];
  const queued = [...S.items.entries()].filter(([k, it]) => k.startsWith(lane.toLowerCase() + "-") && it.status === "Queued").length;
  const v = (x: string | number | null) => (x === null ? `<span class="muted">not readable</span>` : `<span class="num">${esc(x)}</span>`);
  return `<article class="card lane">
    <div class="lane-head"><h2 class="h5">${esc(laneLabel(lane))}</h2><span class="tag-quiet">lane ${i}</span></div>
    <p class="lane-delay"><span class="num">${c ? esc(delay(c.delays[i])) : "…"}</span><span>delay</span></p>
    <dl class="lane-facts">
      <div><dt>Next nonce</dt><dd>${c ? v(c.nonces[i][0]) : skeleton(1)}</dd></div>
      <div><dt>Next to run</dt><dd>${c ? v(`#${c.nonces[i][1]}`) : skeleton(1)}</dd></div>
      <div><dt>Queued now</dt><dd>${c ? v(queued) : skeleton(1)}</dd></div>
      <div><dt>May call</dt><dd><a href="#/app/keys">${funcs} ${funcs === 1 ? "function" : "functions"}</a></dd></div>
    </dl>
    <p class="lane-last">${last ? `${pill(last.state)} <a href="${msgHref(last)}">${esc(decision(last))}</a>` : `<span class="muted">${settled() ? `No message on this lane of ${CUR.tag} yet.` : "Reading"}</span>`}</p>
  </article>`;
}

function adminCard(): string {
  const c = S.core;
  let body: string;
  if (!c) body = S.coreError ? `<p class="muted">Not readable right now.</p>` : skeleton(3);
  else {
    const a = c.factory.admin, f = c.factory.futureAdmin;
    body = `<dl class="facts compact">
      <dt>factory.admin()</dt><dd>${a ? `${hash(a, link.stellarAny(a), "factory admin", "stellar.expert")} ${esc(nameOf(a) ?? "")}` : "not readable"}</dd>
      <dt>future_admin()</dt><dd>${f ? `${hash(f.admin, link.stellarAny(f.admin), "pending admin", "stellar.expert")} ${esc(nameOf(f.admin) ?? "")}` : "none pending"}</dd>
    </dl>
    <p>${esc(adminLine())}</p>
    ${adminSteps()}`;
  }
  return `<article class="card"><div class="card-head"><h2 class="h5">Curve factory admin</h2><a class="link-arrow" href="#/app/keys">Every power${icon("arrowRight", 16)}</a></div>${body}</article>`;
}

function healthCard(): string {
  const list = checks();
  const t = tally(list);
  const bad = list.filter((x) => x.result === "fail" || x.result === "error");
  return `<article class="card">
    <div class="card-head"><h2 class="h5">Health</h2><a class="link-arrow" href="#/app/health">All checks${icon("arrowRight", 16)}</a></div>
    <p class="big-figure"><span class="num">${t.pass}</span><span> of ${t.total} checks pass${t.done ? "" : ", still reading"}</span></p>
    ${bad.length ? `<ul class="mini-checks">${bad.map((x) => `<li class="is-${x.result}">${icon(x.result === "fail" ? "x" : "info", 14)}<span>${esc(x.name)}</span></li>`).join("")}</ul>` : t.done ? `<p class="muted">Every check passes.</p>` : ""}
    <p class="src"><code>npm run status</code> runs these and more: 24 checks.</p>
  </article>`;
}

export function overviewPage(first: boolean): string {
  loadHealth();
  const list = messages();
  const latest = list[0] ?? null;
  return `<section class="page" aria-labelledby="h1">
    ${head("Overview", `Writ ${CUR.tag} on Stellar testnet, with the messages of the versions it replaced. ${S.core ? `Ledger ${ledgerNow("testnet")}, read <span data-read>just now</span>; again every 15 s.` : "Reading the Relayer."}`)}
    ${errorLine()}
    <div class="lanes">${laneCard(0)}${laneCard(1)}${laneCard(2)}</div>
    <article class="card">
      <div class="card-head"><h2 class="h5">Latest message</h2>${latest ? `<a class="link-arrow" href="${msgHref(latest)}">Open it${icon("arrowRight", 16)}</a>` : ""}</div>
      ${settled() ? crossing(latest, { decision: latest ? decision(latest) : undefined, href: latest ? msgHref(latest) : undefined, animate: first }) : skeleton(5)}
    </article>
    <div class="grid-2">${healthCard()}${adminCard()}</div>
    <article class="card">
      <div class="card-head"><h2 class="h5">Recent messages</h2><a class="link-arrow" href="#/app/messages">All messages${icon("arrowRight", 16)}</a></div>
      ${!settled() ? ledgerSkeleton() : list.length ? ledgerTable(list.slice(0, 5)) : emptyRecord()}
    </article>
  </section>`;
}

// ---------- deployment ----------

const TX_LABELS: Record<string, string> = {
  multisigTx: "Curve’s testnet multisig set up, 3 of 5",
  factoryTx: "Curve factory instantiated from Curve’s mainnet wasm",
  registerTx: "Pool implementation registered",
  deployableTx: "Implementation marked deployable",
  poolTx: "TUSDA/TUSDB pool deployed",
  liquidityTx: "Liquidity added",
  commitTx: "Multisig proposed the v2 Agent as factory admin",
  agentTx: "Agent deployed",
  relayerTx: "Relayer deployed",
  peerTx: "Peer set to the other chain",
  delegateTx: "Relayer’s endpoint delegate removed",
  renounceTx: "Relayer ownership renounced",
  tokenTx: "Vote token deployed",
  delegateVotesTx: "Votes delegated to the holder",
  ownershipGovernorTx: "Ownership Governor deployed",
  parameterGovernorTx: "Parameter Governor deployed",
  broadcasterTx: "Broadcaster deployed",
  broadcasterPeerTx: "Broadcaster peer set to its Relayer",
  handoverOwnerTx: "Broadcaster owner handed to the Ownership Governor",
  handoverDelegateTx: "Broadcaster LayerZero delegate handed to the Ownership Governor",
  curveCommitTx: "Multisig proposed this version’s Agent as factory admin",
};

/** A setup transaction: Stellar, Arbitrum Sepolia, or (eth) Ethereum Sepolia for v1 and the first attempt. */
function txLink(h: string, eth = false): string {
  if (!h.startsWith("0x")) return hash(h, link.stellarTx(h), "Stellar transaction", "stellar.expert");
  return eth ? hash(h, link.ethTx(h), "Ethereum Sepolia transaction", "Etherscan") : hash(h, link.evmTx(h), "Arbitrum Sepolia transaction", "Arbiscan");
}
const MISSING = `<span class="muted">not in the deployment file yet</span>`;

function wasmCell(id: string, recorded: string | undefined): string {
  if (!recorded) return `<span class="muted">not recorded</span>`;
  const live = H.instancesRead ? H.instances.get(id) : undefined;
  const status =
    live === undefined
      ? `<span class="muted">checking</span>`
      : live === null
        ? `<span class="muted">instance not readable</span>`
        : live.wasmHash === recorded
          ? `<span class="yes">${icon("check", 14)}matches the live instance</span>`
          : `<span class="no">${icon("x", 14)}live instance runs ${esc(short(live.wasmHash ?? "none"))}</span>`;
  return `${hash(recorded, undefined, "wasm hash")}<br />${status}`;
}

function contractsTable(rows: [string, string | undefined, string, string?, string?][]): string {
  // name, id, explorer href, creation tx, wasm cell
  const hasWasm = rows.some((r) => r[4] !== undefined);
  return `<div class="table-wrap"><table class="deploy">
    <thead><tr><th scope="col">Contract</th><th scope="col">Address</th><th scope="col">Created in</th>${hasWasm ? '<th scope="col">Wasm</th>' : ""}</tr></thead>
    <tbody>${rows
      .map(
        ([n, id, href, tx, wasm]) =>
          `<tr><th scope="row" data-label="Contract">${esc(n)}</th><td data-label="Address">${id ? hash(id, href, n, explorer(href)) : MISSING}</td><td data-label="Created in">${tx ? txLink(tx) : `<span class="muted">not recorded</span>`}</td>${hasWasm ? `<td data-label="Wasm">${wasm ?? ""}</td>` : ""}</tr>`,
      )
      .join("")}</tbody></table></div>`;
}

/** The ids of one version. The live wasm check runs only for the versions health.ts reads (live and previous). */
function versionFacts(v: Version): string {
  const g: Record<string, unknown> = v.current ? (D.evm ?? {}) : (v.record ?? {});
  const chain = v.arbitrum ? "Arbitrum Sepolia" : "Ethereum Sepolia";
  const evm = (a: unknown, what: string) =>
    typeof a === "string" ? `${hash(a, v.arbitrum ? link.evmAddr(a) : link.ethAddr(a), `${v.tag} ${what}`, v.arbitrum ? "Arbiscan" : "Etherscan")} on ${chain}` : "";
  const wasm = (id: string, w: unknown, what: string) => {
    if (typeof w !== "string") return "not recorded";
    return v.current || v === PREV ? wasmCell(id, w) : hash(w, undefined, `${v.tag} ${what} wasm`);
  };
  const rows: [string, string][] = [
    ["Relayer", hash(v.relayer, link.stellarContract(v.relayer), `${v.tag} Relayer`, "stellar.expert")],
    ["Agent", hash(v.agent, link.stellarContract(v.agent), `${v.tag} Agent`, "stellar.expert")],
    ["Broadcaster", evm(v.broadcaster, "Broadcaster") || `${MISSING}`],
    ["Ownership Governor", evm(g.ownershipGovernor, "Ownership Governor")],
    ["Parameter Governor", evm(g.parameterGovernor, "Parameter Governor")],
    ["Relayer wasm", wasm(v.relayer, v.current ? D.writ.relayerWasm : v.record?.relayerWasm, "Relayer")],
    ["Agent wasm", wasm(v.agent, v.current ? D.writ.agentWasm : v.record?.agentWasm, "Agent")],
  ];
  return `<dl class="facts compact">${rows.filter(([, x]) => x).map(([k, x]) => `<dt>${k}</dt><dd>${x}</dd>`).join("")}</dl>`;
}

/** An ownership vote as a link to its message: from its run in evidence/runs.json, else from the Relayer by the call it makes. */
function voteLink(actions: string[], relayer: string, func: string, text: string, withPill = true): string | null {
  const r = [...RUNS].reverse().find((x) => actions.includes(x.action) && runRelayer(x) === relayer);
  const m = (r ? messageOf(r) : null) ?? messages().find((x) => x.relayer === relayer && x.lane === "OWNERSHIP" && x.item?.calls.some((c) => c.func === func)) ?? null;
  if (!m) return r ? `<span class="muted">${esc(text)}: recorded, not on Stellar yet</span>` : null;
  return `${withPill ? `${pill(m.state)} ` : ""}<a href="${msgHref(m)}">${esc(text)}</a>`;
}

export function deploymentPage(): string {
  loadHealth();
  const w = D.writ, cv = D.curve, e = D.evm ?? {};
  const stellar: [string, string, string, string?, string?][] = [
    ["Relayer", w.relayer, link.stellarContract(w.relayer), w.relayerTx, wasmCell(w.relayer, w.relayerWasm)],
    ["Agent", w.agent, link.stellarContract(w.agent), w.agentTx, wasmCell(w.agent, w.agentWasm)],
    ["Guardian key", w.guardian, link.stellarAccount(w.guardian), undefined, undefined],
    ["LayerZero endpoint", w.endpoint, link.stellarContract(w.endpoint), undefined, undefined],
  ];
  const evm: [string, string | undefined, string, string?][] = [];
  const add = (n: string, id: unknown, tx: unknown) => {
    const a = typeof id === "string" ? id : undefined;
    evm.push([n, a, a ? link.evmAddr(a) : "", typeof tx === "string" ? tx : undefined]);
  };
  add("Broadcaster", e.broadcaster, e.broadcasterTx);
  add("Ownership Governor", e.ownershipGovernor, e.ownershipGovernorTx);
  add("Parameter Governor", e.parameterGovernor, e.parameterGovernorTx);
  add("Vote token", e.token, e.tokenTx);
  add("Emergency key", e.emergencyAdmin, undefined);
  add("LayerZero endpoint", e.endpoint, undefined);
  const curve: [string, string, string, string?][] = [
    ["Curve factory", cv.factory, link.stellarContract(cv.factory), cv.factoryTx],
    ["Curve pool TUSDA/TUSDB", cv.pool, link.stellarContract(cv.pool), cv.poolTx],
    ["Curve testnet multisig", cv.admin, link.stellarAccount(cv.admin), cv.multisigTx],
    ...cv.tokens.map((t) => [`${t.code} token`, t.contract, link.stellarContract(t.contract), undefined] as [string, string, string, string?]),
  ];

  const txs: [string, string, boolean][] = [];
  for (const block of [cv, w, e] as Record<string, unknown>[]) {
    for (const [k, v] of Object.entries(block)) if (k.endsWith("Tx") && typeof v === "string") txs.push([`${TX_LABELS[k] ?? k}${block === w && k === "peerTx" ? " (Relayer to Broadcaster)" : block === e && k === "peerTx" ? " (Broadcaster to Relayer)" : ""}`, v, false]);
  }
  for (const v of VERSIONS.slice(1)) {
    for (const [k, x] of Object.entries(v.record ?? {})) {
      if (k.endsWith("Tx") && typeof x === "string") txs.push([`${v.tag}: ${TX_LABELS[k] ?? k}${k === "peerTx" ? " (Relayer to Broadcaster)" : ""}`, x, !v.arbitrum]);
    }
  }

  const version = (tag: string, current: boolean, body: string) =>
    `<li class="ver${current ? " is-current" : ""}"><span class="ver-dot" aria-hidden="true"></span><div class="ver-body"><p class="ver-tag">${tag}</p>${body}</div></li>`;
  const replaced = `<span class="pill pill-bad">${icon("ban", 14)}Replaced</span>`;
  const review = "<code>docs/REVIEW.md</code>";
  const a = S.core?.factory.admin;
  const tookOver = voteLink(["take-over", "accept-ownership"], CUR.relayer, "accept_transfer_ownership", "take-over vote", false);

  const cur = version(
    `Writ ${CUR.tag} ${pill("executed").replace("Executed", "Live")}`,
    true,
    `<p>The deployment above. It fixes what the third pass of our own review (${review}) found in v3. The guardian’s <code>skip</code> now works only while a later LayerZero nonce is already verified, so it can only skip a message that was sent and is stuck (otherwise reason 118, ${esc(REASONS[118].name)}). Anyone can send a skipped message again with <code>Broadcaster.resend</code>, so its lane can move on. A WritGovernor proposal made before the last executed one can no longer run. It keeps v3’s fixes: the 21-day deadline cap, lane delays of at most 14 days, and proposals that expire 7200 blocks after the vote.</p>
     ${PREV ? `<p>${a === CUR.agent ? `It is Curve’s factory admin, read live${tookOver ? `. It took over with the ${tookOver}` : ""}.` : `Curve’s factory admin moves to it from ${PREV.tag} by two ownership votes, listed under ${PREV.tag}.`}</p>` : ""}
     ${versionFacts(CUR)}`,
  );

  // Why each replaced version that held Curve's admin was replaced.
  const WHY: Record<string, (pv: typeof CUR) => string> = {
    v3: () =>
      `The third pass of our own review (${review}) found that its <code>skip</code> passed any nonce to the endpoint, which only checks that the nonce is the next one. A guardian could have skipped nonces nobody had sent yet; those messages could then never be verified, and with the Relayer locked every lane would have stopped for good. Even a correct skip would have stopped the skipped message’s lane, because the Broadcaster could not send that lane nonce again.`,
    v2: (pv) => {
      const ramp = messages().find((m) => m.relayer === pv.relayer && m.item?.calls.some((c) => c.func === "ramp_a"));
      return `The second pass of our own review (${review}) found no upper bound on a message deadline, a lane delay that could outlast every message, no way to skip a LayerZero nonce once the Relayer was locked, and Governor proposals that never expire. ${pv.tag} also showed a blocked lane live: its PARAMETER <code>ramp_a</code>${ramp ? ` (<a href="${msgHref(ramp)}">${esc(ramp.id)}</a>)` : ""} was queued before Curve’s minimum ramp time, and Curve refused it with error 10203. The admin moved to v3 before that time came, so it can no longer run; anyone can expire it after its deadline, 30 Dec 2026 02:10 UTC.`;
    },
  };

  let prev = "";
  VERSIONS.forEach((PV, i) => {
    const NX = VERSIONS[i - 1];
    if (!NX || !WHY[PV.tag]) return;
    const accepted = [...RUNS].find((r) => (r.action === "accept-ownership" || r.action === "take-over") && runRelayer(r) === PV.relayer && r.stellar?.status === "Executed");
    const since = accepted?.stellar?.doneAt ? ` from ${utcDate(Date.parse(accepted.stellar.doneAt) / 1000)}` : "";
    const move = voteLink(["move-admin"], PV.relayer, "commit_transfer_ownership", "move-admin vote");
    const take = voteLink(["take-over", "accept-ownership"], NX.relayer, "accept_transfer_ownership", "take-over vote");
    const acceptMsg = accepted ? messageOf(accepted) : null;
    const acceptLink = acceptMsg ? `<a href="${msgHref(acceptMsg)}">${esc(accepted!.action)} vote</a>` : null;
    prev += version(
      `Writ ${PV.tag} ${replaced}`,
      false,
      `<p>Held Curve’s testnet factory admin${since}${acceptLink ? `, after the ${acceptLink}` : ""}. Replaced by ${NX.tag}. ${WHY[PV.tag](PV)}</p>
       <p>The admin moves from the ${PV.tag} Agent to the ${NX.tag} Agent by two ownership votes. First <code>move-admin</code> through ${PV.tag} runs <code>commit_transfer_ownership</code> to the ${NX.tag} Agent. Then <code>take-over</code> through ${NX.tag} runs <code>accept_transfer_ownership</code> and <code>set_fee_receiver</code> to the ${NX.tag} Agent.</p>
       <ul class="signers">
         <li>${move ?? `<span class="muted">${S.itemsRead ? `No move-admin vote has reached the ${PV.tag} Relayer yet.` : `Reading the ${PV.tag} Relayer.`}</span>`}</li>
         <li>${take ?? `<span class="muted">${S.itemsRead ? `No take-over vote has reached the ${NX.tag} Relayer yet.` : `Reading the ${NX.tag} Relayer.`}</span>`}</li>
       </ul>
       ${i === 1 && S.core ? `<p>Now: ${esc(adminLine())}</p>` : ""}
       ${versionFacts(PV)}`,
    );
  });

  const old = VERSIONS.find((v) => v.tag === "v1");
  const v1 = old
    ? version(
        `Writ ${old.tag} ${replaced}`,
        false,
        `<p>The first deployment. The first pass of our own review (${review}) found a high-severity bug (F1): a body whose elements were not calls passed the Agent’s decode, then made the Relayer’s own frame panic, so the message reverted instead of being recorded as rejected. Every later message on that lane would then fail with a nonce gap, and nothing could skip it. ${old.tag} was retired and v2 deployed with the fix, before ${old.tag} ever held Curve’s admin.</p>
         ${versionFacts(old)}
         ${old.record?.curveCommitTx ? `<dl class="facts compact"><dt>Admin offer</dt><dd>The multisig had proposed the ${old.tag} Agent: ${txLink(old.record.curveCommitTx)}. It proposed the v2 Agent instead${cv.commitTx ? ` (${txLink(cv.commitTx)})` : ""} before any vote landed.</dd></dl>` : ""}
         <p class="src">The fix is the element check in <code>Agent.decode</code>, <code>contracts/agent/src/lib.rs</code>.</p>`,
      )
    : "";

  const sp = D.sepolia;
  const UNDELIVERED: Record<string, string> = { v1AcceptOwnership: "v1 ownership vote", v1Probe200kGas: "v1 test message, 200k gas", v2AcceptOwnership: "v2 ownership vote" };
  // Which version's Relayer this Broadcaster pointed at, from its recorded peer.
  const spOwner = VERSIONS.find((v) => "0x" + Array.from(StrKey.decodeContract(v.relayer), (x) => x.toString(16).padStart(2, "0")).join("") === String(sp?.peer ?? "").toLowerCase());
  const removed = typeof sp?.relayerPeerRemovedTx === "string" ? sp.relayerPeerRemovedTx : null;
  const attempt = sp
    ? version(
        `Ethereum Sepolia <span class="pill pill-bad">${icon("x", 14)}Not delivered</span>`,
        false,
        `<p>The vote first ran on Ethereum Sepolia. On 22 Dec 2026 none of its three messages to Stellar was delivered for hours, while messages from Arbitrum Sepolia to Stellar were delivered the same day, so the vote moved to Arbitrum Sepolia.</p>
         <p>LayerZero Scan indexed all three later that day, at 15:19 UTC, hours late and after we had removed the Ethereum Sepolia peer from the Relayer. The two v1 messages show that the DVN verified them and that the simulation on the destination reverted (SIMULATION_REVERTED). The v2 message is blocked as “Not Initializable”. None of them reached a Writ Relayer, so nothing on Stellar changed.</p>
         <dl class="facts compact">
           ${sp.broadcaster ? `<dt>${spOwner ? `${esc(spOwner.tag)} Broadcaster` : "Broadcaster"}</dt><dd>${hash(sp.broadcaster, link.ethAddr(sp.broadcaster), "Ethereum Sepolia Broadcaster", "Etherscan")}</dd>` : ""}
           ${Object.entries(sp.undelivered ?? {}).map(([k, h]) => `<dt>${esc(UNDELIVERED[k] ?? k)}</dt><dd>${txLink(h, true)} ${ext(link.lzTx(h), "LayerZero Scan")}</dd>`).join("")}
           ${removed ? `<dt>Peer removed</dt><dd>${txLink(removed)} <span class="muted">the Relayer’s Ethereum Sepolia peer</span></dd>` : ""}
         </dl>`,
      )
    : "";

  return `<section class="page" aria-labelledby="h1">
    ${head("Deployment", "Every contract Writ uses, the wasm each one runs, and the versions it replaced. Ids come from <code>deployments/testnet.json</code>; wasm hashes are compared with the live contract instances.")}
    <article class="card"><div class="card-head"><h2 class="h5">Writ ${CUR.tag} on Stellar testnet</h2></div>${contractsTable(stellar)}</article>
    <article class="card"><div class="card-head"><h2 class="h5">Writ ${CUR.tag} on Arbitrum Sepolia</h2><span class="src">LayerZero id ${esc(e.eid ?? 40231)}</span></div>${contractsTable(evm)}</article>
    <article class="card"><div class="card-head"><h2 class="h5">Curve on Stellar testnet</h2></div>${contractsTable(curve)}
      <p class="src">Instantiated from the wasm hashes of Curve’s mainnet contracts, already installed on testnet. The bytes are not copied into this repository.</p></article>
    <article class="card"><div class="card-head"><h2 class="h5">Version history</h2></div><ol class="versions">${cur}${prev}${attempt}${v1}</ol></article>
    <article class="card"><div class="card-head"><h2 class="h5">Setup transactions</h2></div>
      <dl class="proofs">${txs.map(([k, v, eth]) => `<dt>${esc(k)}</dt><dd>${txLink(v, eth)}</dd>`).join("")}</dl>
    </article>
  </section>`;
}

// ---------- health ----------

const RES: Record<Check["result"], string> = {
  pass: `${icon("check", 16)}Pass`,
  fail: `${icon("x", 16)}Fail`,
  pending: `${icon("clock", 16)}Reading`,
  error: `${icon("info", 16)}No answer`,
};

function queue(): string {
  const c = S.core;
  if (!c) return S.coreError ? `<p class="muted">The Relayer is not readable right now.</p>` : skeleton(4);
  return LANES.map((l, i) => {
    const [next, exec] = c.nonces[i];
    const rows = Array.from({ length: next }, (_, n) => {
      const it = S.items.get(`${l.toLowerCase()}-${n}`);
      if (!it) return `<li><span class="num">#${n}</span> <span class="muted">reading</span></li>`;
      const funcs = it.calls.map((x) => x.func).join(", ") || "none";
      return `<li><a href="#/app/m/${l.toLowerCase()}-${n}"><span class="num">#${n}</span> ${esc(it.status)}${it.reason ? ` (reason ${it.reason} ${esc(REASONS[it.reason]?.name ?? "")})` : ""}: <code>${esc(funcs)}</code></a></li>`;
    }).join("");
    return `<div class="q-lane"><p class="q-h"><strong>${esc(laneLabel(l))}</strong> <span class="muted">delay ${esc(delay(c.delays[i]))}, ${next} received, next to run #${exec}</span></p>${next ? `<ul class="q-items">${rows}</ul>` : ""}</div>`;
  }).join("");
}

export function healthPage(): string {
  loadHealth();
  const list = checks();
  const t = tally(list);
  const c = S.core;
  return `<section class="page" aria-labelledby="h1">
    ${head("Health", "Read here from live state on Stellar testnet, Arbitrum Sepolia and the LayerZero registry. <code>npm run status</code> runs these and more: 24 checks.")}
    ${errorLine()}
    <div class="grid-2">
      <article class="card"><p class="big-figure"><span class="num">${t.pass}</span><span> of ${t.total} checks pass</span></p>
        <p>${t.done ? (t.fail ? `${t.fail} ${t.fail === 1 ? "check fails" : "checks fail"}. Each one says what it read and, where a setup step is still to run, which one.` : "Every check passes.") : "Some reads are still on their way."}</p></article>
      <article class="card"><h2 class="h5">Run all 24 checks</h2><p>From the <code>writ</code> folder. It needs no keys.</p>${command("npm run status")}</article>
    </div>
    <article class="card"><div class="card-head"><h2 class="h5">Checks</h2>${c ? `<span class="src">Testnet ledger ${ledgerNow("testnet")}</span>` : ""}</div>
      <ul class="checks">${list
        .map(
          (x) => `<li class="check is-${x.result === "error" ? "none" : x.result === "pending" ? "pending" : x.result}">
            <p class="check-req">${esc(x.name)}</p>
            <p class="check-res">${RES[x.result]}</p>
            <p class="check-detail">${esc(x.detail)}${x.why ? `<span class="check-why">${esc(x.why)}</span>` : ""}</p>
          </li>`,
        )
        .join("")}</ul>
    </article>
    <div class="grid-2">
      <article class="card"><div class="card-head"><h2 class="h5">Queue</h2></div>${queue()}</article>
      <article class="card"><div class="card-head"><h2 class="h5">Curve pool</h2></div>
        ${c ? `<dl class="facts compact"><dt>Fee</dt><dd class="num">${c.pool.fee !== null ? esc(pct(c.pool.fee)) : "not readable"}</dd><dt>Amplification A</dt><dd class="num">${c.pool.aPrecise !== null ? esc(amp(c.pool.aPrecise)) : "not readable"}</dd></dl>` : skeleton(2)}
        ${freshness()}
      </article>
    </div>
  </section>`;
}

export function securityPage(): string {
  const c = CHALLENGE;
  const intro = head("Security", "A fresh account with no keys tries to take control of the live deployment. Every attempt is simulated against current state, so nothing is signed and nothing is spent.");
  const run = `<article class="card"><h2 class="h5">Run it yourself</h2><p>From the <code>writ</code> folder. It needs no keys and no funds, and writes <code>evidence/challenge.json</code>. Rebuild this site to show the new run.</p>${command("npm run challenge")}</article>`;
  if (!c)
    return `<section class="page" aria-labelledby="h1">${intro}
      <div class="grid-2"><article class="card"><h2 class="h5">No challenge run in this build yet</h2><p><code>evidence/challenge.json</code> does not exist yet. The script tries each attack from a random account and records the refusal it gets.</p></article>${run}</div>
    </section>`;
  const n = challengeCount(c);
  const gap = n.total - n.refused;
  return `<section class="page" aria-labelledby="h1">
    ${intro}
    <article class="card"><h2 class="h5">Attack it now</h2>${liveAttack()}</article>
    <div class="grid-2">
      <article class="card"><p class="big-figure"><span class="num">${n.refused}</span><span> of ${n.total} attempts refused</span></p>
        <p>At ${esc(challengeWhen(c))}. ${n.stellar} on Stellar testnet, ${n.evm} on Arbitrum Sepolia.${gap ? ` ${gap} did not get a refusal; ${gap === 1 ? "it is" : "they are"} marked in red below.` : ""}</p></article>
      ${run}
    </div>
    <article class="card"><div class="card-head"><h2 class="h5">The recorded run: every attempt, and the refusal it got</h2><span class="src">From <code>evidence/challenge.json</code></span></div>
      ${attackTable(c)}
    </article>
    <div class="grid-2">
      <article class="card"><h2 class="h5">How each attempt runs</h2>
        <p>Each Stellar attempt is simulated twice against current testnet state: once to record which signatures the call needs, then again with signatures enforced and only the attacker’s own. The refusal shown is the network’s.</p>
        <p>Each Arbitrum Sepolia attempt is an <code>eth_call</code> from a random address, so it shows the revert a real transaction would get.</p></article>
      <article class="card"><h2 class="h5">The accounts it used</h2>
        <dl class="facts compact">
          <dt>Stellar</dt><dd>${c.attacker ? `<code>${esc(c.attacker)}</code>` : "not recorded"}</dd>
          <dt>Arbitrum Sepolia</dt><dd>${c.evmFrom ? `<code>${esc(c.evmFrom)}</code>` : "not recorded"}</dd>
        </dl>
        <p>Both are random keys made for this run. The script never funds them. Who does hold each power: <a href="#/app/keys">Keys and powers</a>.</p></article>
    </div>
  </section>`;
}
