// Deploys the EVM side on Arbitrum Sepolia: a test voting token, two OpenZeppelin Governors
// (OWNERSHIP and PARAMETER lanes) and the Broadcaster (LayerZero OApp).
//   npm run deploy:evm             deploy and point the Broadcaster at the Stellar Relayer
//   npm run deploy:evm -- handover give the Broadcaster's LayerZero owner and delegate roles to
//                                  the OWNERSHIP Governor, so only a vote can change the peer
import { ContractFactory, Wallet, Contract, parseEther, formatEther } from "ethers";
import { StrKey } from "@stellar/stellar-sdk";
import { STELLAR_EID, SOURCE_EID, log, deployments, saveDeployments } from "./lib.ts";
import { artifact, evmWallet } from "./evm.ts";

const REGISTRY = "https://metadata.layerzero-api.com/v1/metadata/deployments";

async function evmEndpoint(): Promise<string> {
  const r = await (await fetch(REGISTRY)).json();
  const d = r["arbsep-testnet"]?.deployments?.find((x: any) => String(x.eid) === String(SOURCE_EID));
  if (!d?.endpointV2?.address) throw new Error("arbitrum sepolia endpoint not found in the LayerZero registry");
  return d.endpointV2.address;
}

async function deployContract(w: Wallet, name: string, args: unknown[]) {
  const { abi, bytecode } = artifact(name);
  const c = await new ContractFactory(abi, bytecode, w).deploy(...args);
  const rc = await c.deploymentTransaction()!.wait();
  log(name, await c.getAddress(), rc!.hash);
  return { address: await c.getAddress(), tx: rc!.hash };
}

const w = evmWallet();
const all = deployments();
const relayer = all.writ?.relayer;
if (!relayer) throw new Error("deploy the Stellar side first (npm run deploy:stellar)");
const e = all.evm ?? {};
const save = (patch: Record<string, unknown>) => {
  Object.assign(e, patch);
  saveDeployments({ evm: e });
};

if (process.argv[2] === "handover") {
  const b = new Contract(e.broadcaster, artifact("Broadcaster").abi, w);
  const t1 = await (await b.setDelegate(e.ownershipGovernor)).wait();
  const t2 = await (await b.transferOwnership(e.ownershipGovernor)).wait();
  save({ handoverDelegateTx: t1.hash, handoverOwnerTx: t2.hash });
  log("Broadcaster owner:", await b.owner());
  process.exit(0);
}

const bal = await w.provider!.getBalance(w.address);
log("deployer", w.address, formatEther(bal), "ETH");
if (bal < parseEther("0.005")) throw new Error("fund the deployer with Arbitrum Sepolia ETH first");
const endpoint = await evmEndpoint();
log("LayerZero endpoint (registry):", endpoint);

if (!e.token) {
  const t = await deployContract(w, "VoteToken", [w.address, parseEther("1000000")]);
  const token = new Contract(t.address, artifact("VoteToken").abi, w);
  const d = await (await token.delegate(w.address)).wait();
  save({ token: t.address, tokenTx: t.tx, delegateVotesTx: d.hash });
}
// Voting delay 1 block, voting period in blocks. The token's clock is block.number, which on
// Arbitrum follows the Ethereum (L1) block number, about 12 s per block. A passed proposal can be
// executed for 7200 blocks (about a day) after the vote ends, then it expires.
if (!e.ownershipGovernor) {
  const g = await deployContract(w, "WritGovernor", ["Writ Ownership Vote", e.token, 1, 15, 30, 7200]);
  save({ ownershipGovernor: g.address, ownershipGovernorTx: g.tx });
}
if (!e.parameterGovernor) {
  const g = await deployContract(w, "WritGovernor", ["Writ Parameter Vote", e.token, 1, 10, 15, 7200]);
  save({ parameterGovernor: g.address, parameterGovernorTx: g.tx });
}
if (!e.broadcaster) {
  // EMERGENCY is the deployer key on testnet. In production it would be an emergency multisig.
  const b = await deployContract(w, "Broadcaster", [endpoint, w.address, STELLAR_EID, e.ownershipGovernor, e.parameterGovernor, w.address]);
  save({ broadcaster: b.address, broadcasterTx: b.tx, emergencyAdmin: w.address, endpoint });
}
const b = new Contract(e.broadcaster, artifact("Broadcaster").abi, w);
const peer = "0x" + Buffer.from(StrKey.decodeContract(relayer)).toString("hex");
if ((await b.peers(STELLAR_EID)) !== peer) {
  const r = await (await b.setPeer(STELLAR_EID, peer)).wait();
  save({ peer, peerTx: r.hash });
}
log("Broadcaster peer for Stellar:", await b.peers(STELLAR_EID));
