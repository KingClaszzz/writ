// Read-only health check of the testnet deployment. Needs no keys.
//   npm run status
import { Account, Contract as SorobanContract, Keypair, TransactionBuilder, rpc, StrKey } from "@stellar/stellar-sdk";
import { Contract, ZeroAddress, formatEther } from "ethers";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PASSPHRASE, ROOT, SOURCE_EID, STELLAR_EID, LANES, read, retry, sv, server, xdr, deployments } from "./lib.ts";
import { EVM_RPC, ReadProvider } from "./evm.ts";

const D = deployments();
const checks: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = "") => checks.push([name, ok, detail]);

const latest = (await server.getLatestLedger()).sequence;
const instance = (id: string) => server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
async function ttlDays(id: string) {
  return (((await instance(id)).liveUntilLedgerSeq ?? 0) - latest) / 17_280;
}
async function liveWasm(id: string) {
  const e: any = await instance(id);
  return String(e.val.contractData.val.instance.executable.wasmHash);
}

const { relayer, agent, endpoint } = D.writ;
const { factory, pool } = D.curve;

const registry: any = await retry(async () => (await fetch("https://metadata.layerzero-api.com/v1/metadata/deployments")).json());
const regEndpoint = registry["stellar-testnet"]?.deployments?.find((x: any) => String(x.eid) === "40600")?.endpointV2?.address;
check("LayerZero endpoint matches the registry", regEndpoint === endpoint, endpoint);
check("Agent obeys the Relayer", (await read(agent, "relayer")) === relayer, agent);
check("Relayer points at the Agent", (await read(relayer, "agent")) === agent, relayer);

const owner = await read(relayer, "owner");
check("Relayer has no LayerZero owner (no key can change its peer)", owner == null, String(owner ?? "none"));
const delegate = await read(endpoint, "delegate", [sv.addr(relayer)]);
check("Relayer has no endpoint delegate (no key can change its DVNs)", delegate == null, String(delegate ?? "none"));
check("Relayer guardian is the recorded key", (await read(relayer, "guardian")) === D.writ.guardian, D.writ.guardian);
// Simulated as the guardian (auth is only recorded): with no later nonce verified, skip must refuse.
const skipTx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: PASSPHRASE })
  .addOperation(new SorobanContract(relayer).call("skip", sv.u32(SOURCE_EID), sv.u64(1n)))
  .setTimeout(30)
  .build();
const skipSim = await server.simulateTransaction(skipTx, undefined, "record");
const skipErr = rpc.Api.isSimulationError(skipSim) ? skipSim.error : "";
check("Guardian cannot skip a LayerZero nonce that was not sent", skipErr.includes("#118"), skipErr ? "NothingToSkip (#118)" : "simulation succeeded");
const delays = await Promise.all(Object.values(LANES).map((n) => read(relayer, "delay", [sv.u32(n)])));
check("Lane delays match deployments", delays.every((d, i) => Number(d) === Object.values(D.writ.delays)[i]), delays.join(" / ") + " s");
const scoped = await Promise.all(D.writ.scopes.map((s: any) => read(relayer, "allowed", [sv.u32(s.lane), sv.addr(s.target), sv.sym(s.func)])));
const outside = await read(relayer, "allowed", [sv.u32(LANES.PARAMETER), sv.addr(D.curve.factory), sv.sym("commit_transfer_ownership")]);
check("Scope table holds every recorded entry and nothing on PARAMETER for the factory", scoped.every(Boolean) && !outside, `${scoped.filter(Boolean).length} entries`);

if (D.evm?.broadcaster) {
  const peer: Buffer | null = await read(relayer, "peer", [sv.u32(SOURCE_EID)]);
  const want = Buffer.alloc(32);
  Buffer.from(D.evm.broadcaster.slice(2), "hex").copy(want, 12);
  check("Relayer peer is the Broadcaster", !!peer && Buffer.from(peer).equals(want), D.evm.broadcaster);
  const evm = new ReadProvider(EVM_RPC);
  const b = new Contract(D.evm.broadcaster, ["function peers(uint32) view returns (bytes32)", "function owner() view returns (address)", "function endpoint() view returns (address)"], evm);
  const p = await b.peers(STELLAR_EID);
  check("Broadcaster peer is the Stellar Relayer", p === "0x" + Buffer.from(StrKey.decodeContract(relayer)).toString("hex"), p);
  const o = await b.owner();
  check("Broadcaster owner is the OWNERSHIP Governor", o.toLowerCase() === String(D.evm.ownershipGovernor).toLowerCase(), o);
  const lz = new Contract(await b.endpoint(), ["function delegates(address) view returns (address)"], evm);
  const del = await lz.delegates(D.evm.broadcaster);
  check("Broadcaster endpoint delegate is the OWNERSHIP Governor", del.toLowerCase() === String(D.evm.ownershipGovernor).toLowerCase(), del);
}

const admin = await read(factory, "admin");
check("Curve factory admin is the Writ Agent", admin === agent, admin);

for (const [name, id] of [["Relayer", relayer], ["Agent", agent], ["Curve factory", factory], ["Curve pool", pool]]) {
  const d = await ttlDays(id);
  check(`${name} instance lives more than 14 days`, d > 14, `${d.toFixed(1)} days left`);
}

// The code running on testnet is the code in this repo: live hash = recorded hash = sha256 of contracts/wasm.
for (const [name, id, recorded, file] of [["Relayer", relayer, D.writ.relayerWasm, "writ_relayer.wasm"], ["Agent", agent, D.writ.agentWasm, "writ_agent.wasm"]]) {
  const live = await liveWasm(id);
  const local = createHash("sha256").update(readFileSync(join(ROOT, "contracts", "wasm", file))).digest("hex");
  check(`${name} code on testnet is contracts/wasm/${file}`, live === recorded && live === local, live.slice(0, 16) + "...");
}

// The open demo: the public ballot is the only thing that can still move its pool.
if (D.open?.lockedAt) {
  const o = D.open;
  const evm = new ReadProvider(EVM_RPC);
  const b = new Contract(o.broadcaster, ["function owner() view returns (address)", "function parameterAdmin() view returns (address)", "function quote(bytes,uint128) view returns (uint256)"], evm);
  const ballot = new Contract(o.ballot, ["function round() view returns (uint64)", "function gas() view returns (uint128)", "function bodies(uint256) view returns (bytes)"], evm);
  const [openAdmin, openAgent, openOwner, openDelegate, bOwner, voter] = await Promise.all([
    read(o.factory, "admin"),
    read(o.relayer, "agent"),
    read(o.relayer, "owner"),
    read(endpoint, "delegate", [sv.addr(o.relayer)]),
    b.owner(),
    b.parameterAdmin(),
  ]);
  check("Open demo: its Agent is admin of its own Curve factory", openAdmin === o.agent && openAgent === o.agent, o.agent);
  check("Open demo: nobody owns its Relayer or its Broadcaster", openOwner == null && openDelegate == null && bOwner === ZeroAddress, o.relayer);
  check("Open demo: the public ballot holds the PARAMETER lane", voter === o.ballot, o.ballot);
  const [balance, fee] = await Promise.all([evm.getBalance(o.ballot), b.quote(await ballot.bodies(0), await ballot.gas())]);
  check("Open demo: the ballot can pay for at least 10 more rounds", balance >= fee * 10n, `${formatEther(balance)} ETH, ${balance / fee} rounds; ${await ballot.round()} sent so far`);
}

console.log(`Writ on Stellar testnet, read at ledger ${latest}\n`);
for (const [name, ok, detail] of checks) console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);

console.log("\nQueue");
for (const [lane, n] of Object.entries(LANES)) {
  const [next, exec] = await read(relayer, "nonces", [sv.u32(n)]);
  const rows: string[] = [];
  for (let i = 0n; i < next; i++) {
    const it = await read(relayer, "item", [sv.u32(n), sv.u64(i)]);
    rows.push(`#${i} ${it.status[0]}${it.reason ? ` (reason ${it.reason})` : ""}: ${it.calls.map((c: any) => c.func).join(", ") || "-"}`);
  }
  console.log(`  ${lane.padEnd(9)} delay ${String(await read(relayer, "delay", [sv.u32(n)])).padStart(4)} s, ${next} received, next to run #${exec}`);
  for (const r of rows) console.log(`    ${r}`);
}
console.log(`\nPool fee ${await read(pool, "fee")}, A ${Number(await read(pool, "a_precise")) / 100}`);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
