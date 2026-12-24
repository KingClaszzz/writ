import "@nomicfoundation/hardhat-chai-matchers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { reset, setBalance } from "@nomicfoundation/hardhat-network-helpers";

// Runs only with FORK_RPC set to an Ethereum mainnet archive RPC, e.g.
//   FORK_RPC=https://eth.drpc.org npx hardhat test
// Shows Curve DAO's real Aragon Agents driving a Writ Broadcaster through LayerZero's real EndpointV2.
// Nothing is sent to mainnet: Hardhat forks the state locally.

const BLOCK = 26_690_000; // 2026-12-23 02:03:59 UTC

// Curve DAO, from docs.curve.finance (curvefi/docs, governance/overview.md) and the admins() of
// Curve's live XYZBroadcaster 0xDa00628311FD4f37bCA15b4fbc7F7cc1DDbfca57.
const OWNERSHIP_AGENT = "0x40907540d8a6C65c637785e8f8B742ae6b0b9968";
const PARAMETER_AGENT = "0x4EEb3bA4f221cA16ed4A0cC7254E2E32DF948c5f";
const EMERGENCY_ADMIN = "0x467947EE34aF926cF1DCac093870f613C96B1E0c"; // a Safe, not an Aragon Agent
const OWNERSHIP_VOTING = "0xE478de485ad2fe566d49342Cbd03E49ed7DB3356"; // holds EXECUTE_ROLE on the Ownership Agent
const PARAMETER_VOTING = "0xBCfF8B0b9419b9A88c44546519b1e909cF330399"; // holds EXECUTE_ROLE on the Parameter Agent

// LayerZero, from metadata.layerzero-api.com/v1/metadata/deployments (ethereum-mainnet, stellar-mainnet).
const ENDPOINT = "0x1a44076050125825900e736c501f859c50fE728c";
const SEND_ULN = "0xbB2Ea70C9E858123480642Cf96acbcCE1372dCe1";
const LZ_LABS_DVN = "0x589dEDbD617e0CBcB916A9223F4d1300c294236b";
const STELLAR_EID = 30600;

const GAS = 5_000_000n; // same executor budget as scripts/vote.ts
const DAY = 86_400n;
const body = "0x0000001000000001000000010000001100000001"; // opaque to the Broadcaster
const AGENT_ABI = ["function execute(address target, uint256 ethValue, bytes data)"];

// What a passed vote does: the Voting app calls Agent.execute(target, value, data).
async function vote(voting: string, agent: string, target: string, value: bigint, data: string) {
  await setBalance(voting, ethers.parseEther("1")); // gas for the impersonated call only
  const signer = await ethers.getImpersonatedSigner(voting);
  return new ethers.Contract(agent, AGENT_ABI, signer).execute(target, value, data);
}

(process.env.FORK_RPC ? describe : describe.skip)("Curve DAO on an Ethereum mainnet fork", function () {
  this.timeout(600_000);
  before(() => reset(process.env.FORK_RPC, BLOCK));
  after(() => reset());

  it("Curve's Agents broadcast to Stellar mainnet through LayerZero's real endpoint", async () => {
    const deployer = await ethers.getImpersonatedSigner(ethers.Wallet.createRandom().address);
    await setBalance(deployer.address, ethers.parseEther("1"));
    const endpoint = await ethers.getContractAt("ILayerZeroEndpointV2", ENDPOINT);
    expect(await endpoint.eid()).to.equal(30101);
    expect(await endpoint.isSupportedEid(STELLAR_EID)).to.equal(true);

    // The Ownership Agent owns the Broadcaster and is its LayerZero delegate.
    const b = await (await ethers.getContractFactory("Broadcaster", deployer)).deploy(
      ENDPOINT, OWNERSHIP_AGENT, STELLAR_EID, OWNERSHIP_AGENT, PARAMETER_AGENT, EMERGENCY_ADMIN,
    );
    expect(await b.owner()).to.equal(OWNERSHIP_AGENT);

    // Setup also goes through the Ownership vote: the peer, and the DVN. The default DVN for
    // Ethereum -> Stellar is LayerZero's DeadDVN, so quote() reverts until the OApp picks its own.
    const peer = ethers.zeroPadValue("0x1234", 32);
    await vote(OWNERSHIP_VOTING, OWNERSHIP_AGENT, await b.getAddress(), 0n, b.interface.encodeFunctionData("setPeer", [STELLAR_EID, peer]));
    await expect(b.quote(body, GAS)).to.be.revertedWith("Please set your OApp's DVNs and/or Executor");
    const uln = ethers.AbiCoder.defaultAbiCoder().encode(
      ["tuple(uint64,uint8,uint8,uint8,address[],address[])"],
      [[15, 1, 0, 0, [LZ_LABS_DVN], []]],
    );
    const setConfig = endpoint.interface.encodeFunctionData("setConfig", [await b.getAddress(), SEND_ULN, [[STELLAR_EID, 2, uln]]]); // 2 = ULN config
    await vote(OWNERSHIP_VOTING, OWNERSHIP_AGENT, ENDPOINT, 0n, setConfig);

    // Ownership vote -> Ownership Agent -> broadcast, paying the fee quoted by the real endpoint.
    const fee = await b.quote(body, GAS);
    expect(fee).to.be.greaterThan(0n);
    await setBalance(OWNERSHIP_AGENT, ethers.parseEther("1")); // the Agent pays the fee from its own balance
    const broadcast = b.interface.encodeFunctionData("broadcast", [body, 0, GAS]);
    const tx = await vote(OWNERSHIP_VOTING, OWNERSHIP_AGENT, await b.getAddress(), fee, broadcast);
    const rc = await tx.wait();
    const ts = BigInt((await ethers.provider.getBlock(rc!.blockNumber))!.timestamp);
    const sent = rc!.logs.map((l) => endpoint.interface.parseLog(l)).find((e) => e?.name === "PacketSent");
    expect(sent, "PacketSent").to.not.equal(undefined);
    // Packet v1: version 1 | nonce 8 | srcEid 4 | sender 32 | dstEid 4 | receiver 32 | guid 32 | message
    const packet = sent!.args.encodedPayload;
    expect(ethers.dataSlice(packet, 13, 45)).to.equal(ethers.zeroPadValue(await b.getAddress(), 32).toLowerCase());
    expect(ethers.dataSlice(packet, 45, 49)).to.equal(ethers.toBeHex(STELLAR_EID, 4));
    expect(ethers.dataSlice(packet, 49, 81)).to.equal(peer);
    const header = ethers.solidityPacked(["uint8", "uint8", "uint64", "uint64"], [1, 0, 0, ts + 7n * DAY]); // lane 0 = OWNERSHIP
    expect(ethers.dataSlice(packet, 113)).to.equal(header + body.slice(2));
    await expect(tx).to.emit(b, "Broadcast").withArgs(0, 0, ethers.dataSlice(packet, 81, 113), ts + 7n * DAY, ethers.keccak256(body), body);
    expect(await b.nonce(0)).to.equal(1);

    // Parameter vote -> Parameter Agent gets lane 1.
    await setBalance(PARAMETER_AGENT, ethers.parseEther("1"));
    const tx2 = await vote(PARAMETER_VOTING, PARAMETER_AGENT, await b.getAddress(), await b.quote(body, GAS), broadcast);
    await expect(tx2).to.emit(b, "Broadcast");
    expect(await b.nonce(1)).to.equal(1);

    // The Parameter vote cannot use the Ownership Agent (Aragon ACL), and anyone else is refused.
    await expect(vote(PARAMETER_VOTING, OWNERSHIP_AGENT, await b.getAddress(), 0n, broadcast)).to.be.revertedWith("APP_AUTH_FAILED");
    const stranger = await ethers.getImpersonatedSigner(ethers.Wallet.createRandom().address);
    await setBalance(stranger.address, ethers.parseEther("1"));
    await expect(b.connect(stranger).broadcast(body, 0, GAS, { value: fee })).to.be.revertedWithCustomError(b, "NotAdmin");
  });
});
