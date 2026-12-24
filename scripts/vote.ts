// Runs one governance decision end to end and records what happened.
//
//   npm run vote -- accept-ownership       OWNERSHIP vote: factory.accept_transfer_ownership()
//   npm run vote -- take-over              OWNERSHIP vote: accept_transfer_ownership, then
//                                          set_fee_receiver(Agent), so the pool's admin fees go to the DAO
//   npm run vote -- set-fee <fee> [mult]   PARAMETER vote: pool.set_new_fee (1e10 = 100%)
//   npm run vote -- ramp-a <A>             PARAMETER vote: pool.ramp_a(A, now + 2 days)
//   npm run vote -- stop-ramp              EMERGENCY key, no vote: pool.stop_ramp_a()
//   npm run vote -- refuse-scope           PARAMETER vote that asks for a factory admin call
//   npm run vote -- refuse-body            PARAMETER vote whose body is not valid XDR
//   npm run vote -- veto <fee>             PARAMETER vote that the guardian cancels before its eta
//   npm run vote -- move-admin <agent>     OWNERSHIP vote: factory.commit_transfer_ownership(agent)
//
// Add --previous to send through the previous Broadcaster and Relayer (deployments.previous),
// which is how the factory admin moves from an old Writ deployment to a new one.
//
//   npm run vote -- resume                 continue a run whose message was sent but not settled
//   npm run vote -- rescan                 refresh every run's LayerZero Scan status in runs.json
//
// Every step's transaction hash and timestamp goes to evidence/runs.json.
import { Contract, id as keccakId, formatEther } from "ethers";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { rpc, TransactionBuilder, Account, Keypair, Contract as SorobanContract, scValToNative } from "@stellar/stellar-sdk";
import { ROOT, LANES, Lane, key, invoke, sv, log, deployments, encodeBody, server, PASSPHRASE, xdr } from "./lib.ts";
import { artifact, evmWallet } from "./evm.ts";

const GAS = 5_000_000n; // LayerZero executor budget for the Stellar delivery
const UNIT = 10_000_000n;
const SCAN = "https://scan-testnet.layerzero-api.com/v1/messages/tx/";
const PENDING = join(ROOT, "evidence", "pending.json");

const argv = process.argv.slice(2).filter((x) => x !== "--previous");
const previous = process.argv.includes("--previous");
const D = deployments();
const { pool, factory } = D.curve;
let relayer: string = previous ? D.previous.relayer : D.writ.relayer;
const broadcasterAddr: string = previous ? D.previous.broadcaster : D.evm.broadcaster;
const w = evmWallet();
const broadcaster = new Contract(broadcasterAddr, artifact("Broadcaster").abi, w);
const govAbi = artifact("WritGovernor").abi;
const deployer = key("STELLAR_DEPLOYER");
const guardian = key("STELLAR_GUARDIAN");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

// ---------- reading state at a known ledger ----------

async function readAt(contract: string, fn: string, args: xdr.ScVal[] = []) {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new SorobanContract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { value: null, error: sim.error.split("\n")[0], ledger: sim.latestLedger };
  return { value: sim.result ? scValToNative(sim.result.retval) : null, ledger: sim.latestLedger };
}

// Runs the decision's calls as the Agent against current state, with auth only recorded, so a
// call that would fail on Stellar (a Curve error, a wrong argument) is caught before the vote.
async function preflight(body: Buffer): Promise<string | null> {
  const agent = previous ? D.previous.agent : D.writ.agent;
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new SorobanContract(agent).call("execute", xdr.ScVal.fromXDR(body)))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx, undefined, "record");
  return rpc.Api.isSimulationError(sim) ? sim.error.split("\n")[0] : null;
}

async function snapshot() {
  const [fee, mult, a, quote, admin, futureAdmin, feeReceiver] = await Promise.all([
    readAt(pool, "fee"),
    readAt(pool, "offpeg_fee_multiplier"),
    readAt(pool, "a_precise"),
    readAt(pool, "get_dy", [sv.u32(0), sv.u32(1), sv.i128(1000n * UNIT)]),
    readAt(factory, "admin"),
    readAt(factory, "future_admin"),
    readAt(factory, "fee_receiver"),
  ]);
  const s = (v: any) => (typeof v === "bigint" ? v.toString() : v);
  return {
    ledger: fee.ledger,
    readAt: new Date().toISOString(),
    pool: { fee: s(fee.value), offpegFeeMultiplier: s(mult.value), aPrecise: s(a.value), quote1000: s(quote.value) },
    factory: { admin: admin.value, feeReceiver: feeReceiver.value, futureAdmin: futureAdmin.value ? { admin: futureAdmin.value.admin, deadline: s(futureAdmin.value.deadline) } : null },
  };
}

// ---------- actions ----------

type Action = { lane: Lane; description: string; body: Buffer; veto?: boolean };

function action(name: string, args: string[]): Action {
  switch (name) {
    case "accept-ownership":
      return { lane: "OWNERSHIP", description: "Accept admin of the Curve factory on Stellar testnet", body: encodeBody([{ target: factory, func: "accept_transfer_ownership", args: [] }]) };
    case "take-over":
      return {
        lane: "OWNERSHIP",
        description: "Accept admin of the Curve factory and send its admin fees to the Writ Agent",
        body: encodeBody([
          { target: factory, func: "accept_transfer_ownership", args: [] },
          { target: factory, func: "set_fee_receiver", args: [sv.addr(D.writ.agent)] },
        ]),
      };
    case "set-fee": {
      const fee = BigInt(args[0] ?? 1_000_000);
      const mult = BigInt(args[1] ?? 200_000_000_000n);
      return { lane: "PARAMETER", description: `Set pool fee to ${fee} and off-peg multiplier to ${mult}`, body: encodeBody([{ target: pool, func: "set_new_fee", args: [sv.i128(fee), sv.i128(mult)] }]) };
    }
    case "ramp-a": {
      const a = BigInt(args[0] ?? 1500);
      const end = now() + 2 * 86_400;
      return { lane: "PARAMETER", description: `Ramp pool A to ${a} by ${new Date(end * 1000).toISOString()}`, body: encodeBody([{ target: pool, func: "ramp_a", args: [sv.i128(a), sv.u64(end)] }]) };
    }
    case "stop-ramp":
      return { lane: "EMERGENCY", description: "Stop the A ramp", body: encodeBody([{ target: pool, func: "stop_ramp_a", args: [] }]) };
    case "refuse-scope":
      return {
        lane: "PARAMETER",
        description: "PARAMETER lane asks to move the factory admin (outside its scope)",
        body: encodeBody([{ target: factory, func: "commit_transfer_ownership", args: [sv.addr(deployer.publicKey()), sv.u64(now() + 86_400)] }]),
      };
    case "move-admin": {
      const to = args[0];
      if (!to?.startsWith("C")) throw new Error("usage: move-admin <new agent contract id>");
      return {
        lane: "OWNERSHIP",
        description: `Propose ${to} as the next admin of the Curve factory`,
        body: encodeBody([{ target: factory, func: "commit_transfer_ownership", args: [sv.addr(to), sv.u64(now() + 3 * 86_400)] }]),
      };
    }
    case "refuse-body":
      return { lane: "PARAMETER", description: "Body that is not valid XDR", body: Buffer.from("not xdr: set fee to zero") };
    case "veto": {
      const fee = BigInt(args[0] ?? 40_000_000);
      return { lane: "PARAMETER", veto: true, description: `Set pool fee to ${fee} (the guardian will cancel this one)`, body: encodeBody([{ target: pool, func: "set_new_fee", args: [sv.i128(fee), sv.i128(200_000_000_000n)] }]) };
    }
  }
  throw new Error(`unknown action ${name}`);
}

// ---------- Arbitrum Sepolia: vote, then broadcast ----------

async function waitState(gov: Contract, pid: bigint, want: number) {
  for (;;) {
    const s = Number(await gov.state(pid));
    if (s === want) return;
    if ([2, 3, 6].includes(s)) throw new Error(`proposal state ${s}`);
    await sleep(6000);
  }
}

async function viaVote(a: Action, run: any) {
  const E = previous ? D.previous : D.evm;
  const govAddr = a.lane === "OWNERSHIP" ? E.ownershipGovernor : E.parameterGovernor;
  const gov = new Contract(govAddr, govAbi, w);
  const fee: bigint = await broadcaster.quote(a.body, GAS);
  const value = (fee * 3n) / 2n; // the endpoint refunds what is not used
  // A parameter change lives one day on Stellar. If its call keeps failing, the lane is free again after that.
  const ttl = a.lane === "PARAMETER" ? 86_400 : 0;
  const data = broadcaster.interface.encodeFunctionData("broadcast", [a.body, ttl, GAS]);
  const description = `${a.description} (writ run ${run.id})`;
  const targets = [broadcasterAddr], values = [value], calldatas = [data];

  const p = await (await gov.propose(targets, values, calldatas, description)).wait();
  const pid: bigint = await gov.hashProposal(targets, values, calldatas, keccakId(description));
  run.evm.governor = govAddr;
  run.evm.proposalId = pid.toString();
  run.evm.proposeTx = p.hash;
  log("proposed", p.hash);
  await waitState(gov, pid, 1);
  const v = await (await gov.castVote(pid, 1)).wait();
  run.evm.voteTx = v.hash;
  log("voted for", v.hash);
  await waitState(gov, pid, 4);
  const x = await (await gov.execute(targets, values, calldatas, keccakId(description), { value })).wait();
  run.evm.executeTx = x.hash;
  run.evm.feePaidEth = formatEther(value);
  return x;
}

async function direct(a: Action, run: any) {
  const fee: bigint = await broadcaster.quote(a.body, GAS);
  const value = (fee * 3n) / 2n;
  const x = await (await broadcaster.broadcast(a.body, 0, GAS, { value })).wait();
  run.evm.executeTx = x.hash;
  run.evm.feePaidEth = formatEther(value);
  return x;
}

// ---------- Stellar: wait for the message, then execute ----------

async function item(lane: number, nonce: bigint) {
  return (await readAt(relayer, "item", [sv.u32(lane), sv.u64(nonce)])).value;
}

async function scan(evmTx: string) {
  const r = await fetch(SCAN + evmTx).then((x) => x.json()).catch(() => null);
  const m = r?.data?.[0];
  return m ? { status: m.status?.name, guid: m.guid, dstTx: m.destination?.tx?.txHash ?? null, dstStatus: m.destination?.status } : null;
}

function statusName(s: any): string {
  return Array.isArray(s) ? String(s[0]) : String(s);
}

// ---------- main ----------

if (argv[0] === "rescan") {
  const file = join(ROOT, "evidence", "runs.json");
  const runs = JSON.parse(readFileSync(file, "utf8"));
  for (const r of runs) {
    r.lz = { ...r.lz, ...(await scan(r.evm.executeTx)) };
    log(r.id, r.lz.status, r.lz.dstTx ?? "");
  }
  writeFileSync(file, JSON.stringify(runs, null, 2) + "\n");
  process.exit(0);
}

let run: any;
if (argv[0] === "resume") {
  run = JSON.parse(readFileSync(PENDING, "utf8"));
  relayer = run.relayer;
  log("resuming", run.id, "sent in", run.evm.executeTx);
} else {
  if (existsSync(PENDING)) throw new Error("a run is still pending in evidence/pending.json; finish it first with npm run vote -- resume");
  const [name, ...rest] = argv;
  const a = action(name, rest);
  run = {
    id: `${name}-${Date.now()}`,
    action: name,
    lane: a.lane,
    description: a.description,
    veto: !!a.veto,
    relayer,
    broadcaster: broadcasterAddr,
    startedAt: new Date().toISOString(),
    evm: {},
    lz: {},
    stellar: {},
  };
  log(run.id, a.description);
  // refuse-body is meant to be refused by the Relayer, and refuse-scope runs fine as the Agent.
  if (name !== "refuse-body") {
    const err = await preflight(a.body);
    if (err) throw new Error(`as the Agent these calls fail on Stellar right now, so no vote was started: ${err}`);
  }
  run.before = await snapshot();

  const rc = a.lane === "EMERGENCY" ? await direct(a, run) : await viaVote(a, run);
  const ev = rc.logs.map((l: any) => { try { return broadcaster.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "Broadcast");
  run.evm.block = rc.blockNumber;
  run.evm.sentAt = new Date(Number((await w.provider!.getBlock(rc.blockNumber))!.timestamp) * 1000).toISOString();
  run.lz.guid = ev.args.guid;
  run.nonce = ev.args.nonce.toString();
  run.bodyHash = ev.args.bodyHash;
  run.deadline = ev.args.deadline.toString();
  // Kept until the run settles, so npm run vote -- resume can pick it up after a long wait.
  mkdirSync(join(ROOT, "evidence"), { recursive: true });
  writeFileSync(PENDING, JSON.stringify(run, null, 2) + "\n");
  log(`broadcast on lane ${a.lane} nonce ${run.nonce}`, rc.hash);
}
const lane = LANES[run.lane as Lane];
const nonce = BigInt(run.nonce);
const sentTx: string = run.evm.executeTx;

// Wait for LayerZero to deliver (the executor calls Relayer.lz_receive).
let it: any = null;
for (let i = 0; i < 180 && !it; i++) {
  await sleep(10_000);
  it = await item(lane, nonce);
  if (i % 3 === 0) log("waiting for delivery", JSON.stringify(await scan(sentTx)));
}
if (!it) throw new Error("not delivered within 30 minutes; check LayerZero Scan, then npm run vote -- resume");
run.stellar.queuedAt = new Date(Number(it.queued_at) * 1000).toISOString();
run.stellar.queuedLedger = it.queued_ledger;
run.stellar.status = statusName(it.status);
run.stellar.reason = it.reason;
run.stellar.eta = new Date(Number(it.eta) * 1000).toISOString();
run.lz = { ...run.lz, ...(await scan(sentTx)) };
log("arrived on Stellar:", run.stellar.status, "eta", run.stellar.eta);

if (run.stellar.status === "Queued" && run.veto) {
  const c = await invoke(guardian, relayer, "cancel", [sv.u32(lane), sv.u64(nonce)]);
  run.stellar.cancelTx = c.hash;
  run.stellar.cancelLedger = c.ledger;
  log("guardian cancelled", c.hash);
} else if (run.stellar.status === "Queued") {
  const wait = Number(it.eta) - now() + 8;
  if (wait > 0) {
    log(`waiting ${wait}s for the delay`);
    await sleep(wait * 1000);
  }
  run.before = await snapshot();
  for (let i = 0; ; i++) {
    try {
      const x = await invoke(deployer, relayer, "execute", [sv.u32(lane), sv.u64(nonce)]);
      run.stellar.executeTx = x.hash;
      run.stellar.executeLedger = x.ledger;
      break;
    } catch (e) {
      // After a minute of failures, record the run as it stands instead of losing it.
      if (i > 5) {
        run.stellar.executeError = String(e).split("\n")[0].slice(0, 300);
        break;
      }
      log("execute not ready yet:", String(e).slice(0, 120));
      await sleep(10_000);
    }
  }
  log(run.stellar.executeTx ? `executed ${run.stellar.executeTx}` : `could not execute: ${run.stellar.executeError}`);
}
const final = await item(lane, nonce);
run.stellar.status = statusName(final.status);
run.stellar.doneAt = Number(final.done_at) ? new Date(Number(final.done_at) * 1000).toISOString() : null;
run.after = await snapshot();
run.finishedAt = new Date().toISOString();
// LayerZero Scan lags behind the chain; read it again now that the run has settled.
run.lz = { ...run.lz, ...(await scan(sentTx)) };

const file = join(ROOT, "evidence", "runs.json");
const runs = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
runs.push(run);
writeFileSync(file, JSON.stringify(runs, null, 2) + "\n");
rmSync(PENDING, { force: true });
log("done:", run.stellar.status, "| before", JSON.stringify(run.before.pool), "| after", JSON.stringify(run.after.pool), "| admin", run.after.factory.admin);
