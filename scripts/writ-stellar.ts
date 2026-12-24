// Deploys Writ on Stellar testnet: the Agent and the Relayer (a LayerZero OApp).
//   npm run deploy:stellar           deploy Agent + Relayer
//   npm run deploy:stellar -- peer   after the Broadcaster exists: set the Arbitrum Sepolia peer
//   npm run deploy:stellar -- lock   drop the deployer's LayerZero owner and delegate roles
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { ROOT, SOURCE_EID, LANES, key, friendbot, upload, deploy, invoke, read, sv, log, saveDeployments, deployments, contractIdFor } from "./lib.ts";

const REGISTRY = "https://metadata.layerzero-api.com/v1/metadata/deployments";
// Demo delays: long enough to show the guardian's window, short enough to record.
// A production deployment would use days, not minutes.
const DELAYS = { OWNERSHIP: 900, PARAMETER: 300, EMERGENCY: 0 };

const deployer = key("STELLAR_DEPLOYER");
const guardian = key("STELLAR_GUARDIAN");
const all = deployments();
const curve = all.curve;
if (!curve?.pool) throw new Error("run npm run curve first");
const w = all.writ ?? {};
const save = (patch: Record<string, unknown>) => {
  Object.assign(w, patch);
  saveDeployments({ writ: w });
};

async function endpointFromRegistry(): Promise<string> {
  const r = await (await fetch(REGISTRY)).json();
  const d = r["stellar-testnet"]?.deployments?.find((x: any) => String(x.eid) === "40600");
  if (!d?.endpointV2?.address) throw new Error("stellar-testnet endpoint not found in the LayerZero registry");
  return d.endpointV2.address;
}

function scopes() {
  const { factory, pool } = curve;
  const s: [number, string, string][] = [];
  for (const f of ["set_new_fee", "ramp_a", "stop_ramp_a"]) s.push([LANES.PARAMETER, pool, f]);
  s.push([LANES.EMERGENCY, pool, "stop_ramp_a"]);
  for (const f of ["set_new_fee", "ramp_a", "stop_ramp_a"]) s.push([LANES.OWNERSHIP, pool, f]);
  for (const f of [
    "accept_transfer_ownership",
    "commit_transfer_ownership",
    "revert_transfer_ownership",
    "set_fee_receiver",
    "register_implementation",
    "set_implementation_deployable",
  ])
    s.push([LANES.OWNERSHIP, factory, f]);
  return s;
}

if (process.argv[2] === "peer") {
  const b = all.evm?.broadcaster;
  if (!b) throw new Error("deploy the Broadcaster first (npm run deploy:evm)");
  const peer = Buffer.alloc(32);
  Buffer.from(b.slice(2), "hex").copy(peer, 12); // EVM address left-padded to 32 bytes
  // Option<BytesN<32>>: Some(x) is encoded as x.
  const r = await invoke(deployer, w.relayer, "set_peer", [sv.u32(SOURCE_EID), sv.bytes(peer), sv.addr(deployer.publicKey())]);
  save({ peer: "0x" + peer.toString("hex"), peerTx: r.hash });
  log("peer set", r.hash, await read(w.relayer, "peer", [sv.u32(SOURCE_EID)]));
  process.exit(0);
}

if (process.argv[2] === "lock") {
  // After this no key can change the Relayer's peer or its LayerZero endpoint config.
  const r1 = await invoke(deployer, w.relayer, "set_delegate", [sv.none(), sv.addr(deployer.publicKey())]);
  log("endpoint delegate removed", r1.hash);
  const r2 = await invoke(deployer, w.relayer, "renounce_ownership", []);
  log("ownership renounced", r2.hash);
  save({ delegateTx: r1.hash, renounceTx: r2.hash });
  log("owner:", await read(w.relayer, "owner"));
  process.exit(0);
}

await friendbot(deployer.publicKey());
await friendbot(guardian.publicKey());
const endpoint = await endpointFromRegistry();
log("LayerZero endpoint (registry):", endpoint);

const agentWasm = readFileSync(join(ROOT, "contracts", "wasm", "writ_agent.wasm"));
const relayerWasm = readFileSync(join(ROOT, "contracts", "wasm", "writ_relayer.wasm"));
const agentHash = await upload(deployer, agentWasm);
const relayerHash = await upload(deployer, relayerWasm);
log("wasm uploaded", { agentHash, relayerHash });

// The Agent must know its Relayer, and the Relayer checks that its Agent points back at it.
// The Relayer's address is fixed in advance from the deployer and a salt.
const salt = Buffer.from(Keypair.random().rawPublicKey());
const relayerId = contractIdFor(deployer.publicKey(), salt);
const agent = await deploy(deployer, agentHash, [sv.addr(relayerId)]);
log("agent", agent.id);

const args = [
  sv.addr(deployer.publicKey()), // owner (LayerZero roles), removed by the lock step
  sv.addr(endpoint),
  sv.addr(deployer.publicKey()), // endpoint delegate, removed by the lock step
  sv.addr(agent.id),
  sv.addr(guardian.publicKey()),
  sv.vec([sv.u64(DELAYS.OWNERSHIP), sv.u64(DELAYS.PARAMETER), sv.u64(DELAYS.EMERGENCY)]),
  sv.vec(scopes().map(([lane, target, func]) => sv.struct({ func: sv.sym(func), lane: sv.u32(lane), target: sv.addr(target) }))),
];
const relayer = await deploy(deployer, relayerHash, args, salt);
if (relayer.id !== relayerId) throw new Error(`relayer address ${relayer.id} != expected ${relayerId}`);
log("relayer", relayer.id);

save({
  endpoint,
  agent: agent.id,
  agentTx: agent.hash,
  agentWasm: agentHash,
  relayer: relayer.id,
  relayerTx: relayer.hash,
  relayerWasm: relayerHash,
  guardian: guardian.publicKey(),
  delays: DELAYS,
  scopes: scopes().map(([lane, target, func]) => ({ lane, target, func })),
});
log("agent.relayer():", await read(agent.id, "relayer"));
