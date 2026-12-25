// POST /api/ballot: puts a visitor's signed ballot on Arbitrum Sepolia, or closes a finished round.
//   { round, choice, signature }   OpenBallot.vote
//   { close: true }                OpenBallot.close
// It pays the gas and nothing else. The ballot contract checks every rule, so this key has no power
// over a vote: anyone can send the same two calls from an account of their own.
import { readFileSync } from "node:fs";
import { Contract, FetchRequest, JsonRpcProvider, Wallet } from "ethers";

const ABI = [
  "function vote(uint64 round, uint8 choice, bytes signature)",
  "function close() returns (bytes32)",
  "error WrongRound(uint64 current)",
  "error NotOpenYet(uint64 opensAt)",
  "error RoundOver()",
  "error RoundFull()",
  "error BadChoice()",
  "error AlreadyVoted()",
  "error StillOpen()",
  "error NotFunded(uint256 fee)",
];
// Open to other origins, so a local copy of the web page can use the live relay.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type" };
const say = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: CORS });

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

const RPCS = [process.env.EVM_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc", "https://arbitrum-sepolia-rpc.publicnode.com"];

let ballots: Contract[] | null = null;
/** The ballot through each RPC, the main one first. */
function contracts(): Contract[] | null {
  const key = process.env.BALLOT_RELAY_KEY;
  if (!key) return null;
  if (!ballots) {
    const { open } = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
    ballots = RPCS.map((url) => {
      const rpc = new FetchRequest(url);
      rpc.timeout = 5000;
      rpc.setThrottleParams({ maxAttempts: 2 });
      return new Contract(open.ballot, ABI, new Wallet(key, new JsonRpcProvider(rpc, 421614, { staticNetwork: true })));
    });
  }
  return ballots;
}

let turn: Promise<unknown> = Promise.resolve();
/** Runs one send at a time, so two ballots that arrive together do not take the same nonce. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = turn.then(job);
  turn = run.catch(() => {});
  return run;
}
/** The nonce after this instance's last send. An RPC can lag behind it for a moment. */
let nextNonce = 0;
async function send(ballot: Contract, fn: string, args: unknown[]): Promise<string> {
  const nonce = Math.max(nextNonce, await (ballot.runner as Wallet).getNonce("pending"));
  nextNonce = 0; // trust the chain again if this send fails
  const tx = await ballot.getFunction(fn).send(...args, { nonce });
  nextNonce = nonce + 1;
  return tx.hash;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A hash is not proof: an RPC can take a transaction and drop it. Waits until it is in a block. */
async function landed(ballot: Contract, tx: string): Promise<boolean> {
  for (const end = Date.now() + 4000; Date.now() < end; ) {
    if (await ballot.runner!.provider!.getTransactionReceipt(tx).catch(() => null)) return true;
    await sleep(300);
  }
  return false;
}

function parse(b: any): { fn: "vote" | "close"; args: unknown[] } | null {
  if (b?.close === true) return { fn: "close", args: [] };
  const { round, choice, signature } = b ?? {};
  if (!Number.isSafeInteger(round) || round < 0 || !Number.isInteger(choice) || choice < 0 || choice > 2) return null;
  if (typeof signature !== "string" || !/^0x[0-9a-f]{130}$/i.test(signature)) return null;
  return { fn: "vote", args: [round, choice, signature] };
}

export async function POST(request: Request): Promise<Response> {
  const text = await request.text();
  if (text.length > 1000) return say(413, { error: "TooLarge" });
  let call: ReturnType<typeof parse> = null;
  try {
    call = parse(JSON.parse(text));
  } catch {}
  if (!call) return say(400, { error: "BadRequest" });
  const all = contracts();
  if (!all) return say(503, { error: "NoRelayKey" });
  const { fn, args } = call;
  let tx = "";
  // Every instance of this function sends from the same key, so another one can take the nonce first. An RPC can also
  // be busy. Both pass, so ask again for as long as the 30 seconds of this function allow, a little later each time.
  const until = Date.now() + 18_000;
  for (let i = 0; Date.now() < until; i++) {
    const ballot = all[i % all.length];
    try {
      // A call the contract would refuse is caught here, before it costs gas.
      await ballot.getFunction(fn).staticCall(...args);
      tx = await inTurn(() => send(ballot, fn, args));
      if (await landed(ballot, tx)) return say(200, { tx });
      nextNonce = 0;
      console.error(`ballot ${fn} was dropped:`, tx);
    } catch (e: any) {
      if (tx && e?.revert?.name === "AlreadyVoted") return say(200, { tx }); // the earlier send landed after all
      if (e?.revert?.name) return say(409, { error: e.revert.name });
      console.error(`ballot ${fn} failed:`, e?.shortMessage ?? e?.code);
      if (e?.code === "INSUFFICIENT_FUNDS") return say(503, { error: "RelayOutOfGas" });
      await sleep(Math.random() * Math.min(300 * (i + 1), 2000));
    }
  }
  return say(502, { error: "RpcFailed" });
}
