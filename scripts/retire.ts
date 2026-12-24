// Keeps the current Writ deployment (Agent, Relayer, Governors, Broadcaster) as `previous`, so a
// new one can be deployed next to it with npm run deploy:stellar, deploy:evm and deploy:stellar -- peer.
// An older `previous` moves to `history`. The vote token stays: both deployments count the same votes.
// The Curve factory admin then moves from the old Agent to the new one by two votes:
//   npm run vote -- move-admin <new agent> --previous   old path: commit_transfer_ownership
//   npm run vote -- accept-ownership                    new path: accept_transfer_ownership
import { deployments, saveDeployments, log } from "./lib.ts";

const D = deployments();
if (!D.writ?.relayer || !D.evm?.broadcaster) throw new Error("no current deployment to retire");
const { chain, eid, token, tokenTx, delegateVotesTx, emergencyAdmin, endpoint, ...old } = D.evm;
const { peer, peerTx, ...rest } = old;
saveDeployments({
  history: [...(D.history ?? []), ...(D.previous ? [D.previous] : [])],
  previous: { ...D.writ, chain, ...rest, broadcasterPeer: peer, broadcasterPeerTx: peerTx },
  writ: {},
  evm: { chain, eid, token, tokenTx, delegateVotesTx, emergencyAdmin, endpoint },
});
log("kept as previous:", D.writ.relayer, D.evm.broadcaster);
