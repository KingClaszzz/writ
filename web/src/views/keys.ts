// #/keys: who holds which power, read live. Mainnet first (the 3-of-5 today), then testnet with Writ.
import { D, EVM_EID, LANES, MAINNET, laneLabel, link, nameOf, type Scope } from "../data";
import { delay, esc, int, label, short, utc } from "../format";
import { account, arg, ethCall, native, pool, simulate, type ClassicAccount } from "../chain";
import { H, loadHealth } from "../health";
import { S, emit } from "../store";
import { ext, hash, icon, skeleton } from "../ui";
import { adminLine, adminSteps, ledgerNow } from "../parts";

const NEGATIVE: Scope[] = [
  { lane: 1, target: D.curve.factory, func: "commit_transfer_ownership" },
  { lane: 2, target: D.curve.pool, func: "set_new_fee" },
];

const K = {
  loading: false,
  multisig: null as ClassicAccount | null,
  multisigError: null as string | null,
  allowed: null as { scope: Scope; ok: boolean | null }[] | null,
  allowedLedger: 0,
  evm: null as { o: string; p: string; e: string } | null,
  evmError: null as string | null,
};

const addr = (word: string) => "0x" + word.slice(-40);

async function load() {
  if (K.loading) return;
  K.loading = true;
  try {
    K.multisig = await account("testnet", D.curve.admin);
    K.multisigError = null;
  } catch (e) {
    K.multisigError = String((e as Error).message ?? e);
  }
  const b = D.evm?.broadcaster;
  if (b) {
    try {
      // ownershipAdmin(), parameterAdmin(), emergencyAdmin(): immutable on the Broadcaster.
      const [o, p, e] = await Promise.all(["0x1f441f68", "0x857d49d5", "0x70905dce"].map((sel) => ethCall(b, sel)));
      K.evm = { o: addr(o), p: addr(p), e: addr(e) };
    } catch (err) {
      K.evmError = String((err as Error).message ?? err);
    }
  }
  const all = [...D.writ.scopes, ...NEGATIVE];
  let ledger = 0;
  K.allowed = await pool(
    all.map((s) => async () => {
      try {
        const r = await simulate("testnet", D.writ.relayer, "allowed", [arg.u32(s.lane), arg.addr(s.target), arg.sym(s.func)]);
        ledger = Math.max(ledger, r.ledger);
        return { scope: s, ok: Boolean(native(r.val)) };
      } catch {
        return { scope: s, ok: null };
      }
    }),
  );
  K.allowedLedger = ledger;
  emit();
}

function signers(a: ClassicAccount, net: "testnet" | "mainnet") {
  const href = net === "mainnet" ? link.mainnetAccount : link.stellarAccount;
  return `<ul class="signers">${a.signers
    .map((s) => `<li>${hash(s.key, href(s.key), "signer key", "stellar.expert")} <span class="num muted">weight ${s.weight}${s.key === a.id ? ", the account’s own key" : ""}</span></li>`)
    .join("")}</ul>`;
}

function mainnet(): string {
  const m = S.mainnet;
  let body: string;
  if (m && m.account) {
    const a = m.account;
    const voters = a.signers.filter((s) => s.weight > 0).length;
    body = `<dl class="facts">
      <dt>Contract</dt><dd>${hash(MAINNET.factory, link.mainnetContract(MAINNET.factory), "mainnet factory", "stellar.expert")} Curve’s pool factory, admin of every pool it deploys</dd>
      <dt>factory.admin()</dt><dd>${hash(m.admin ?? "", link.mainnetAccount(m.admin ?? MAINNET.admin), "mainnet factory admin", "stellar.expert")} <span class="muted">mainnet RPC, ledger ${ledgerNow("mainnet")}</span></dd>
      <dt>factory.future_admin()</dt><dd>${m.futureAdmin ? hash(m.futureAdmin, link.mainnetAccount(m.futureAdmin), "pending admin", "stellar.expert") : "none pending"}</dd>
      <dt>Kind of admin</dt><dd>A classic Stellar account. Thresholds low ${a.thresholds.low}, medium ${a.thresholds.med}, high ${a.thresholds.high}. <strong>Any ${a.thresholds.med} of these ${voters} keys</strong> sign as the factory admin. <span class="muted">Horizon, account last changed ${esc(a.lastModified.replace("T", " ").replace("Z", " UTC"))}</span></dd>
      <dt>Signers</dt><dd>${signers(a, "mainnet")}</dd>
      <dt>A recent admin call</dt><dd>On 10 Dec 2026 this account called <code>set_new_fee(500000, 200000000000)</code> on a mainnet Curve pool, signed by 3 keys: ${ext(link.mainnetTx("9855e03f5afd7914822f1dc327d178b769d9bb73b7a69f1bc3684a76bf3bcc0b"), "transaction 9855e0…cc0b")}</dd>
    </dl>`;
  } else if (S.mainnetError) {
    body = `<p class="error-line">The live mainnet read failed (${esc(S.mainnetError)}). On 22 Dec 2026 stellar.expert showed the factory admin as ${esc(short(MAINNET.admin))}, a classic account with thresholds 3/3/3 and five signers of weight 1. ${ext(link.mainnetAccount(MAINNET.admin), "See the account on stellar.expert")}</p>`;
  } else body = skeleton(5);
  return `<section class="block" aria-labelledby="mainnet-h"><h2 id="mainnet-h">Curve on Stellar mainnet, today</h2>${body}</section>`;
}

function testnet(): string {
  const c = S.core;
  if (!c) return `<section class="block" aria-labelledby="testnet-h"><h2 id="testnet-h">Curve on Stellar testnet, with Writ</h2>${S.coreError ? `<p class="error-line">Can’t reach the Stellar testnet RPC (${esc(S.coreError)}). Retrying every 15 s.</p>` : skeleton(5)}</section>`;
  const a = c.factory.admin, f = c.factory.futureAdmin, fr = c.factory.feeReceiver;
  const ms = D.curve.admin;
  return `<section class="block" aria-labelledby="testnet-h"><h2 id="testnet-h">Curve on Stellar testnet, with Writ</h2>
    <dl class="facts">
      <dt>Contract</dt><dd>${hash(D.curve.factory, link.stellarContract(D.curve.factory), "testnet factory", "stellar.expert")} Curve’s mainnet factory code, instantiated on testnet</dd>
      <dt>factory.admin()</dt><dd>${a ? hash(a, link.stellarAny(a), "testnet factory admin", "stellar.expert") : "not readable"} ${esc(a ? (nameOf(a) ?? "") : "")} <span class="muted">testnet ledger ${ledgerNow("testnet")}</span></dd>
      <dt>factory.future_admin()</dt><dd>${f ? `${hash(f.admin, link.stellarAny(f.admin), "pending admin", "stellar.expert")} ${esc(nameOf(f.admin) ?? "")}, until ${utc(f.deadline)}` : "none pending"}</dd>
      <dt>factory.fee_receiver()</dt><dd>${fr ? `${hash(fr, link.stellarAny(fr), "fee receiver", "stellar.expert")} ${esc(nameOf(fr) ?? "")}` : "not readable"}</dd>
      <dt>Handover</dt><dd>${esc(adminLine())}${adminSteps()}</dd>
      <dt>Before the handover</dt><dd>${hash(ms, link.stellarAccount(ms), "testnet multisig", "stellar.expert")} ${
        K.multisig
          ? `a classic account like mainnet’s: thresholds ${K.multisig.thresholds.low}/${K.multisig.thresholds.med}/${K.multisig.thresholds.high}, ${K.multisig.signers.filter((s) => s.weight > 0).length} signers of weight 1. <span class="muted">Horizon testnet</span>${signers(K.multisig, "testnet")}`
          : K.multisigError
            ? `<span class="muted">Horizon testnet did not answer (${esc(K.multisigError)}).</span>`
            : skeleton(2)
      }</dd>
    </dl>
  </section>`;
}

const SDF_URL = "https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices";
const SDF = {
  timelock: `<q>Timelocks on non-urgent privileged changes</q>`,
  emergency: `<q>Clearly scoped emergency powers</q>`,
  docs: `<q>Public documentation of every privileged role</q>`,
};

/** One cell of "who holds it": the holder, its name, and the call it was read from. */
const holder = (body: string, src: string) => `${body}<span class="attack-chain">${src}</span>`;

function evmHolder(addr: string | null | undefined, what: string, src: string): string {
  if (!addr) return `<span class="muted">not in the deployment file yet</span>`;
  return holder(`${hash(addr, link.evmAddr(addr), what, "Arbiscan")} ${esc((nameOf(addr) ?? "").replace(" (Arbitrum Sepolia)", ""))}`, src);
}

function powers(): string {
  const c = S.core, e = D.evm ?? {};
  if (!c) return "";
  const lane = (i: number) => D.writ.scopes.filter((s) => s.lane === i);
  const fns = (i: number) => [...new Set(lane(i).map((s) => s.func))].map((f) => `<code>${esc(f)}</code>`).join(", ");
  const live = K.evm, gov = e.ownershipGovernor?.toLowerCase();
  const lanesSrc = (fn: string) => (live ? `broadcaster.${fn}(), Arbitrum Sepolia` : K.evmError ? "deployment file; the live read failed" : "deployment file; reading live");
  const bOwner = H.bOwner;
  const rows: [string, string, string, string, string][] = [
    [
      "Ownership vote",
      `Sends orders on the ownership lane: ${lane(0).length} calls on the Curve factory and pool, including moving the factory admin.`,
      evmHolder(live?.o ?? e.ownershipGovernor, "Ownership Governor", lanesSrc("ownershipAdmin")) + `<span class="attack-chain">On testnet one key holds all the vote tokens.</span>`,
      `Waits ${delay(c.delays[0])} on Stellar, read live, and the guardian can cancel during that time. Only calls in its scope table run.`,
      SDF.timelock,
    ],
    [
      "Parameter vote",
      `Sends orders on the parameter lane: ${fns(1)} on the pool.`,
      evmHolder(live?.p ?? e.parameterGovernor, "Parameter Governor", lanesSrc("parameterAdmin")),
      `Waits ${delay(c.delays[1])} on Stellar, read live, and the guardian can cancel during that time. A factory call is recorded as rejected (reason 108).`,
      SDF.timelock,
    ],
    [
      "Emergency key",
      `Sends orders on the emergency lane, with no vote: ${fns(2)} only.`,
      evmHolder(live?.e ?? e.emergencyAdmin, "emergency key", lanesSrc("emergencyAdmin")),
      "No delay, by design. Its scope can stop an A ramp but cannot set a fee, start a ramp or touch the factory.",
      SDF.emergency,
    ],
    [
      "Guardian",
      "Cancels a queued item. It can also skip a LayerZero nonce with <code>skip(src_eid, nonce)</code>, but only while a later one is already verified.",
      holder(`${hash(c.guardian, link.stellarAccount(c.guardian), "guardian", "stellar.expert")} ${esc(nameOf(c.guardian) ?? "")}`, "relayer.guardian(), Stellar testnet"),
      "Cancel works only before the item’s eta, so an emergency item, with no delay, cannot be cancelled. A skipped message can no longer be verified, but anyone can send it again with <code>Broadcaster.resend</code>. It cannot start, change or speed up anything.",
      SDF.emergency,
    ],
    [
      "Writ Agent",
      c.factory.admin === c.agent ? "Acts as admin of the Curve factory and its pools." : "Acts as admin of the Curve factory once the admin moves to it (see the handover above).",
      holder(`${hash(c.agent, link.stellarContract(c.agent), "Agent", "stellar.expert")} ${esc(nameOf(c.agent) ?? "Writ Agent")}`, "relayer.agent(), Stellar testnet"),
      `Runs calls only when the Relayer is its direct caller, so every call has passed a lane’s delay and scope. agent.relayer() is ${c.agentRelayer === D.writ.relayer ? "this Relayer" : c.agentRelayer ? esc(short(c.agentRelayer)) : "not readable"}.`,
      SDF.timelock,
    ],
    [
      "Relayer owner",
      "Changes the Relayer’s LayerZero peer and endpoint settings.",
      c.owner ? holder(`${hash(c.owner, link.stellarAccount(c.owner), "Relayer owner", "stellar.expert")} the deployer key`, "relayer.owner(), Stellar testnet") : holder("Nobody", "relayer.owner() returns none"),
      c.owner ? "No limit while the deployer holds it. The lock step renounces it after the peer is set." : "Renounced after the peer was set, so nobody can change these settings.",
      SDF.docs,
    ],
    [
      "Broadcaster owner",
      "Changes the Broadcaster’s LayerZero peer and settings on Arbitrum Sepolia.",
      !e.broadcaster ? `<span class="muted">not in the deployment file yet</span>` : bOwner ? evmHolder(bOwner, "Broadcaster owner", "broadcaster.owner(), Arbitrum Sepolia") : H.sepoliaError ? `<span class="muted">the live read failed</span>` : `<span class="muted">reading live</span>`,
      bOwner && bOwner.toLowerCase() === gov ? "Held by the Ownership Governor, so a change needs an ownership vote." : `No limit while the deployer holds it${bOwner && bOwner.toLowerCase() === e.emergencyAdmin?.toLowerCase() ? " (on testnet the deployer is also the emergency key)" : ""}. The EVM handover step gives it to the Ownership Governor.`,
      bOwner && bOwner.toLowerCase() === gov ? SDF.timelock : SDF.docs,
    ],
    [
      "Delays, scopes and guardian",
      "Would change how long each lane waits, what it may call, and who can cancel.",
      holder("Nobody", "set in the Relayer’s constructor"),
      "The Relayer has no function that changes them. Changing them means a new Relayer and Agent, and two ownership votes to move Curve’s admin across: commit_transfer_ownership through the old Relayer, then accept_transfer_ownership through the new one.",
      SDF.timelock,
    ],
    [
      "Executor",
      "Runs a queued item after its eta.",
      holder("Anyone", "relayer.execute() has no caller check"),
      "Only the stored calls, in nonce order, before the item’s deadline.",
      "Not a privileged role",
    ],
  ];
  const peer = c.peer ? `0x${c.peer.slice(-40)}` : null;
  const bc = e.broadcaster?.toLowerCase();
  const peerLine = peer
    ? bc
      ? peer.toLowerCase() === bc
        ? `relayer.peer(${EVM_EID}) is the ${esc((nameOf(bc) ?? "Writ Broadcaster").replace(" (Arbitrum Sepolia)", ""))}, so the Relayer accepts messages from it alone.`
        : `relayer.peer(${EVM_EID}) is ${esc(short(peer))}, not the Broadcaster in the deployment file.`
      : `relayer.peer(${EVM_EID}) is ${esc(short(peer))}. The Broadcaster on Arbitrum Sepolia is not in the deployment file yet.`
    : "The Relayer has no peer set, so it accepts no message from Arbitrum Sepolia.";
  return `<section class="block" aria-labelledby="powers-h"><h2 id="powers-h">Every privileged role, against SDF’s security standard</h2>
    <p>The Stellar Development Foundation’s <a class="ext-inline" href="${SDF_URL}" target="_blank" rel="noopener">Stellar DeFi Security Standards and Best <span>Practices${icon("external", 14)}</span></a> asks for ${SDF.timelock}, ${SDF.emergency} and ${SDF.docs}. This table is Writ’s answer, read live where the chain allows.</p>
    <div class="table-wrap"><table class="powers sdf">
      <thead><tr><th scope="col">Role</th><th scope="col">What it can do</th><th scope="col">Who holds it</th><th scope="col">What limits it</th><th scope="col">SDF item it answers</th></tr></thead>
      <tbody>${rows.map(([r, can, who, lim, sdf]) => `<tr><th scope="row" data-label="Role">${esc(r)}</th><td data-label="What it can do">${can}</td><td data-label="Who holds it">${who}</td><td data-label="What limits it">${lim}</td><td data-label="SDF item"><span class="sdf-item">${sdf}</span></td></tr>`).join("")}</tbody>
    </table></div>
    <p class="muted">${peerLine} Stellar values read live at testnet ledger ${ledgerNow("testnet")}.</p>
  </section>`;
}

function scopes(): string {
  const rows = K.allowed;
  const cell = (ok: boolean | null) => (ok === null ? `<span class="muted">not readable</span>` : ok ? `<span class="yes">${icon("check", 14)}allowed</span>` : `<span class="no">${icon("x", 14)}not allowed</span>`);
  const body = !rows
    ? skeleton(6)
    : `<div class="table-wrap"><table class="scopes">
      <thead><tr><th scope="col">Lane</th><th scope="col">Target</th><th scope="col">Function</th><th scope="col">relayer.allowed()</th></tr></thead>
      <tbody>${rows
        .map(
          (r, i) =>
            `<tr${i === D.writ.scopes.length ? ' class="first-negative"' : ""}><td data-label="Lane">${laneLabel(LANES[r.scope.lane])}</td><td data-label="Target">${hash(r.scope.target, link.stellarContract(r.scope.target), "target", "stellar.expert")} ${esc(label(r.scope.target))}</td><td data-label="Function"><code>${esc(r.scope.func)}</code></td><td data-label="allowed()">${cell(r.ok)}</td></tr>`,
        )
        .join("")}</tbody>
    </table></div>
    <p class="muted">The first ${D.writ.scopes.length} rows are the scope table from the deployment file. The last ${NEGATIVE.length} are examples outside it. Every result was read live from the Relayer${K.allowedLedger ? ` at testnet ledger ${int(K.allowedLedger)}` : ""}.</p>`;
  return `<section class="block" aria-labelledby="scope-h"><h2 id="scope-h">What each lane may call</h2>
    <p>A message whose calls are not all in its lane’s table is recorded as rejected with reason 108 and never runs.</p>
    ${body}
  </section>`;
}

export function keysPage(): string {
  load();
  loadHealth();
  return `<section class="page" aria-labelledby="h1">
    <h1 id="h1" class="page-h">Who can change these contracts</h1>
    <p class="page-lead">Read live from Stellar mainnet, Stellar testnet and Horizon. Each value says where it was read.</p>
    ${mainnet()}
    ${testnet()}
    ${powers()}
    ${scopes()}
  </section>`;
}

/** Part of the render signature: changes when the keys page’s own reads arrive. */
export const keysSig = () => `${K.multisig ? 1 : 0}${K.multisigError ? 1 : 0}${K.allowed ? K.allowed.length : 0}${K.evm ? 1 : 0}${K.evmError ? 1 : 0}`;
