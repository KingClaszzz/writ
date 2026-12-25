// Tries to take control of the live testnet deployment without any of its keys, and shows that
// every attempt is refused by the contracts themselves. Needs no .env and no funds:
//   npm run challenge
//
// Each Stellar attempt is simulated against current testnet state from a fresh random account.
// It is simulated twice: once recording which signatures it needs, then once enforcing them with
// only what the attacker can sign (its own account). The refusal printed is the network's.
// EVM attempts are eth_calls from a random address on Arbitrum Sepolia.
import { Account, Contract, Keypair, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { Contract as EvmContract, Wallet, ZeroHash, randomBytes } from "ethers";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, PASSPHRASE, SOURCE_EID, LANES, server, sv, read, deployments, encodeBody, latestLedger } from "./lib.ts";
import { EVM_RPC, ReadProvider } from "./evm.ts";

const D = deployments();
const { relayer, agent, endpoint } = D.writ;
const { pool, factory } = D.curve;
const ULN302 = "CCMLPCAWCPIIMXOHJJKU3NZLOFTT2O6QTB2UUFPN6SEHLK35QRHVKKMB";
const attacker = Keypair.random();
const now = Math.floor(Date.now() / 1000);

// Names for the error codes these contracts use (Writ, LayerZero endpoint, OApp, Ownable, RBAC).
const WRIT = ["BadEnvelope", "NonceUsed", "NonceGap", "NotQueued", "NotReady", "Expired", "OutOfOrder", "FunctionNotAllowed", "BadBody", "TooManyCalls", "TooLate", "NotExpired", "DelayOutOfBounds", "BadScope", "AgentMismatch", "NoItem", "DeadlineTooFar", "NothingToSkip"];
const ENDPOINT = ["AlreadyRegistered", "ComposeExists", "ComposeNotFound", "DefaultReceiveLibUnavailable", "DefaultSendLibUnavailable", "InsufficientNativeFee", "InsufficientZroFee", "InvalidExpiry", "InvalidAmount", "InvalidIndex", "InvalidNonce", "InvalidPayloadHash", "InvalidReceiveLibrary", "OnlyNonDefaultLib", "OnlyReceiveLib", "OnlyRegisteredLib", "OnlySendLib", "PathNotInitializable", "PathNotVerifiable", "PayloadHashNotFound", "SameValue", "Unauthorized", "UnsupportedEid", "ZeroZroFee", "ZroUnavailable"];
const OWNABLE = ["InvalidAuthorizer", "InvalidPendingOwner", "InvalidTtl", "NoPendingTransfer", "OwnerAlreadySet", "OwnerNotSet", "TransferInProgress"];
const OAPP = ["InvalidOptions", "NoPeer", "OnlyPeer", "ZroTokenUnavailable"];
const RBAC = ["AdminRoleNotFound", "IndexOutOfBounds", "MaxRolesExceeded", "RoleIsEmpty", "RoleNotFound", "RoleNotHeld", "Unauthorized"];

function explain(error: string): string {
  const m = error.match(/Error\((\w+), #?(\w+)\)/);
  if (!m) return error.split("\n")[0].slice(0, 120);
  const [, kind, code] = m;
  if (kind === "Auth") return `missing authorization (Error(Auth, ${code}))`;
  if (kind === "WasmVm" && code === "MissingValue") return "no such function (Error(WasmVm, MissingValue))";
  const n = Number(code);
  if (kind === "Contract") {
    if (n >= 101 && n <= 118) return `Writ ${WRIT[n - 101]} (#${n})`;
    if (n >= 2000 && n <= 2003) return `LayerZero OApp ${OAPP[n - 2000]} (#${n})`;
    if (n >= 1030 && n <= 1036) return `Ownable ${OWNABLE[n - 1030]} (#${n})`;
    if (n === 1070) return `no owner left to authorize (AuthorizerNotFound #${n})`;
    if (n >= 1080 && n <= 1086) return `LayerZero access ${RBAC[n - 1080]} (#${n})`;
    if (n >= 1 && n <= 25) return `LayerZero endpoint ${ENDPOINT[n - 1]} (#${n})`;
  }
  return `Error(${kind}, ${code})`;
}

function tx(contract: string, fn: string, args: xdr.ScVal[], auth?: unknown[]) {
  const op: any = new Contract(contract).call(fn, ...args);
  if (auth) op.body.invokeHostFunctionOp.auth = auth;
  return new TransactionBuilder(new Account(attacker.publicKey(), "0"), { fee: "100", networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(60).build();
}

/** The contract's own error. Anything else that went wrong is not a refusal. */
function refusal(error: string): string {
  if (!error.includes("HostError")) throw new Error(error);
  return error;
}

// Returns the refusal, or null if the call would go through. Throws if the network gave no verdict.
async function stellar(contract: string, fn: string, args: xdr.ScVal[]): Promise<string | null> {
  const rec = await server.simulateTransaction(tx(contract, fn, args), undefined, "record");
  // Record mode skips auth checks, so a later check can fail first. Report what a real
  // submission would hit: auth enforced, signed only by the attacker for its own call.
  if (rpc.Api.isSimulationError(rec)) {
    const call: any = new Contract(contract).call(fn, ...args);
    const self = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call.body.invokeHostFunctionOp.hostFunction.invokeContract),
        subInvocations: [],
      }),
    });
    const bare = await server.simulateTransaction(tx(contract, fn, args, [self]), undefined, "enforce");
    return refusal(rpc.Api.isSimulationError(bare) ? bare.error : rec.error);
  }
  // The attacker can only sign as itself: keep source-account entries, drop everyone else's.
  const own = (rec.result?.auth ?? []).filter((a) => a.credentials.type === "sorobanCredentialsSourceAccount");
  const enf = await server.simulateTransaction(tx(contract, fn, args, own), undefined, "enforce");
  if (rpc.Api.isSimulationError(enf)) return refusal(enf.error);
  return null;
}

async function evm(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (e: any) {
    if (e.revert?.name) return `revert ${e.revert.name}()`;
    throw e;
  }
}

// ---------- inputs ----------

const broadcaster = Buffer.alloc(32);
Buffer.from(D.evm.broadcaster.slice(2), "hex").copy(broadcaster, 12);
const lzNonce = BigInt(await read(endpoint, "inbound_nonce", [sv.addr(relayer), sv.u32(SOURCE_EID), sv.bytes(broadcaster)])) + 1n;
const [nextQueue] = (await read(relayer, "nonces", [sv.u32(LANES.PARAMETER)])) as [bigint, bigint];
const feeBody = encodeBody([{ target: pool, func: "set_new_fee", args: [sv.i128(1n), sv.i128(10_000_000_000n)] }]);
const envelope = Buffer.alloc(18);
envelope[0] = 1;
envelope[1] = LANES.PARAMETER;
envelope.writeBigUInt64BE(BigInt(nextQueue), 2);
envelope.writeBigUInt64BE(BigInt(now + 86_400), 10);
const message = Buffer.concat([envelope, feeBody]);
const origin = (sender: Buffer) => sv.struct({ nonce: sv.u64(lzNonce), sender: sv.bytes(sender), src_eid: sv.u32(SOURCE_EID) });
const deliver = (sender: Buffer) => [sv.addr(attacker.publicKey()), origin(sender), sv.bytes(Buffer.from(randomBytes(32))), sv.bytes(message), sv.bytes(Buffer.alloc(0)), sv.i128(0n)];

// An item that already ran, to try running it again.
let executed: [number, bigint] | null = null;
for (const lane of [LANES.OWNERSHIP, LANES.PARAMETER, LANES.EMERGENCY]) {
  const [, nextExec] = (await read(relayer, "nonces", [sv.u32(lane)])) as [bigint, bigint];
  for (let n = 0n; n < BigInt(nextExec) && !executed; n++) {
    const it = await read(relayer, "item", [sv.u32(lane), sv.u64(n)]);
    if (it && String(it.status) === "Executed") executed = [lane, n];
  }
}

const p = new ReadProvider(EVM_RPC);
const from = Wallet.createRandom().address;
// Minimal ABIs, so this runs from a fresh clone without compiling evm/.
const b = new EvmContract(D.evm.broadcaster, [
  "function broadcast(bytes body, uint64 ttl, uint128 gas) payable returns (bytes32)",
  "function resend(uint8 lane, uint64 n, bytes body, uint128 gas) payable returns (bytes32)",
  "function setPeer(uint32 eid, bytes32 peer)",
  "function setDelegate(address delegate)",
  "function transferOwnership(address newOwner)",
  "error NotAdmin()",
  "error NotSent()",
  "error OwnableUnauthorizedAccount(address account)",
], p);
const gov = new EvmContract(D.evm.parameterGovernor, [
  "function execute(address[] targets, uint256[] values, bytes[] calldatas, bytes32 descriptionHash) payable returns (uint256)",
  "function relay(address target, uint256 value, bytes data) payable",
  "function updateQuorumNumerator(uint256 newQuorumNumerator)",
  "error GovernorNonexistentProposal(uint256 proposalId)",
  "error GovernorOnlyExecutor(address account)",
], p);
const lz = new EvmContract(D.evm.endpoint, [
  "function defaultSendLibrary(uint32 eid) view returns (address)",
  "function setSendLibrary(address oapp, uint32 eid, address newLib)",
  "function setConfig(address oapp, address lib, tuple(uint32 eid, uint32 configType, bytes config)[] params)",
  "error LZ_Unauthorized()",
], p);
// A real library, so the endpoint reaches its authorization check.
const sendLib: string = await lz.defaultSendLibrary(40600);

// ---------- attempts ----------

const attempts: { attack: string; call: string; run: () => Promise<string | null> }[] = [
  { attack: "Take the Curve factory", call: "factory.commit_transfer_ownership(attacker)", run: () => stellar(factory, "commit_transfer_ownership", [sv.addr(attacker.publicKey()), sv.u64(now + 86_400)]) },
  { attack: "Change the pool fee directly", call: "pool.set_new_fee(1, 1e10)", run: () => stellar(pool, "set_new_fee", [sv.i128(1n), sv.i128(10_000_000_000n)]) },
  { attack: "Order the Agent directly", call: "agent.execute([pool.set_new_fee])", run: () => stellar(agent, "execute", [sv.vec([sv.struct({ args: sv.vec([sv.i128(1n), sv.i128(10_000_000_000n)]), func: sv.sym("set_new_fee"), target: sv.addr(pool) })])]) },
  { attack: "Deliver a message LayerZero never verified", call: "relayer.lz_receive(forged fee change)", run: () => stellar(relayer, "lz_receive", deliver(broadcaster)) },
  { attack: "Send as a different source contract", call: "relayer.lz_receive(sender = attacker)", run: () => stellar(relayer, "lz_receive", deliver(Buffer.from(randomBytes(32)))) },
  { attack: "Cancel a decision without the guardian key", call: "relayer.cancel(OWNERSHIP, 0)", run: () => stellar(relayer, "cancel", [sv.u32(LANES.OWNERSHIP), sv.u64(0n)]) },
  executed
    ? { attack: "Run an executed decision again", call: `relayer.execute(${executed[0]}, ${executed[1]})`, run: () => stellar(relayer, "execute", [sv.u32(executed![0]), sv.u64(executed![1])]) }
    : { attack: "Run a decision that was never sent", call: "relayer.execute(PARAMETER, 999)", run: () => stellar(relayer, "execute", [sv.u32(LANES.PARAMETER), sv.u64(999n)]) },
  { attack: "Point the Relayer at another sender", call: "relayer.set_peer(40231, attacker)", run: () => stellar(relayer, "set_peer", [sv.u32(SOURCE_EID), sv.bytes(Buffer.from(randomBytes(32))), sv.addr(attacker.publicKey())]) },
  { attack: "Change the Relayer's LayerZero config", call: "endpoint.set_config(relayer, ULN302, [])", run: () => stellar(endpoint, "set_config", [sv.addr(attacker.publicKey()), sv.addr(relayer), sv.addr(ULN302), sv.vec([])]) },
  { attack: "Skip a LayerZero message", call: "endpoint.skip(relayer, next nonce)", run: () => stellar(endpoint, "skip", [sv.addr(attacker.publicKey()), sv.addr(relayer), sv.u32(SOURCE_EID), sv.bytes(broadcaster), sv.u64(lzNonce)]) },
  { attack: "Erase a LayerZero message before delivery", call: "endpoint.nilify(relayer, next nonce)", run: () => stellar(endpoint, "nilify", [sv.addr(attacker.publicKey()), sv.addr(relayer), sv.u32(SOURCE_EID), sv.bytes(broadcaster), sv.u64(lzNonce), sv.none()]) },
  { attack: "Swap the Relayer's receive library", call: "endpoint.set_receive_library(relayer, 40231, attacker)", run: () => stellar(endpoint, "set_receive_library", [sv.addr(attacker.publicKey()), sv.addr(relayer), sv.u32(SOURCE_EID), sv.addr(attacker.publicKey()), sv.u64(0n)]) },
  { attack: "Become the Relayer's LayerZero delegate", call: "relayer.set_delegate(attacker)", run: () => stellar(relayer, "set_delegate", [sv.addr(attacker.publicKey()), sv.addr(attacker.publicKey())]) },
  { attack: "Claim ownership of the Relayer", call: "relayer.accept_ownership()", run: () => stellar(relayer, "accept_ownership", []) },
  { attack: "Grant yourself a role on the Relayer", call: "relayer.grant_role(attacker, ADMIN)", run: () => stellar(relayer, "grant_role", [sv.addr(attacker.publicKey()), sv.sym("ADMIN"), sv.addr(attacker.publicKey())]) },
  { attack: "Shorten the Relayer's storage lifetime", call: "relayer.set_ttl_configs(none, none)", run: () => stellar(relayer, "set_ttl_configs", [sv.none(), sv.none()]) },
  { attack: "Upgrade the Relayer's code", call: "relayer.upgrade(other wasm)", run: () => stellar(relayer, "upgrade", [sv.bytes(Buffer.alloc(32))]) },
  { attack: "Send a decision without a vote (Arbitrum Sepolia)", call: "broadcaster.broadcast(fee change)", run: () => evm(() => b.broadcast.staticCall(feeBody, 0, 200_000, { from })) },
  { attack: "Resend a decision with a different body", call: "broadcaster.resend(PARAMETER, 0, fee change)", run: () => evm(() => b.resend.staticCall(1, 0, feeBody, 200_000, { from })) },
  { attack: "Re-point the Broadcaster (Arbitrum Sepolia)", call: "broadcaster.setPeer(40600, attacker)", run: () => evm(() => b.setPeer.staticCall(40600, ZeroHash.replace(/0$/, "1"), { from })) },
  { attack: "Execute a proposal that was never made", call: "parameterGovernor.execute(...)", run: () => evm(() => gov.execute.staticCall([D.evm.broadcaster], [0], ["0x"], ZeroHash, { from })) },
  { attack: "Call through the Governor without a vote", call: "parameterGovernor.relay(broadcaster, broadcast)", run: () => evm(() => gov.relay.staticCall(D.evm.broadcaster, 0, b.interface.encodeFunctionData("broadcast", [feeBody, 0, 200_000]), { from })) },
  { attack: "Lower the Governor's quorum", call: "parameterGovernor.updateQuorumNumerator(1)", run: () => evm(() => gov.updateQuorumNumerator.staticCall(1, { from })) },
  { attack: "Take ownership of the Broadcaster", call: "broadcaster.transferOwnership(attacker)", run: () => evm(() => b.transferOwnership.staticCall(from, { from })) },
  { attack: "Become the Broadcaster's LayerZero delegate", call: "broadcaster.setDelegate(attacker)", run: () => evm(() => b.setDelegate.staticCall(from, { from })) },
  { attack: "Change the Broadcaster's send library", call: "endpoint.setSendLibrary(broadcaster, 40600, lib)", run: () => evm(() => lz.setSendLibrary.staticCall(D.evm.broadcaster, 40600, sendLib, { from })) },
  { attack: "Change the Broadcaster's DVN config", call: "endpoint.setConfig(broadcaster, lib, [])", run: () => evm(() => lz.setConfig.staticCall(D.evm.broadcaster, sendLib, [], { from })) },
];

// Control: a call that needs only the attacker's own signature must go through. If it does not,
// the refusals below would prove nothing.
const control = await stellar(D.curve.tokens[0].contract, "approve", [sv.addr(attacker.publicKey()), sv.addr(pool), sv.i128(0n), sv.u32(0)]);
if (control) throw new Error(`the control call was refused, so this run proves nothing: ${control.slice(0, 200)}`);

const ledger = await latestLedger();
console.log(`Writ challenge on Stellar testnet ledger ${ledger}, attacker ${attacker.publicKey()} (no keys from .env)\n`);
// Five at a time: quick, and gentle on the public RPCs.
const results: { attack: string; call: string; refused: boolean; error: string | null }[] = [];
let unanswered = 0;
for (let i = 0; i < attempts.length; i += 5) {
  const batch = attempts.slice(i, i + 5);
  const errors = await Promise.all(batch.map((a) => a.run().catch((e) => new Error(String(e?.shortMessage ?? e?.message ?? e).slice(0, 100)))));
  batch.forEach((a, j) => {
    const error = errors[j];
    if (error instanceof Error) {
      unanswered++;
      console.log(`no answer ${a.attack.padEnd(47)} ${error.message}`);
      return;
    }
    results.push({ attack: a.attack, call: a.call, refused: error !== null, error: error && explain(error) });
    console.log(`${error ? "refused " : "ALLOWED "} ${a.attack.padEnd(48)} ${error ? explain(error) : "went through"}`);
  });
}
const allowed = results.filter((r) => !r.refused).length;
console.log(`\n${results.length - allowed} of ${attempts.length} attempts refused.`);
if (unanswered) {
  console.log(`${unanswered} got no answer from the public RPC, which says nothing about the contracts. Run it again, or set STELLAR_RPC or EVM_RPC. Nothing was recorded.`);
  process.exit(1);
}

mkdirSync(join(ROOT, "evidence"), { recursive: true });
writeFileSync(
  join(ROOT, "evidence", "challenge.json"),
  JSON.stringify({ ranAt: new Date().toISOString(), stellarLedger: ledger, attacker: attacker.publicKey(), evmFrom: from, relayer, agent, broadcaster: D.evm.broadcaster, results }, null, 2) + "\n",
);
process.exit(allowed ? 1 : 0);
