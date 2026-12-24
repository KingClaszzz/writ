// Step one of the handover, done by the current admin: Curve's testnet 3-of-5 multisig
// proposes the Writ Agent as the new factory admin. Three of the five keys sign.
// Step two is an OWNERSHIP vote on Arbitrum Sepolia: npm run vote -- accept-ownership
import { key, invoke, read, sv, log, deployments, saveDeployments } from "./lib.ts";

const D = deployments();
const admin = D.curve.admin;
const signers = [1, 2, 3].map((i) => key(`CURVE_SIGNER_${i}`));
const deadline = Math.floor(Date.now() / 1000) + 3 * 86_400; // exclusive, unix seconds

const r = await invoke(admin, D.curve.factory, "commit_transfer_ownership", [sv.addr(D.writ.agent), sv.u64(deadline)], signers);
saveDeployments({ curve: { ...D.curve, commitTx: r.hash, commitDeadline: deadline } });
log("multisig committed the Agent as future admin", r.hash);
log("future_admin:", await read(D.curve.factory, "future_admin"));
