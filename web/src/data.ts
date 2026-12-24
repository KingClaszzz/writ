// Build-time data: the deployment file and the evidence file, both written by the scripts in ../scripts.
import deploymentsJson from "../../deployments/testnet.json";

export type LaneName = "OWNERSHIP" | "PARAMETER" | "EMERGENCY";
export const LANES: LaneName[] = ["OWNERSHIP", "PARAMETER", "EMERGENCY"];
export const laneId = (l: LaneName) => LANES.indexOf(l);
export const laneLabel = (l: LaneName) => l.charAt(0) + l.slice(1).toLowerCase();

export interface Scope {
  lane: number;
  target: string;
  func: string;
}

export interface Deployments {
  curve: {
    admin: string;
    signers: string[];
    multisigTx?: string;
    tokens: { code: string; issuer: string; contract: string }[];
    factory: string;
    factoryTx?: string;
    pool: string;
    poolTx?: string;
    commitTx?: string;
    commitDeadline?: number;
    [k: string]: unknown;
  };
  writ: {
    endpoint: string;
    agent: string;
    agentTx?: string;
    relayer: string;
    relayerTx?: string;
    guardian: string;
    delays: Record<LaneName, number>;
    scopes: Scope[];
    peerTx?: string;
    renounceTx?: string;
    agentWasm?: string;
    relayerWasm?: string;
    [k: string]: unknown;
  };
  /** The deployment this one replaced (written by `npm run retire`). */
  previous?: Past;
  /** Older deployments, oldest first. */
  history?: Past[];
  /** The voting chain: Arbitrum Sepolia. */
  evm?: {
    chain?: string;
    eid?: number;
    token?: string;
    ownershipGovernor?: string;
    parameterGovernor?: string;
    broadcaster?: string;
    emergencyAdmin?: string;
    endpoint?: string;
    [k: string]: unknown;
  };
  /** The open demo: a second Writ whose PARAMETER lane belongs to a public ballot (written by `npm run open`). */
  open?: {
    endpoint: string;
    factory: string;
    pool: string;
    agent: string;
    relayer: string;
    guardian: string;
    broadcaster: string;
    ballot: string;
    ballotBlock: number;
    /** The three fees on the ballot, 1e10 = 100%. */
    fees: string[];
    /** The live site, whose relay a local copy without a key falls back to. */
    site?: string;
    [k: string]: unknown;
  };
  /** The first EVM side, on Ethereum Sepolia, kept for the record: LayerZero testnet did not deliver its messages. */
  sepolia?: {
    eid?: number;
    broadcaster?: string;
    broadcasterTx?: string;
    note?: string;
    undelivered?: Record<string, string>;
    [k: string]: unknown;
  };
}

/** A replaced deployment. `chain` is the voting chain; a record without it is from Ethereum Sepolia (v1). */
export interface Past {
  endpoint: string;
  agent: string;
  agentTx?: string;
  agentWasm?: string;
  relayer: string;
  relayerTx?: string;
  relayerWasm?: string;
  guardian?: string;
  chain?: string;
  broadcaster?: string;
  broadcasterTx?: string;
  ownershipGovernor?: string;
  parameterGovernor?: string;
  peer?: string;
  peerTx?: string;
  broadcasterPeerTx?: string;
  curveCommitTx?: string;
  curveCommitDeadline?: number;
  [k: string]: unknown;
}

export const D = deploymentsJson as unknown as Deployments;

/** One Writ deployment. Tags count up from the oldest record in the deployment file, so they follow the file. */
export interface Version {
  tag: string;
  current: boolean;
  relayer: string;
  agent: string;
  broadcaster?: string;
  /** The Broadcaster is on Arbitrum Sepolia (LayerZero Scan is read by Arbitrum Sepolia OApp). */
  arbitrum: boolean;
  record: Past | null;
}
// `history` is oldest first; newest first here, so tags count down from the current version.
const PAST: Past[] = [...(D.previous ? [D.previous] : []), ...[...(D.history ?? [])].reverse()];
export const VERSIONS: Version[] = [
  { tag: `v${PAST.length + 1}`, current: true, relayer: D.writ.relayer, agent: D.writ.agent, broadcaster: D.evm?.broadcaster, arbitrum: true, record: null },
  ...PAST.map((p, i) => ({ tag: `v${PAST.length - i}`, current: false, relayer: p.relayer, agent: p.agent, broadcaster: p.broadcaster, arbitrum: p.chain === "arbitrum-sepolia", record: p })),
];
export const CUR = VERSIONS[0];
export const PREV: Version | undefined = VERSIONS[1];
export const versionOf = (relayer: string | null | undefined) => VERSIONS.find((v) => v.relayer === relayer);

export interface Snapshot {
  ledger: number;
  readAt: string;
  pool: { fee: string | null; offpegFeeMultiplier: string | null; aPrecise: string | null; quote1000: string | null };
  factory: { admin: string | null; feeReceiver?: string | null; futureAdmin: { admin: string; deadline: string } | null };
}

/** One entry of evidence/runs.json, as written by scripts/vote.ts. Every field may be missing in an old or partial run. */
export interface Run {
  id: string;
  action: string;
  lane: LaneName;
  description: string;
  /** The Relayer the message was sent to. Runs from before v3 may lack it; they went to the Relayer live at the time. */
  relayer?: string;
  broadcaster?: string;
  veto?: boolean;
  startedAt?: string;
  finishedAt?: string;
  nonce?: string;
  bodyHash?: string;
  deadline?: string;
  evm: {
    proposeTx?: string;
    voteTx?: string;
    executeTx?: string;
    governor?: string;
    proposalId?: string;
    block?: number;
    sentAt?: string;
    feePaidEth?: string;
  };
  lz: { guid?: string; status?: string; dstTx?: string | null; dstStatus?: string; deliverTx?: string };
  stellar: {
    queuedAt?: string;
    queuedLedger?: number;
    eta?: string;
    status?: string;
    reason?: number;
    executeTx?: string;
    executeLedger?: number;
    cancelTx?: string;
    cancelLedger?: number;
    doneAt?: string | null;
  };
  before?: Snapshot;
  after?: Snapshot;
}

// evidence/runs.json may not exist yet; the glob is empty then and the build still works.
const found = import.meta.glob("../../evidence/runs.json", { eager: true, import: "default" }) as Record<string, unknown>;
const raw = Object.values(found)[0];
export const RUNS: Run[] = Array.isArray(raw) ? (raw as Run[]) : [];
export const HAS_EVIDENCE_FILE = raw !== undefined;

/** evidence/challenge.json, written by scripts/challenge.ts: attacks from a fresh account with no keys. */
export interface Challenge {
  ranAt?: string;
  stellarLedger?: number;
  attacker?: string;
  evmFrom?: string;
  results: { attack: string; call: string; refused: boolean; error: string | null }[];
}
const ch = Object.values(import.meta.glob("../../evidence/challenge.json", { eager: true, import: "default" }) as Record<string, unknown>)[0] as Challenge | undefined;
export const CHALLENGE: Challenge | null = ch && Array.isArray(ch.results) ? ch : null;
/** evidence/fees.json, written by scripts/fees.ts: staged swaps, then a withdraw_admin_fees call from an account with no role. */
export interface Fees {
  ranAt?: string;
  staged?: string;
  pool?: string;
  receiver?: string;
  swaps?: string[];
  adminBalances?: string[];
  withdrawnBy?: string;
  withdrawTx?: string;
  receiverBefore?: string[];
  receiverAfter?: string[];
}
const fe = Object.values(import.meta.glob("../../evidence/fees.json", { eager: true, import: "default" }) as Record<string, unknown>)[0] as Fees | undefined;
export const FEES: Fees | null = fe && typeof fe.withdrawTx === "string" ? fe : null;

/** The EVM attempts are the ones made against the Broadcaster or a Governor. */
export const onEvm = (call: string) => /^(broadcaster|\w*Governor)\./.test(call);

// ---------- names for the addresses this page knows ----------

export function nameOf(id: string | null | undefined): string | null {
  if (!id) return null;
  const c = D.curve, w = D.writ, e = D.evm ?? {};
  const known: Record<string, string> = {};
  const evm = (a: unknown, label: string) => {
    if (typeof a === "string") known[a.toLowerCase()] = label;
  };
  for (const [k, label] of [["ownershipGovernor", "Ownership Governor"], ["parameterGovernor", "Parameter Governor"], ["token", "Vote token"], ["broadcaster", "Broadcaster"]] as const) {
    evm(D.sepolia?.[k], `${label} (Ethereum Sepolia, abandoned)`);
  }
  // Oldest first, so a newer deployment's name wins where an address repeats: v1's Broadcaster on
  // Ethereum Sepolia and v2's on Arbitrum Sepolia share one address, as do the Governors.
  for (const v of [...VERSIONS].reverse()) {
    const done = v.current ? "" : ", replaced";
    const chain = v.arbitrum ? "Arbitrum Sepolia" : "Ethereum Sepolia";
    known[v.agent] = `Writ ${v.tag} Agent${v.current ? "" : " (replaced)"}`;
    known[v.relayer] = `Writ ${v.tag} Relayer${v.current ? "" : " (replaced)"}`;
    evm(v.broadcaster, `Writ ${v.tag} Broadcaster (${chain}${done})`);
    const g: { ownershipGovernor?: unknown; parameterGovernor?: unknown } = (v.current ? e : v.record) ?? {};
    evm(g.ownershipGovernor, `${v.tag} Ownership Governor (${chain}${done})`);
    evm(g.parameterGovernor, `${v.tag} Parameter Governor (${chain}${done})`);
  }
  evm(e.token, "Vote token (Arbitrum Sepolia)");
  evm(e.emergencyAdmin, "Emergency key (Arbitrum Sepolia)");
  Object.assign(known, {
    [c.factory]: "Curve factory (testnet)",
    [c.pool]: "Curve pool TUSDA/TUSDB (testnet)",
    [c.admin]: "Curve’s testnet 3-of-5 multisig",
    [w.guardian]: "Writ guardian key",
    [w.endpoint]: "LayerZero endpoint (Stellar testnet)",
    [MAINNET.factory]: "Curve factory (mainnet)",
    [MAINNET.admin]: "Curve’s mainnet 3-of-5 multisig",
  });
  for (const t of c.tokens) known[t.contract] = `${t.code} token`;
  return known[id] ?? known[id.toLowerCase()] ?? null;
}

// ---------- fixed facts ----------

/** Curve on Stellar mainnet: read live on /keys and in the hero; the ids are from stellar.expert. */
export const MAINNET = {
  factory: "CC2DWZ5RDSC5BZKEDQ5BABNUATX5EFJ4GCOENDXULEDVBHH2OKXFKYS5",
  admin: "GAZAA5GXBEFPTKSEZJJASWVLB7NA4D2NZL2RYCZOLWE4VEOQGJOI52VQ",
};

/** LayerZero id of the voting chain, Arbitrum Sepolia. */
export const EVM_EID = typeof D.evm?.eid === "number" ? D.evm.eid : 40231;

/** WritError in contracts/relayer/src/lib.rs. */
export const REASONS: Record<number, { name: string; text: string }> = {
  101: { name: "BadEnvelope", text: "The message header is malformed." },
  102: { name: "NonceUsed", text: "This nonce was already queued on this lane (a replay)." },
  103: { name: "NonceGap", text: "An earlier nonce on this lane has not arrived yet." },
  104: { name: "NotQueued", text: "The item is not waiting in the queue." },
  105: { name: "NotReady", text: "The delay has not passed yet." },
  106: { name: "Expired", text: "The message is past its deadline." },
  107: { name: "OutOfOrder", text: "An earlier item on this lane has to settle first." },
  108: { name: "FunctionNotAllowed", text: "A call is outside this lane’s scope table." },
  109: { name: "BadBody", text: "The body is not a valid list of Soroban calls." },
  110: { name: "TooManyCalls", text: "The body holds no calls, or more than 8." },
  111: { name: "TooLate", text: "The guardian tried to cancel after the eta." },
  112: { name: "NotExpired", text: "The deadline has not passed yet." },
  113: { name: "DelayOutOfBounds", text: "A lane delay is outside the allowed range." },
  114: { name: "BadScope", text: "A scope entry points at a forbidden target." },
  115: { name: "AgentMismatch", text: "The Agent does not point back at this Relayer." },
  116: { name: "NoItem", text: "No item exists at this lane and nonce." },
  117: { name: "DeadlineTooFar", text: "The deadline is later than any the Broadcaster sets (21 days)." },
  118: { name: "NothingToSkip", text: "The guardian may only skip a LayerZero nonce once a later one is verified." },
};

/** Argument names for the Curve calls the scope table allows (from Curve’s contract spec). */
export const ARG_NAMES: Record<string, string[]> = {
  set_new_fee: ["new_fee", "new_offpeg_fee_multiplier"],
  ramp_a: ["target_amplification", "ramp_end_time"],
  stop_ramp_a: [],
  commit_transfer_ownership: ["new_admin", "deadline"],
  accept_transfer_ownership: [],
  revert_transfer_ownership: [],
  set_fee_receiver: ["new_receiver"],
  register_implementation: ["coin_count", "wasm_hash"],
  set_implementation_deployable: ["coin_count", "implementation_index", "deployable"],
};

// ---------- explorer links ----------

export const link = {
  /** The voting chain, Arbitrum Sepolia. */
  evmTx: (h: string) => `https://sepolia.arbiscan.io/tx/${h}`,
  evmAddr: (a: string) => `https://sepolia.arbiscan.io/address/${a}`,
  /** Ethereum Sepolia: Writ v1's Broadcaster and the first, undelivered messages. */
  ethTx: (h: string) => `https://sepolia.etherscan.io/tx/${h}`,
  ethAddr: (a: string) => `https://sepolia.etherscan.io/address/${a}`,
  stellarTx: (h: string) => `https://stellar.expert/explorer/testnet/tx/${h.replace(/^0x/, "")}`,
  stellarLedger: (n: number) => `https://stellar.expert/explorer/testnet/ledger/${n}`,
  stellarContract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
  stellarAccount: (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`,
  stellarAny: (id: string) => (id.startsWith("C") ? link.stellarContract(id) : link.stellarAccount(id)),
  mainnetContract: (id: string) => `https://stellar.expert/explorer/public/contract/${id}`,
  mainnetAccount: (id: string) => `https://stellar.expert/explorer/public/account/${id}`,
  mainnetTx: (h: string) => `https://stellar.expert/explorer/public/tx/${h}`,
  lzTx: (h: string) => `https://testnet.layerzeroscan.com/tx/${h}`,
};

/** The explorer a link goes to, for button labels. */
export const explorer = (href: string) => (href.includes("arbiscan") ? "Arbiscan" : href.includes("etherscan") ? "Etherscan" : "stellar.expert");
