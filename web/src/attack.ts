// Attacks a visitor can run from the page: the same method as scripts/challenge.ts, for a subset of its attempts.
// A random account made in this tab simulates each call on testnet with signatures enforced. Nothing is signed or sent.
import { Account, Contract, Keypair, TransactionBuilder, Networks, rpc, xdr } from "@stellar/stellar-sdk";
import { arg, EVM_RPC, native, simulate, TESTNET_RPC } from "./chain";
import { D, EVM_EID, REASONS } from "./data";
import { esc } from "./format";
import { icon } from "./ui";

type Outcome = { kind: "refused" | "accepted" | "failed"; text: string; at?: number };
interface Attack {
  name: string;
  call: string;
  /** The control: a call the visitor's account may make, so it must be accepted. */
  control?: boolean;
  run: () => Promise<Outcome>;
}

const server = new rpc.Server(TESTNET_RPC);
const me = Keypair.random().publicKey();
const { relayer, agent, endpoint } = D.writ;
const { factory, pool, tokens } = D.curve;

const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
const vec = (v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
const struct = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: arg.sym(k), val: o[k] })));
const feeArgs = () => [arg.i128(1), arg.i128(10_000_000_000)];

const ENDPOINT: Record<number, string> = { 11: "LayerZero endpoint: InvalidNonce, it was never verified", 22: "LayerZero endpoint: Unauthorized" };

function explain(error: string): string {
  const m = error.match(/Error\((\w+), #?(\w+)\)/);
  if (!m) return error.split("\n")[0].slice(0, 120);
  if (m[1] === "Auth") return "Missing authorization";
  const n = Number(m[2]);
  if (m[1] === "Contract" && REASONS[n]) return `Writ: ${REASONS[n].name}`;
  if (m[1] === "Contract" && ENDPOINT[n]) return ENDPOINT[n];
  return `Error(${m[1]}, ${m[2]})`;
}

function build(contract: string, fn: string, args: xdr.ScVal[], auth?: xdr.SorobanAuthorizationEntry[]) {
  const op: any = new Contract(contract).call(fn, ...args);
  if (auth) op.body.invokeHostFunctionOp.auth = auth;
  return new TransactionBuilder(new Account(me, "0"), { fee: "100", networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(60).build();
}

/** Record which signatures the call needs, then enforce them with only the visitor's own. */
async function stellar(contract: string, fn: string, args: xdr.ScVal[]): Promise<Outcome> {
  const rec = await server.simulateTransaction(build(contract, fn, args), undefined, "record");
  if (rpc.Api.isSimulationError(rec)) return { kind: "refused", text: explain(rec.error), at: rec.latestLedger };
  const own = (rec.result?.auth ?? []).filter((a) => a.credentials.type === "sorobanCredentialsSourceAccount");
  const enf = await server.simulateTransaction(build(contract, fn, args, own), undefined, "enforce");
  if (rpc.Api.isSimulationError(enf)) return { kind: "refused", text: explain(enf.error), at: enf.latestLedger };
  return { kind: "accepted", text: "Went through", at: enf.latestLedger };
}

/** A fee change in Writ's own message format, that no vote sent and LayerZero never verified. */
async function forge(): Promise<Outcome> {
  const sender = new Uint8Array(32);
  sender.set(hexBytes(D.evm!.broadcaster!), 12);
  const [inbound, nonces] = await Promise.all([
    simulate("testnet", endpoint, "inbound_nonce", [arg.addr(relayer), arg.u32(EVM_EID), bytes(sender)]),
    simulate("testnet", relayer, "nonces", [arg.u32(1)]),
  ]);
  const body = vec([struct({ target: arg.addr(pool), func: arg.sym("set_new_fee"), args: vec(feeArgs()) })]).toXdr() as Uint8Array;
  const message = new Uint8Array(18 + body.length);
  const head = new DataView(message.buffer);
  head.setUint8(0, 1);
  head.setUint8(1, 1);
  head.setBigUint64(2, BigInt(native(nonces.val)[0]));
  head.setBigUint64(10, BigInt(Math.floor(Date.now() / 1000) + 86_400));
  message.set(body, 18);
  const origin = struct({ nonce: arg.u64(BigInt(native(inbound.val)) + 1n), sender: bytes(sender), src_eid: arg.u32(EVM_EID) });
  return stellar(relayer, "lz_receive", [arg.addr(me), origin, bytes(crypto.getRandomValues(new Uint8Array(32))), bytes(message), bytes(new Uint8Array(0)), arg.i128(0)]);
}

const hexBytes = (h: string) => Uint8Array.from(h.replace(/^0x/, "").match(/../g)!, (x) => parseInt(x, 16));

/** broadcast("", 0, 200000) from a random address. 0x7bfa4b9f is NotAdmin(). */
async function broadcast(): Promise<Outcome> {
  const word = (n: number) => n.toString(16).padStart(64, "0");
  const from = "0x" + Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => x.toString(16).padStart(2, "0")).join("");
  const r = await fetch(EVM_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ from, to: D.evm!.broadcaster, data: "0x02b47eb3" + word(96) + word(0) + word(200_000) + word(0) }, "latest"] }),
  });
  const j = await r.json();
  if (j.result !== undefined) return { kind: "accepted", text: "Went through" };
  if (typeof j.error?.data !== "string") return { kind: "failed", text: j.error?.message ?? "No answer" };
  return { kind: "refused", text: j.error.data.startsWith("0x7bfa4b9f") ? "Broadcaster: NotAdmin" : `Reverted with ${j.error.data.slice(0, 10)}` };
}

export const ATTACKS: Attack[] = [
  { name: "Take the Curve factory", call: "factory.commit_transfer_ownership(you)", run: () => stellar(factory, "commit_transfer_ownership", [arg.addr(me), arg.u64(Math.floor(Date.now() / 1000) + 86_400)]) },
  { name: "Change the pool fee", call: "pool.set_new_fee(1, 1e10)", run: () => stellar(pool, "set_new_fee", feeArgs()) },
  { name: "Order the Agent directly", call: "agent.execute([set_new_fee])", run: () => stellar(agent, "execute", [vec([struct({ target: arg.addr(pool), func: arg.sym("set_new_fee"), args: vec(feeArgs()) })])]) },
  { name: "Forge a message from the DAO", call: "relayer.lz_receive(fee change)", run: forge },
  { name: "Run the first ownership vote again", call: "relayer.execute(0, 0)", run: () => stellar(relayer, "execute", [arg.u32(0), arg.u64(0)]) },
  { name: "Send a decision without a vote", call: "broadcaster.broadcast(), on Arbitrum Sepolia", run: broadcast },
  { name: "Control: approve your own tokens", call: "token.approve(you, pool, 0)", control: true, run: () => stellar(tokens[0].contract, "approve", [arg.addr(me), arg.addr(pool), arg.i128(0), arg.u32(0)]) },
];

const results: (Outcome | "running" | null)[] = ATTACKS.map(() => null);
let busy = false;

function cell(a: Attack, r: Outcome | "running" | null): string {
  if (!r) return `<span class="live-idle">Not run yet</span>`;
  if (r === "running") return `<span class="live-idle">Asking the network</span>`;
  if (r.kind === "failed") return `<span class="no">${icon("info", 14)}No answer</span><code>${esc(r.text)}</code>`;
  const good = r.kind === (a.control ? "accepted" : "refused");
  const word = r.kind === "refused" ? "Refused" : a.control ? "Accepted, as it should be" : "Went through";
  return `<span class="${good ? "yes" : "no"}">${icon(good ? (a.control ? "check" : "shieldCheck") : "x", 14)}${word}</span>${r.kind === "refused" ? `<code>${esc(r.text)}</code>` : ""}${r.at ? `<span class="attack-chain">ledger ${r.at.toLocaleString("en-US")}</span>` : ""}`;
}

function summary(): string {
  const done = results.filter((r): r is Outcome => r !== null && r !== "running");
  if (busy) return `Running, ${done.length} of ${ATTACKS.length} answered.`;
  if (!done.length) return "Takes a few seconds. No wallet, nothing signed, nothing spent.";
  const refused = ATTACKS.filter((a, i) => !a.control && (results[i] as Outcome).kind === "refused").length;
  const control = ATTACKS.every((a, i) => !a.control || (results[i] as Outcome).kind === "accepted");
  const failed = done.filter((r) => r.kind === "failed").length;
  return `${refused} of ${ATTACKS.length - 1} attacks refused${control ? ", and the control call was accepted" : ". The control call was not accepted, so this run proves nothing"}.${failed ? ` ${failed} got no answer; try again.` : ""}`;
}

/** The live attack table. Its state lives here, so a page re-render does not lose a run. */
export function liveAttack(): string {
  return `<div class="live-attack" data-live-attack>${inner()}</div>`;
}

function inner(): string {
  return `<div class="live-bar"><button type="button" class="btn btn-primary" data-run-attacks${busy ? ' aria-disabled="true"' : ""}><span>${busy ? "Running" : results[0] ? "Run them again" : "Attack it from this tab"}</span></button><p aria-live="polite">${esc(summary())}</p></div>
    <div class="table-wrap"><table class="attacks">
      <thead><tr><th scope="col">Attempt</th><th scope="col">Call</th><th scope="col">Result, live</th></tr></thead>
      <tbody>${ATTACKS.map((a, i) => `<tr><th scope="row" data-label="Attempt">${esc(a.name)}</th><td data-label="Call"><code>${esc(a.call).replace(/([.(])/g, "$1<wbr>")}</code></td><td data-label="Result, live"><div class="attack-res">${cell(a, results[i])}</div></td></tr>`).join("")}</tbody>
    </table></div>`;
}

function paint() {
  document.querySelectorAll<HTMLElement>("[data-live-attack]").forEach((el) => {
    const focused = el.contains(document.activeElement);
    el.innerHTML = inner();
    if (focused) el.querySelector<HTMLButtonElement>("[data-run-attacks]")?.focus({ preventScroll: true });
  });
}

async function runAll() {
  if (busy) return;
  busy = true;
  results.fill("running");
  paint();
  await Promise.all(
    ATTACKS.map(async (a, i) => {
      // An RPC that does not answer is not a refusal.
      results[i] = await a.run().catch((e): Outcome => ({ kind: "failed", text: String(e?.message ?? e).split("\n")[0].slice(0, 120) }));
      paint();
    }),
  );
  busy = false;
  paint();
}

export function installAttack(root: HTMLElement) {
  root.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-run-attacks]")) void runAll();
  });
}
