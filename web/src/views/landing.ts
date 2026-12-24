// The landing page (#/), for judges: what Writ is, the problem, proof, how a decision travels, security, how to run it.
import { CHALLENGE, CUR, D, FEES, LANES, MAINNET, PREV, RUNS, HAS_EVIDENCE_FILE, VERSIONS, explorer, laneLabel, link, nameOf, versionOf, type LaneName, type Run } from "../data";
import { ago, delay, esc, short, tokens, utc } from "../format";
import { crossing, headline } from "../crossing";
import { S, messageOf, messages, runRelayer, settled } from "../store";
import { ATTACKS, liveAttack } from "../attack";
import { ballotCard } from "../ballot";
import { challengeCount, challengeWhen, counts, decision, errorLine, ledgerNow, msgHref } from "../parts";
import { button, command, hash, icon, pill, skeleton, type IconName } from "../ui";

// ---------- hero ----------

function handoverLine(): string {
  const c = S.core;
  if (!c) return "";
  const a = c.factory.admin, f = c.factory.futureAdmin;
  if (a === CUR.agent) return `On Stellar testnet the Writ ${CUR.tag} Agent is the admin of Curve’s factory and pool.`;
  if (PREV && a === PREV.agent)
    return f?.admin === CUR.agent
      ? `On Stellar testnet the Writ ${PREV.tag} Agent is still the admin of Curve’s factory; a ${PREV.tag} vote has proposed the ${CUR.tag} Agent, and one ${CUR.tag} ownership vote completes the move.`
      : `On Stellar testnet the Writ ${PREV.tag} Agent is the admin of Curve’s factory; two ownership votes move it to ${CUR.tag}.`;
  if (f?.admin === CUR.agent) return "On Stellar testnet, Curve’s multisig has proposed the Writ Agent as factory admin; one ownership vote completes the handover.";
  return "On Stellar testnet the Writ Agent waits for Curve’s multisig to hand over the factory.";
}

function hero(first: boolean): string {
  return `<section class="hero${first ? " enter" : ""}" aria-labelledby="h1">
    <div class="hero-grid cells" data-cells="light" aria-hidden="true"></div>
    <div class="wrap hero-in">
      <div class="hero-text">
        <h1 id="h1">The DAO vote is the admin key on Stellar</h1>
        <p class="hero-lead">A DAO votes on Arbitrum. Writ carries the result to Stellar, holds it for a fixed delay, then runs it as the contract’s admin. Cast a vote here and watch it change a pool that runs Curve’s own code. No wallet needed.</p>
        <div class="actions"><a class="btn btn-primary only-small" href="#/vote"><span>Cast a vote</span></a>${button("#/app", "Open dashboard")}${button("#/attack", "Try to break in", "secondary")}</div>
        <p class="hero-note">${esc(handoverLine())} Testnet only. Not affiliated with Curve or Safe.</p>
      </div>
      <div class="hero-visual">${ballotCard()}</div>
    </div>
  </section>`;
}

// ---------- the problem ----------

function stat(value: string, label: string, src: string): string {
  return `<article class="stat"><p class="stat-v num">${value}</p><p class="stat-l">${esc(label)}</p><p class="stat-src">${src}</p></article>`;
}

function problem(): string {
  const m = S.mainnet, c = S.core;
  const voters = m?.account ? m.account.signers.filter((s) => s.weight > 0).length : 0;
  const k = m?.account?.thresholds.med;
  const s1 = m?.account
    ? stat(`${k} of ${voters}`, "Keys that sign as Curve’s admin", `Mainnet factory admin ${hash(MAINNET.admin, link.mainnetAccount(MAINNET.admin), "mainnet admin account", "stellar.expert")}, read from Horizon`)
    : stat(S.mainnetError ? "3 of 5" : "&nbsp;", "Keys that sign as Curve’s admin", S.mainnetError ? `The live read failed (${esc(S.mainnetError)}); stellar.expert showed 3 of 5 on 22 Dec 2026.` : skeleton(1));
  const funcs = [...new Set(D.writ.scopes.map((x) => x.func))];
  const s2 = stat(String(funcs.length), "Admin calls Writ puts behind a vote", `<span class="funcs">${funcs.map((f) => `<code>${esc(f)}</code>`).join(" ")}</span>`);
  const s3 = c
    ? stat(esc(delay(c.delays[0])), "Wait before an ownership change runs", `<code>relayer.delay(0)</code>, read at testnet ledger ${ledgerNow("testnet")}`)
    : stat("&nbsp;", "Wait before an ownership change runs", S.coreError ? "The Stellar testnet RPC did not answer." : skeleton(1));

  let testnet: string;
  if (!c) testnet = S.coreError ? `<p class="muted">Not readable right now. Retrying every 15 s.</p>` : skeleton(2);
  else {
    const a = c.factory.admin, f = c.factory.futureAdmin;
    const ver = VERSIONS.find((v) => v.agent === a);
    const who = ver ? `the Writ ${ver.tag} Agent, which acts only on a vote the ${ver.tag} Relayer carried.` : a === D.curve.admin ? "still a 3-of-5 multisig set up like mainnet’s." : `${nameOf(a) ?? "an address this page does not know"}.`;
    const pending = f ? ` Pending admin: ${nameOf(f.admin) ?? short(f.admin)}, until ${utc(f.deadline)}.` : "";
    testnet = `<p>${a ? hash(a, link.stellarAny(a), "testnet factory admin", "stellar.expert") : ""} ${esc(who)}${esc(pending)}</p>`;
  }
  const mainnet = m
    ? `<p>${hash(m.admin ?? MAINNET.admin, link.mainnetAccount(MAINNET.admin), "mainnet factory admin", "stellar.expert")} a classic account. Any ${k} of its ${voters} keys can change fees and amplification on every pool, move the fee receiver, register new pool code or hand the factory on.</p>`
    : S.mainnetError
      ? `<p>${hash(MAINNET.admin, link.mainnetAccount(MAINNET.admin), "mainnet factory admin", "stellar.expert")} a 3-of-5 classic multisig (stellar.expert, 22 Dec 2026). The live read failed just now.</p>`
      : skeleton(2);

  return `<section class="band" id="problem" aria-labelledby="problem-h">
    <div class="wrap">
      <div class="band-head">
        <h2 id="problem-h" class="h2">Today a multisig holds Curve’s admin on Stellar</h2>
        <p class="band-lead">Curve’s pool factory on Stellar mainnet is the admin of every pool it deploys. On Curve’s EVM chains the same powers sit behind a DAO vote. On Stellar there was no way to do that, so Writ builds the receiving side. Nothing in it is specific to Curve: a table set at deploy says which functions a vote may call.</p>
      </div>
      <div class="stats">${s1}${s2}${s3}</div>
      <div class="compare">
        <article class="compare-col">
          <h3>Stellar mainnet, today</h3>
          <p class="compare-k">factory.admin() of ${hash(MAINNET.factory, link.mainnetContract(MAINNET.factory), "mainnet factory", "stellar.expert")}</p>
          ${mainnet}
          <p class="src">${m ? `Read live at mainnet ledger ${ledgerNow("mainnet")}.` : ""}</p>
        </article>
        <article class="compare-col">
          <h3>Stellar testnet, with Writ</h3>
          <p class="compare-k">factory.admin() of ${hash(D.curve.factory, link.stellarContract(D.curve.factory), "testnet factory", "stellar.expert")}, the same factory code</p>
          ${testnet}
          <p class="src">${c ? `Read live at testnet ledger ${ledgerNow("testnet")}.` : ""}</p>
        </article>
      </div>
    </div>
  </section>`;
}

function builtOn(): string {
  const names = ["Arbitrum Sepolia", "OpenZeppelin Governor", "LayerZero V2", "Stellar testnet", "Soroban", "Curve’s factory and pool"];
  return `<section class="built" aria-label="What Writ runs on">
    <div class="wrap"><p class="built-h">Runs on</p><ul class="built-list">${names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>
  </section>`;
}

// ---------- proof ----------

function runRow(r: Run): string {
  const m = messageOf(r);
  const evm = r.evm?.executeTx;
  const st = r.stellar?.executeTx ?? r.stellar?.cancelTx;
  const when = r.startedAt ? Date.parse(r.startedAt) / 1000 : null;
  return `<tr${m ? ` data-href="${msgHref(m)}"` : ""}>
    <td data-label="Result">${m ? pill(m.state) : `<span class="muted">${esc(r.stellar?.status ?? "not on Stellar yet")}</span>`}</td>
    <td data-label="Run" class="action">${m ? `<a href="${msgHref(m)}">${esc(decision(m))}</a>` : esc(r.description)}</td>
    <td data-label="Lane"><span>${esc(laneLabel(r.lane))}${r.nonce !== undefined ? ` <span class="muted num">#${esc(r.nonce)}, ${esc(versionOf(runRelayer(r))?.tag ?? "")}</span>` : ""}</span></td>
    <td data-label="Started">${when ? `<time title="${utc(when)}" data-ago="${when * 1000}">${esc(ago(when))}</time>` : `<span class="muted">not recorded</span>`}</td>
    <td data-label="Arbitrum Sepolia">${evm ? hash(evm, link.evmTx(evm), "Arbitrum Sepolia transaction", "Arbiscan") : `<span class="muted">none</span>`}</td>
    <td data-label="Stellar">${st ? hash(st, link.stellarTx(st), "Stellar transaction", "stellar.expert") : `<span class="muted">none yet</span>`}</td>
  </tr>`;
}

function runs(): string {
  const list = [...RUNS].sort((a, b) => Date.parse(b.startedAt ?? "0") - Date.parse(a.startedAt ?? "0")).slice(0, 8);
  if (!list.length) {
    return `<div class="note-card">
      <p><strong>No run is recorded in this build yet.</strong> ${HAS_EVIDENCE_FILE ? "<code>evidence/runs.json</code> is empty." : "<code>evidence/runs.json</code> does not exist yet."} <code>scripts/vote.ts</code> writes one entry per run, with the Arbitrum Sepolia transactions and a read of the pool and factory before and after. The next build lists them here.</p>
      <p>Messages on the Relayer appear above without a rebuild, because they are read live.</p>
    </div>`;
  }
  return `<div class="table-card"><div class="table-wrap"><table class="ledger">
    <thead><tr><th scope="col">Result</th><th scope="col">Run</th><th scope="col">Lane</th><th scope="col">Started</th><th scope="col">Arbitrum Sepolia</th><th scope="col">Stellar</th></tr></thead>
    <tbody>${list.map(runRow).join("")}</tbody></table></div>
    <p class="src">From <code>evidence/runs.json</code>, written by <code>scripts/vote.ts</code>. ${RUNS.length} ${RUNS.length === 1 ? "run" : "runs"} in this build.</p></div>`;
}

function proof(first: boolean): string {
  const list = messages();
  const m = list[0] ?? null;
  let side: string;
  if (!settled()) side = `<div aria-busy="true">${skeleton(4)}</div>`;
  else if (!m) {
    side = `<h3>No message has crossed yet</h3>
      <p>The Relayer on Stellar testnet has queued nothing on this deployment, and LayerZero Scan shows nothing sent to it. The first vote fills these five steps, each with its time and the transaction that proves it.</p>
      ${command("npm run vote -- set-fee 1000000")}`;
  } else {
    const h = headline(m);
    side = `<p class="feature-k">${pill(m.state)}<span>${esc(laneLabel(m.lane))} lane, nonce ${m.nonce}</span></p>
      <h3><a href="${msgHref(m)}">${esc(decision(m))}</a></h3>
      <p>${esc(h.sentence)}</p>
      ${h.total ? `<p class="feature-total num">${h.total}</p>` : ""}
      ${button(msgHref(m), "Open the message", "secondary")}`;
  }
  return `<section class="band" id="proof" aria-labelledby="proof-h">
    <div class="wrap">
      <h2 id="proof-h" class="h2 center">What has run on testnet, step by step</h2>
      ${errorLine()}
      <div class="feature">
        <div class="feature-visual">${settled() ? crossing(m, { animate: first, head: false }) : skeleton(5)}</div>
        <div class="feature-text">
          ${side}
          <div class="feature-foot">${counts(list) || "<p>Read live from the Writ Relayer, joined with LayerZero Scan.</p>"}${S.core ? `<p class="feature-ledger">Testnet ledger ${ledgerNow("testnet")}</p>` : ""}</div>
        </div>
      </div>
      <div class="sub-head"><h3 class="h4">Recorded runs</h3><a class="link-arrow" href="#/app/messages">Every message${icon("arrowRight", 16)}</a></div>
      ${runs()}
      ${fees()}
    </div>
  </section>`;
}

/** evidence/fees.json, shown only when it exists: where the pool's admin fees went. */
function fees(): string {
  const f = FEES;
  if (!f) return "";
  const t = D.curve.tokens;
  const amounts = (xs?: string[]) => (xs ?? []).map((x, i) => `${tokens(x)} ${t[i]?.code ?? `coin ${i}`}`).join(", ");
  const when = f.ranAt ? Date.parse(f.ranAt) / 1000 : NaN;
  return `<div class="sub-head"><h3 class="h4">Where the pool’s admin fees went</h3></div>
    <div class="note-card">
      <p>${f.staged ? `<strong>Staged: ${esc(f.staged)}.</strong> ` : ""}${f.swaps?.length ?? 0} swaps left admin fees in the pool${f.adminBalances?.length ? ` (${esc(amounts(f.adminBalances))})` : ""}. Then a fresh account with no role called <code>withdraw_admin_fees</code>, which needs no signature and pays the factory’s fee receiver${f.receiver ? `, ${esc(nameOf(f.receiver) ?? short(f.receiver))}` : ""}.</p>
      <dl class="facts compact">
        ${f.withdrawTx ? `<dt>Withdraw</dt><dd>${hash(f.withdrawTx, link.stellarTx(f.withdrawTx), "withdraw transaction", "stellar.expert")}</dd>` : ""}
        ${f.receiver ? `<dt>Receiver</dt><dd>${hash(f.receiver, link.stellarAny(f.receiver), "fee receiver", "stellar.expert")}</dd>` : ""}
        ${f.receiverBefore && f.receiverAfter ? `<dt>Receiver balance</dt><dd class="num">${esc(amounts(f.receiverBefore))} before, ${esc(amounts(f.receiverAfter))} after</dd>` : ""}
      </dl>
      <p class="src">From <code>evidence/fees.json</code>${Number.isFinite(when) ? `, run at ${esc(utc(when))}` : ""}, written by <code>npm run fees</code>.</p>
    </div>`;
}

// ---------- how a decision travels ----------

interface HowStep {
  name: string;
  icon: IconName;
  where: string;
  text: string;
  checks: string[];
  ids: [string, string, string][]; // label, id, href
}

function howSteps(): HowStep[] {
  const e = D.evm ?? {}, c = S.core;
  const d = (l: number) => esc(delay(c ? c.delays[l] : Object.values(D.writ.delays)[l]));
  const ids = (pairs: [string, string | undefined, (x: string) => string][]) =>
    pairs.filter((p): p is [string, string, (x: string) => string] => !!p[1]).map(([l, id, f]) => [l, id, f(id)] as [string, string, string]);
  return [
    {
      name: "Vote",
      icon: "vote",
      where: "Arbitrum Sepolia",
      text: "A proposal passes on an OpenZeppelin Governor and calls the Broadcaster. The ownership and parameter lanes each have their own Governor; the emergency lane is one key with no vote.",
      checks: ["The Broadcaster takes the lane from the caller’s address, never from the message.", "It stamps the lane, the next nonce for that lane and a deadline, and records the body hash."],
      ids: ids([
        ["Ownership Governor", e.ownershipGovernor, link.evmAddr],
        ["Parameter Governor", e.parameterGovernor, link.evmAddr],
        ["Broadcaster", e.broadcaster, link.evmAddr],
      ]),
    },
    {
      name: "Verify",
      icon: "send",
      where: "LayerZero V2",
      text: "LayerZero carries the message to the Relayer on Stellar testnet. A DVN verifies it, then an executor delivers it. On testnet LayerZero’s default applies: one required DVN, run by LayerZero Labs.",
      checks: ["The Relayer accepts only its registered peer on Arbitrum Sepolia.", "The endpoint clears each message once, so a delivery cannot be replayed."],
      ids: ids([["LayerZero endpoint on Stellar", D.writ.endpoint, link.stellarContract]]),
    },
    {
      name: "Queue",
      icon: "hourglass",
      where: "Writ Relayer, Stellar testnet",
      text: `The Relayer checks the nonce is next on its lane, decodes the body into 1 to 8 Soroban calls and checks every call against the lane’s scope table. Then it waits: ${d(0)} for ownership, ${d(1)} for parameters, ${d(2) === "none" ? "none" : d(2)} for emergency.`,
      checks: ["A call outside the scope table is recorded as rejected, reason 108, and never runs.", "A body that does not decode is recorded as rejected, reason 109, and the lane moves on."],
      ids: ids([["Relayer", D.writ.relayer, link.stellarContract]]),
    },
    {
      name: "Execute",
      icon: "play",
      where: "Writ Agent, Stellar testnet",
      text: "After the delay anyone can call execute(lane, nonce). The Relayer hands the stored calls to the Agent, which holds Curve’s admin role and obeys only the Relayer. Until then the guardian key can cancel it. Its only other power is to skip a LayerZero nonce that is holding back a later, verified one.",
      checks: ["Lanes run in nonce order, before the deadline.", "If any call fails the transaction reverts and the item stays queued."],
      ids: ids([
        ["Agent", D.writ.agent, link.stellarContract],
        ["Guardian", D.writ.guardian, link.stellarAccount],
      ]),
    },
    {
      name: "Change",
      icon: "check",
      where: "Curve on Stellar testnet",
      text: "The pool or the factory reads back the new value. The vote script reads both before and after each execution and writes the pair into the evidence file, and the message page shows them side by side.",
      checks: ["The body hash on Stellar matches the one recorded on Arbitrum Sepolia.", "Before and after reads come from the same contracts, at stated ledgers."],
      ids: ids([
        ["Curve pool", D.curve.pool, link.stellarContract],
        ["Curve factory", D.curve.factory, link.stellarContract],
      ]),
    },
  ];
}

let howActive = 0;

function howPanel(s: HowStep): string {
  return `<p class="how-where">${esc(s.where)}</p>
    <p class="how-text">${s.text}</p>
    <ul class="how-checks">${s.checks.map((x) => `<li>${icon("check", 16)}<span>${esc(x)}</span></li>`).join("")}</ul>
    <dl class="how-ids">${s.ids.map(([l, id, h]) => `<div><dt>${esc(l)}</dt><dd>${hash(id, h, l, explorer(h))}</dd></div>`).join("")}</dl>`;
}

function how(): string {
  const st = howSteps();
  const tabs = st
    .map(
      (s, i) =>
        `<li role="presentation"><button type="button" role="tab" id="how-tab-${i}" class="how-tab" aria-selected="${i === howActive}" aria-controls="how-panel" tabindex="${i === howActive ? 0 : -1}" data-how="${i}">${esc(s.name)}</button></li>`,
    )
    .join("");
  const plates = st
    .map((s, i) => `<div class="plate${i === howActive ? " on" : i < howActive ? " above" : ""}" style="--i:${i}" data-plate="${i}"><span class="plate-face">${icon(s.icon, 44)}</span></div>`)
    .join("");
  return `<section class="band" id="how" aria-labelledby="how-h">
    <div class="wrap">
      <h2 id="how-h" class="h2 center">How a decision travels</h2>
      <p class="band-lead center">Five steps from a vote on Arbitrum Sepolia to a changed value on Stellar testnet. Choose a step to see who acts and what is checked.</p>
      <div class="how">
        <ol class="how-tabs" role="tablist" aria-label="Steps">${tabs}</ol>
        <div class="how-stack" aria-hidden="true">${plates}</div>
        <div class="how-panel" id="how-panel" role="tabpanel" aria-labelledby="how-tab-${howActive}" tabindex="0">${howPanel(st[howActive])}</div>
      </div>
    </div>
  </section>`;
}

/** Wires the step tabs without re-rendering the page. */
export function installHow(root: HTMLElement) {
  const set = (i: number, focus: boolean) => {
    const st = howSteps();
    howActive = (i + st.length) % st.length;
    root.querySelectorAll<HTMLButtonElement>(".how-tab").forEach((b, j) => {
      b.setAttribute("aria-selected", String(j === howActive));
      b.tabIndex = j === howActive ? 0 : -1;
      if (j === howActive && focus) b.focus();
    });
    root.querySelectorAll<HTMLElement>(".plate").forEach((p, j) => {
      p.classList.toggle("on", j === howActive);
      p.classList.toggle("above", j < howActive);
    });
    const panel = root.querySelector<HTMLElement>("#how-panel");
    if (panel) {
      panel.innerHTML = howPanel(st[howActive]);
      panel.setAttribute("aria-labelledby", `how-tab-${howActive}`);
      panel.classList.remove("swap");
      void panel.offsetWidth;
      panel.classList.add("swap");
    }
  };
  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-how]");
    if (b) set(Number(b.dataset.how), false);
  });
  root.addEventListener("pointerover", (e) => {
    if ((e as PointerEvent).pointerType !== "mouse") return;
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-how]");
    if (b && Number(b.dataset.how) !== howActive) set(Number(b.dataset.how), false);
  });
  root.addEventListener("keydown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-how]");
    if (!b) return;
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowRight") set(howActive + 1, true);
    else if (k === "ArrowUp" || k === "ArrowLeft") set(howActive - 1, true);
    else if (k === "Home") set(0, true);
    else if (k === "End") set(4, true);
    else return;
    e.preventDefault();
  });
}

// ---------- security ----------

function security(): string {
  const c = S.core;
  const scopes = D.writ.scopes.length;
  const owner = c ? (c.owner ? "still returns the deployer key; the lock step removes it" : "returns none: ownership was renounced") : "is being read";
  const enforced: [string, string][] = [
    ["Each lane calls only its scope table", `${scopes} entries fixed at deploy. Anything else is recorded as rejected and never runs.`],
    ["Lanes run in nonce order", "Nothing is skipped or replayed, and a body that does not decode cannot block a lane."],
    ["Every lane waits its delay", c ? `Ownership ${delay(c.delays[0])}, parameters ${delay(c.delays[1])}, emergency ${delay(c.delays[2])}, read live from the Relayer.` : "Read live from the Relayer."],
    ["The guardian can only stop things", "One key. It can cancel a queued item before its eta, and skip a LayerZero nonce that is holding back a later, verified one. It cannot start, change or speed up anything."],
    ["The Agent obeys only the Relayer", "It runs calls only when the Relayer is its direct caller."],
    ["Writ’s settings cannot be edited", `Delays, scopes and guardian are set in the constructor. relayer.owner() ${owner}.`],
  ];
  const limits: [string, string][] = [
    ["Testnet only", "No mainnet contract is touched. Mainnet is only read, to show who holds Curve’s admin today."],
    ["The main DAO is staged", "One key holds the whole vote supply on Arbitrum Sepolia and is also the emergency key. The guardian is the same operator."],
    ["One DVN on testnet", "LayerZero Labs alone verifies the Arbitrum Sepolia to Stellar path. Production should require at least two independent DVNs."],
    ["Fixed at deploy", "Changing the guardian, delays or scopes means a new Relayer and Agent, and two ownership votes to move Curve’s admin across."],
    ["Three versions were replaced", `Our own review, not an external audit, is in docs/REVIEW.md. Its first pass found a body that could block a lane for good, fixed in v2 before v1 ever held admin. Its second pass led to v3, its third to v4.`],
    ["Not affiliated", "Writ is not made by or affiliated with Curve or Safe."],
  ];
  const li = (rows: [string, string][], ic: IconName) => rows.map(([t, d]) => `<li>${icon(ic, 18)}<div><p class="sec-t">${esc(t)}</p><p class="sec-d">${esc(d)}</p></div></li>`).join("");
  return `<section class="dark" id="security" aria-labelledby="security-h">
    <div class="dark-grid cells" data-cells="dark" aria-hidden="true"></div>
    <div class="wrap dark-in">
      <div class="dark-head">
        ${icon("shieldCheck", 40)}
        <h2 id="security-h" class="h2">Checked on chain, and plain about the rest</h2>
        <p>What the contracts enforce for every message, what an account with no keys gets when it tries, and what this testnet demo does not prove.</p>
      </div>
      ${challenge()}
      <div class="dark-cols">
        <div class="dark-card"><h3>Enforced by the contracts</h3><ul class="sec-list">${li(enforced, "check")}</ul>
          <a class="link-arrow on-dark" href="#/app/keys">Every power and who holds it${icon("arrowRight", 16)}</a></div>
        <div class="dark-card"><h3>Limits, stated plainly</h3><ul class="sec-list is-limit">${li(limits, "info")}</ul>
          <a class="link-arrow on-dark" href="#/app/deployment">The version history${icon("arrowRight", 16)}</a></div>
      </div>
    </div>
  </section>`;
}

function challenge(): string {
  const c = CHALLENGE;
  if (!c)
    return `<div class="dark-card challenge"><h3>Attack it with no keys</h3>
      <p class="sec-d">A script tries to take the Curve factory, order the Agent, forge a LayerZero message, re-point both ends and run a vote that never passed, all from a fresh account. Its results are not in this build yet.</p>
      <div class="challenge-foot">${command("npm run challenge")}<span>Needs no keys and no funds.</span></div></div>`;
  const n = challengeCount(c);
  const gap = n.total - n.refused;
  return `<div class="dark-card challenge" id="attack">
    <div class="challenge-head">
      <p class="challenge-figure"><span class="num">${n.refused}</span><span>of ${n.total}</span></p>
      <div class="challenge-text">
        <h3>${gap ? `Attempts refused. ${gap} went through` : "Attempts refused. Now try it yourself"}</h3>
        <p>A script tried ${n.total} ways to take control of the live contracts at ${esc(challengeWhen(c))}, from an account with no keys. The button below runs ${ATTACKS.length - 1} of them again, now, from a random account made in this tab, plus one harmless call that has to be accepted. Each answer is the network’s own.</p>
      </div>
    </div>
    ${liveAttack()}
    <div class="challenge-foot">${command("npm run challenge")}<span>All ${n.total}, with no keys and no funds.</span><a class="link-arrow on-dark" href="#/app/security">The recorded run${icon("arrowRight", 16)}</a></div>
  </div>`;
}

/** What each pass of our own review found, and the version that fixed it. Details: docs/REVIEW.md. */
const PASSES: [string, string, string][] = [
  ["v2", "A message could block its lane", "A body with the wrong element type reverted on arrival, so every later message on that lane was stuck. Found before v1 held admin."],
  ["v3", "Limits that were missing", "A deadline had no upper bound, a delay could outlast every message, a passed proposal never expired, and a nonce that was never verified could not be skipped."],
  ["v4", "The fix for that had a worse hole", "v3’s guardian could skip nonces nobody had sent yet, which would have stopped every lane for good. It never happened. Now a skip needs a later, verified message, and anyone can resend what was skipped."],
];

function reviewed(): string {
  const cards = PASSES.map(([tag, t, d]) => {
    const v = VERSIONS.find((x) => x.tag === tag);
    return `<article class="stat"><p class="stat-v">${tag}</p><div class="pass"><h3 class="h5">${esc(t)}</h3><p>${esc(d)}</p></div>${v ? `<p class="stat-src">Relayer ${hash(v.relayer, link.stellarContract(v.relayer), `${tag} Relayer`, "stellar.expert")}</p>` : ""}</article>`;
  }).join("");
  return `<section class="band" id="reviewed" aria-labelledby="reviewed-h">
    <div class="wrap">
      <h2 id="reviewed-h" class="h2 center">Reviewed by us three times, and redeployed</h2>
      <p class="band-lead center">Each pass found something, and each fix is a new deployment. Curve’s testnet admin moved from v2 to v3 to v4 by votes, not by the multisig. This is our own review, not an external audit; every finding is in <code>docs/REVIEW.md</code>.</p>
      <div class="stats">${cards}</div>
    </div>
  </section>`;
}

// ---------- run it ----------

function runIt(): string {
  const c = S.core;
  const lanes = LANES.map(
    (l: LaneName, i) =>
      `<tr><td>${esc(laneLabel(l))}</td><td class="num">${c ? esc(delay(c.delays[i])) : "…"}</td><td class="num">${c ? c.nonces[i][0] : "…"}</td><td class="num">${c ? `#${c.nonces[i][1]}` : "…"}</td></tr>`,
  ).join("");
  const cmds: [string, string][] = [
    ["npm run status", "Read-only health check of the deployment. No keys."],
    ["npm run challenge", `Tries ${CHALLENGE ? CHALLENGE.results.length : "each known"} attacks on the live deployment from a fresh account. Needs no keys and no funds.`],
    ["npm run web", "This site on localhost, reading testnet live."],
    ["npm run handover", "The testnet multisig signs with 3 of its 5 keys and proposes the Writ Agent as factory admin."],
    ["npm run vote -- accept-ownership", `An ownership vote. After ${delay(D.writ.delays.OWNERSHIP)} the Agent accepts the factory admin.`],
    ["npm run vote -- move-admin <agent> --previous", "An ownership vote through the previous Relayer: commit_transfer_ownership to the new Agent."],
    ["npm run vote -- take-over", "An ownership vote through the live Relayer: accept_transfer_ownership, then set_fee_receiver to the Agent."],
    ["npm run vote -- set-fee 1000000", "A parameter vote: pool fee to 0.01% (the fee is scaled by 1e10)."],
    ["npm run vote -- ramp-a 1500", "A parameter vote: ramp A to 1500 over two days."],
    ["npm run vote -- stop-ramp", "The emergency key, no vote, no delay: stop the A ramp."],
    ["npm run vote -- refuse-scope", "A parameter vote asks for a factory call. Recorded as rejected, reason 108."],
    ["npm run vote -- refuse-body", "A body that is not valid XDR. Recorded as rejected, reason 109."],
    ["npm run vote -- veto 40000000", "A fee change the guardian cancels before its eta."],
  ];
  const rows = (list: [string, string][]) => list.map(([c2, d2]) => `<div><dt>${command(c2)}</dt><dd>${esc(d2)}</dd></div>`).join("");
  return `<section class="band" id="run" aria-labelledby="run-h">
    <div class="wrap">
      <h2 id="run-h" class="h2 center">Check it in the browser.<br />Run it from the command line</h2>
      <div class="products">
        <article class="product">
          <h3 class="product-name">${icon("grid", 26)}Writ dashboard</h3>
          <p class="product-text">Reads the Relayer, the Agent and Curve on Stellar testnet every 15 seconds. No wallet and no keys.</p>
          <div class="product-shot" aria-hidden="true">
            <table class="mock"><thead><tr><th>Lane</th><th>Delay</th><th>Received</th><th>Next</th></tr></thead><tbody>${lanes}</tbody></table>
          </div>
          ${button("#/app", "Open dashboard", "secondary")}
        </article>
        <article class="product">
          <h3 class="product-name">${icon("terminal", 26)}Command line</h3>
          <p class="product-text">From the <code>writ</code> folder. The status check and the challenge need no keys and no funds; a vote needs testnet keys in <code>.env</code> and Arbitrum Sepolia ETH.</p>
          <div class="product-shot term" aria-hidden="true"><pre>$ npm run status\n$ npm run challenge\n$ npm run vote -- set-fee 1000000</pre></div>
          ${button("#/commands", "See every command", "secondary")}
        </article>
      </div>
      <div class="cmd-list" id="commands">
        <h3 class="h4">No keys needed</h3>
        <dl>${rows(cmds.slice(0, 3))}</dl>
        <details class="more-cmds"><summary>The ${cmds.length - 3} commands that change something, which need testnet keys</summary><dl>${rows(cmds.slice(3))}</dl></details>
        <p class="src">Each vote waits for every step and appends what happened to <code>evidence/runs.json</code>. Rebuild this site to include it.</p>
      </div>
    </div>
  </section>`;
}

// ---------- questions ----------

function faq(): string {
  const qa: [string, string][] = [
    ["Does Writ touch mainnet?", "No. Everything Writ controls is on Stellar testnet and Arbitrum Sepolia. On mainnet it only reads Curve’s factory, to show who holds its admin today."],
    ["Who can vote in the open vote?", "Anyone. This tab makes a one-time key and signs your ballot, a relay pays the Arbitrum Sepolia gas, and an account funded by Stellar’s friendbot runs the result. It is a second Writ with its own Curve pool, and its contracts have no owner. One key has one vote, but keys are free, so one person can cast many: it shows the path, not a fair election."],
    ["Who votes on the main deployment?", "One key holds the whole supply of the vote token on Arbitrum Sepolia and is also the emergency key. The DAO is staged so the mechanism can be shown end to end; it says nothing about how decentralised a real DAO would be."],
    [
      "What if LayerZero delivers a forged message?",
      `On the ownership and parameter lanes it would still wait for the lane’s delay, and the guardian could cancel it before its eta. The guardian cannot cancel an emergency item: that lane’s delay is 0 and cancel needs the eta still ahead, so the scope table limits the lane to stop_ramp_a, which can only stop a change. ${CUR.tag} also rejects a message whose deadline is more than 21 days away, so a forged message cannot hold a lane for longer than that. On testnet the guardian is one key${RUNS.some((r) => r.action === "veto") ? ", the veto in the record was sent by our own script," : ""} and nothing watches the queue. One DVN verifies the path on testnet, which is the weak point; production should require at least two independent DVNs.`,
    ],
    ["Who runs a queued decision?", "Anyone. After the eta, execute(lane, nonce) is open to every account, in nonce order and before the deadline. If a call fails, the transaction reverts and the item stays queued."],
    [
      "Can Writ’s own settings change?",
      `Not in place. Delays, scopes and the guardian are set when the Relayer is deployed. Changing them means a new Agent and Relayer, and two ownership votes to move Curve’s admin across: commit_transfer_ownership through the old Relayer, then accept_transfer_ownership through the new one.${PREV ? ` That is how the admin goes from ${PREV.tag} to ${CUR.tag}; the votes are on the deployment page.` : ""}`,
    ],
    [
      "Why Arbitrum Sepolia and not Ethereum Sepolia?",
      "The vote first ran on Ethereum Sepolia. On 22 Dec 2026 none of its three messages to Stellar was delivered for hours, while Arbitrum Sepolia to Stellar delivered the same day, so the vote moved there. LayerZero Scan listed the three messages later that day, after we had removed the Ethereum Sepolia peer: two show the DVN verified them and the destination simulation reverted, and one is blocked as “Not Initializable”. They are listed on the deployment page.",
    ],
    ["Is Writ made by Curve or Safe?", "No. Writ is an independent project. The Curve contracts on testnet are instantiated from Curve’s mainnet wasm already installed on testnet, and this site only borrows a visual style."],
  ];
  return `<section class="band" id="faq" aria-labelledby="faq-h">
    <div class="wrap faq">
      <h2 id="faq-h" class="h2">Questions</h2>
      <div class="faq-list">${qa
        .map(([q, a]) => `<details class="qa"><summary><span>${esc(q)}</span><span class="qa-icon" aria-hidden="true"></span></summary><p>${esc(a)}</p></details>`)
        .join("")}</div>
    </div>
  </section>`;
}

export function landing(first: boolean): string {
  return `${hero(first)}${problem()}${builtOn()}${proof(first)}${how()}${security()}${reviewed()}${runIt()}${faq()}`;
}

export const LANDING_SECTIONS = new Set(["vote", "problem", "proof", "how", "security", "attack", "reviewed", "run", "commands", "faq"]);
