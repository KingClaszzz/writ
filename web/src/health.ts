// Most of what `npm run status` checks (scripts/status.ts), run in the browser against live state.
import { StrKey } from "@stellar/stellar-sdk";
import { CUR, D, EVM_EID, PREV, nameOf } from "./data";
import { ethCall, instance, pool, type Instance } from "./chain";
import { S, emit } from "./store";

const STELLAR_EID = 40600;
const REGISTRY = "https://metadata.layerzero-api.com/v1/metadata/deployments";
const LEDGERS_PER_DAY = 17_280;

export type CheckResult = "pass" | "fail" | "pending" | "error";
export interface Check {
  name: string;
  result: CheckResult;
  detail: string;
  /** What the failure means, in plain words, when it is a known step that has not run yet. */
  why?: string;
}

export const H = {
  started: false,
  registry: undefined as string | null | undefined, // endpoint address in the registry
  registryError: null as string | null,
  bPeer: undefined as string | undefined,
  bOwner: undefined as string | undefined,
  sepoliaError: null as string | null,
  instances: new Map<string, Instance | null>(),
  instancesRead: false,
};

const hex = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Reads what the Stellar core read does not: the registry, the Broadcaster on Arbitrum Sepolia, instance TTLs and wasm. Once per visit. */
export async function loadHealth() {
  if (H.started) return;
  H.started = true;
  const tasks: Promise<void>[] = [];
  tasks.push(
    (async () => {
      try {
        const reg = await (await fetch(REGISTRY)).json();
        H.registry = reg?.["stellar-testnet"]?.deployments?.find((x: any) => String(x.eid) === String(STELLAR_EID))?.endpointV2?.address ?? null;
      } catch (e) {
        H.registryError = String((e as Error).message ?? e);
      }
    })(),
  );
  const b = D.evm?.broadcaster;
  if (b) {
    tasks.push(
      (async () => {
        try {
          const [peer, owner] = await Promise.all([
            ethCall(b, "0xbb0b6a53" + STELLAR_EID.toString(16).padStart(64, "0")), // peers(uint32)
            ethCall(b, "0x8da5cb5b"), // owner()
          ]);
          H.bPeer = peer.toLowerCase();
          H.bOwner = "0x" + owner.slice(-40);
        } catch (e) {
          H.sepoliaError = String((e as Error).message ?? e);
        }
      })(),
    );
  }
  tasks.push(
    (async () => {
      const ids = [D.writ.relayer, D.writ.agent, D.curve.factory, D.curve.pool];
      const prev = D.previous;
      if (prev) ids.push(prev.relayer, prev.agent);
      await pool(
        ids.map((id) => async () => {
          try {
            H.instances.set(id, await instance(id));
          } catch {
            H.instances.set(id, null);
          }
        }),
        4,
      );
      H.instancesRead = true;
    })(),
  );
  await Promise.all(tasks);
  emit();
}

/** The checks, in the order scripts/status.ts prints them. */
export function checks(): Check[] {
  const c = S.core;
  const out: Check[] = [];
  const { relayer, agent, endpoint } = D.writ;
  const pending = (name: string): Check => ({ name, result: S.coreError && !c ? "error" : "pending", detail: S.coreError && !c ? "The Stellar testnet RPC did not answer." : "Reading" });

  // 1. LayerZero endpoint matches the registry.
  out.push(
    H.registry === undefined
      ? { name: "LayerZero endpoint matches the registry", result: H.registryError ? "error" : "pending", detail: H.registryError ? `The LayerZero registry did not answer (${H.registryError}).` : "Reading" }
      : { name: "LayerZero endpoint matches the registry", result: H.registry === endpoint ? "pass" : "fail", detail: `Deployment file ${endpoint}; registry ${H.registry ?? "has no Stellar testnet endpoint"}.` },
  );
  if (!c) {
    for (const n of ["Agent obeys the Relayer", "Relayer points at the Agent", "Relayer has no LayerZero owner (no key can change its peer)"]) out.push(pending(n));
  } else {
    out.push({ name: "Agent obeys the Relayer", result: c.agentRelayer === relayer ? "pass" : "fail", detail: `agent.relayer() is ${c.agentRelayer ?? "not readable"}.` });
    out.push({ name: "Relayer points at the Agent", result: c.agent === agent ? "pass" : "fail", detail: `relayer.agent() is ${c.agent}.` });
    out.push({
      name: "Relayer has no LayerZero owner (no key can change its peer)",
      result: c.owner == null ? "pass" : "fail",
      detail: `relayer.owner() is ${c.owner ?? "none"}.`,
      why: c.owner != null ? "The lock step (npm run deploy:stellar -- lock) removes the deployer as owner and delegate. Until it runs, the deployer key can still change the Relayer’s LayerZero settings." : undefined,
    });
  }

  const b = D.evm?.broadcaster;
  if (!b) {
    out.push(
      c
        ? {
            name: "Relayer peer is the Arbitrum Sepolia Broadcaster",
            result: "fail",
            detail: `relayer.peer(${EVM_EID}) is ${c.peer ?? "not set"}. The Broadcaster on Arbitrum Sepolia is not in the deployment file yet.`,
            why: "npm run deploy:evm deploys the Broadcaster, and npm run deploy:stellar -- peer points the Relayer at it.",
          }
        : pending("Relayer peer is the Arbitrum Sepolia Broadcaster"),
    );
    out.push({ name: "Broadcaster on Arbitrum Sepolia is deployed", result: "fail", detail: "Not in the deployment file yet.", why: "npm run deploy:evm deploys the vote token, both Governors and the Broadcaster." });
  } else {
    if (!c) out.push(pending("Relayer peer is the Arbitrum Sepolia Broadcaster"));
    else {
      const want = "0x" + "0".repeat(24) + b.slice(2).toLowerCase();
      out.push({ name: "Relayer peer is the Arbitrum Sepolia Broadcaster", result: c.peer?.toLowerCase() === want ? "pass" : "fail", detail: `relayer.peer(${EVM_EID}) is ${c.peer ?? "not set"}.` });
    }
    const relayerBytes = hex(StrKey.decodeContract(relayer));
    out.push(
      H.bPeer === undefined
        ? { name: "Broadcaster peer is the Stellar Relayer", result: H.sepoliaError ? "error" : "pending", detail: H.sepoliaError ? `The Arbitrum Sepolia RPC did not answer (${H.sepoliaError}).` : "Reading" }
        : { name: "Broadcaster peer is the Stellar Relayer", result: H.bPeer === relayerBytes ? "pass" : "fail", detail: `broadcaster.peers(40600) is ${H.bPeer}.` },
    );
    const gov = String(D.evm?.ownershipGovernor ?? "").toLowerCase();
    out.push(
      H.bOwner === undefined
        ? { name: "Broadcaster owner is the OWNERSHIP Governor", result: H.sepoliaError ? "error" : "pending", detail: H.sepoliaError ? `The Arbitrum Sepolia RPC did not answer (${H.sepoliaError}).` : "Reading" }
        : {
            name: "Broadcaster owner is the OWNERSHIP Governor",
            result: H.bOwner.toLowerCase() === gov ? "pass" : "fail",
            detail: `broadcaster.owner() is ${H.bOwner}.`,
            why: H.bOwner.toLowerCase() !== gov ? "The EVM handover step (npm run deploy:evm -- handover) gives the Broadcaster to the Ownership Governor. Until it runs, the deployer key owns it." : undefined,
          },
    );
  }

  if (!c) out.push(pending("Curve factory admin is the Writ Agent"));
  else {
    const a = c.factory.admin;
    out.push({
      name: "Curve factory admin is the Writ Agent",
      result: a === agent ? "pass" : "fail",
      detail: `factory.admin() is ${a ? `${a}${nameOf(a) ? `, the ${nameOf(a)}` : ""}` : "not readable"}.`,
      why:
        a === agent
          ? undefined
          : PREV && a === PREV.agent
            ? c.factory.futureAdmin?.admin === agent
              ? `A ${PREV.tag} ownership vote proposed the ${CUR.tag} Agent. A ${CUR.tag} ownership vote that runs accept_transfer_ownership (npm run vote -- take-over) finishes the move.`
              : `The ${PREV.tag} Agent still holds it. A ${PREV.tag} ownership vote that runs commit_transfer_ownership to the ${CUR.tag} Agent starts the move (npm run vote -- move-admin <agent> --previous).`
            : c.factory.futureAdmin?.admin === agent
              ? "The multisig has proposed the Agent. An ownership vote that runs accept_transfer_ownership finishes the handover."
              : "The handover has not started: the multisig has not proposed the Agent yet.",
    });
  }

  for (const [name, id] of [
    ["Relayer", relayer],
    ["Agent", agent],
    ["Curve factory", D.curve.factory],
    ["Curve pool", D.curve.pool],
  ] as const) {
    const n = `${name} instance lives more than 14 days`;
    if (!H.instancesRead) out.push({ name: n, result: "pending", detail: "Reading" });
    else {
      const i = H.instances.get(id);
      if (!i) out.push({ name: n, result: "error", detail: "The instance could not be read." });
      else {
        const days = (i.liveUntil - i.latest) / LEDGERS_PER_DAY;
        out.push({ name: n, result: days > 14 ? "pass" : "fail", detail: `${days.toFixed(1)} days left.`, why: days > 14 ? undefined : "npm run keepalive extends it." });
      }
    }
  }

  const w = D.writ.relayerWasm;
  out.push({ name: "Relayer wasm hash recorded", result: typeof w === "string" ? "pass" : "fail", detail: typeof w === "string" ? w : "Not in the deployment file." });
  return out;
}

export function tally(list = checks()) {
  return { pass: list.filter((x) => x.result === "pass").length, fail: list.filter((x) => x.result === "fail").length, total: list.length, done: list.every((x) => x.result !== "pending") };
}
