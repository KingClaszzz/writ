// Delivers an Arbitrum Sepolia -> Stellar message yourself, for when the LayerZero executor has not.
// Delivery on Stellar is permissionless: once the DVN has attested, anyone can commit the
// verification on ULN302 and call Relayer.lz_receive as the executor. Same approach as
// scripts/execute-stellar.ts in kaankacar/stellar-layerzero-demos (MIT).
//
//   npm run deliver -- <arbitrum sepolia tx hash of the Broadcaster call> [--open]
//
// --open delivers to the open demo's Relayer (deployments.open) instead of the main one.
import { Interface, keccak256, concat, getBytes } from "ethers";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { key, invoke, read, sv, log, deployments, ROOT } from "./lib.ts";
import { evmWallet } from "./evm.ts";

const ULN302 = "CCMLPCAWCPIIMXOHJJKU3NZLOFTT2O6QTB2UUFPN6SEHLK35QRHVKKMB"; // LayerZero registry, stellar-testnet receiveUln302
const endpointEvents = new Interface(["event PacketSent(bytes encodedPayload, bytes options, address sendLibrary)"]);

const txHash = process.argv[2];
if (!txHash) throw new Error("usage: npm run deliver -- <arbitrum sepolia tx hash>");
const D = deployments();
const relayer: string = process.argv.includes("--open") ? D.open.relayer : D.writ.relayer;
const me = key("STELLAR_DEPLOYER");
const receipt = await evmWallet().provider!.getTransactionReceipt(txHash);
if (!receipt) throw new Error("transaction not found on Arbitrum Sepolia");
const sent = receipt.logs.map((l) => { try { return endpointEvents.parseLog(l); } catch { return null; } }).find((e) => e?.name === "PacketSent");
if (!sent) throw new Error("no PacketSent event in that transaction");

// Packet v1: version(1) nonce(8) srcEid(4) sender(32) dstEid(4) receiver(32) | guid(32) message
const p = getBytes(sent.args.encodedPayload);
const header = Buffer.from(p.slice(0, 81));
const nonce = Buffer.from(p.slice(1, 9)).readBigUInt64BE();
const srcEid = Buffer.from(p.slice(9, 13)).readUInt32BE();
const sender = Buffer.from(p.slice(13, 45));
const guid = Buffer.from(p.slice(81, 113));
const message = Buffer.from(p.slice(113));
const payloadHash = Buffer.from(getBytes(keccak256(concat([guid, message]))));
log(`packet nonce ${nonce} from eid ${srcEid}, guid 0x${guid.toString("hex")}`);

const inbound = await read(D.writ.endpoint, "inbound_payload_hash", [sv.addr(relayer), sv.u32(srcEid), sv.bytes(sender), sv.u64(nonce)]);
if (!inbound) {
  const ok = await read(ULN302, "verifiable", [sv.bytes(header), sv.bytes(payloadHash)]);
  if (!ok) {
    log("the DVN has not attested yet, or the message was already delivered; try again later");
    process.exit(2);
  }
  const c = await invoke(me, ULN302, "commit_verification", [sv.bytes(header), sv.bytes(payloadHash)]);
  log("commit_verification", c.hash);
}
const origin = sv.struct({ nonce: sv.u64(nonce), sender: sv.bytes(sender), src_eid: sv.u32(srcEid) });
const r = await invoke(me, relayer, "lz_receive", [sv.addr(me.publicKey()), origin, sv.bytes(guid), sv.bytes(message), sv.bytes(Buffer.alloc(0)), sv.i128(0)]);
log("lz_receive", r.hash);

// If vote.ts is waiting on this message, record that it was delivered by hand, not by the executor.
const PENDING = join(ROOT, "evidence", "pending.json");
if (existsSync(PENDING)) {
  const run = JSON.parse(readFileSync(PENDING, "utf8"));
  if (run.evm?.executeTx?.toLowerCase() === txHash.toLowerCase()) {
    run.lz = { ...run.lz, deliveredBy: "npm run deliver", deliverTx: r.hash };
    writeFileSync(PENDING, JSON.stringify(run, null, 2) + "\n");
    log("recorded the delivery in evidence/pending.json; finish with npm run vote -- resume");
  }
}
