// POST /api/ballot: puts a visitor's signed ballot on Arbitrum Sepolia, or closes a finished round.
//   { round, choice, signature }   OpenBallot.vote
//   { close: true }                OpenBallot.close
// It pays the gas and nothing else. The ballot contract checks every rule, so this key has no power
// over a vote: anyone can send the same two calls from an account of their own.
import { readFileSync } from "node:fs";
import { Contract, JsonRpcProvider, NonceManager, Wallet } from "ethers";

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

let ballot: Contract | null = null;
function contract(): Contract | null {
  const key = process.env.BALLOT_RELAY_KEY;
  if (!key) return null;
  if (!ballot) {
    const { open } = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));
    const provider = new JsonRpcProvider(process.env.EVM_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc", 421614, { staticNetwork: true });
    ballot = new Contract(open.ballot, ABI, new NonceManager(new Wallet(key, provider)));
  }
  return ballot;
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
  const c = contract();
  if (!c) return say(503, { error: "NoRelayKey" });

  // A call the contract would refuse is caught here, before it costs gas.
  const fn = c.getFunction(call.fn);
  try {
    await fn.staticCall(...call.args);
  } catch (e: any) {
    if (e?.revert?.name) return say(409, { error: e.revert.name });
    console.error("ballot simulation failed:", e?.shortMessage ?? e?.code);
    return say(502, { error: "RpcFailed" });
  }
  // Another instance of this function may have used the same nonce, so try once more with a fresh one.
  for (let i = 0; ; i++) {
    try {
      (c.runner as NonceManager).reset();
      const tx = await fn.send(...call.args);
      return say(200, { tx: tx.hash });
    } catch (e: any) {
      if (e?.revert?.name) return say(409, { error: e.revert.name });
      const retry = i === 0 && ["NONCE_EXPIRED", "REPLACEMENT_UNDERPRICED"].includes(e?.code);
      if (retry) continue;
      console.error("ballot send failed:", e?.shortMessage ?? e?.code);
      return say(e?.code === "INSUFFICIENT_FUNDS" ? 503 : 502, { error: e?.code === "INSUFFICIENT_FUNDS" ? "RelayOutOfGas" : "RpcFailed" });
    }
  }
}
