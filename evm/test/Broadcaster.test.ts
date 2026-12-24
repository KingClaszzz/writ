import "@nomicfoundation/hardhat-chai-matchers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { mine, time } from "@nomicfoundation/hardhat-network-helpers";

const STELLAR_EID = 40600;
const GAS = 1_000_000n;
const FEE = ethers.parseEther("0.0001");
const DAY = 86_400n;
const body = "0x0000001000000001000000010000001100000001"; // opaque to the Broadcaster

async function deploy() {
  const [owner, own, par, emg, stranger] = await ethers.getSigners();
  const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
  const b = await (await ethers.getContractFactory("Broadcaster")).deploy(
    endpoint.target, owner.address, STELLAR_EID, own.address, par.address, emg.address,
  );
  await b.setPeer(STELLAR_EID, ethers.zeroPadValue("0x1234", 32));
  return { b, endpoint, owner, own, par, emg, stranger };
}

function header(lane: number, nonce: bigint, deadline: bigint) {
  return ethers.solidityPacked(["uint8", "uint8", "uint64", "uint64"], [1, lane, nonce, deadline]);
}

describe("Broadcaster", () => {
  it("takes the lane from msg.sender and encodes the header", async () => {
    const { b, endpoint, par } = await deploy();
    const tx = await b.connect(par).broadcast(body, 0, GAS, { value: FEE });
    const ts = BigInt((await ethers.provider.getBlock(tx.blockNumber!))!.timestamp);
    const last = await endpoint.last();
    expect(last.dstEid).to.equal(STELLAR_EID);
    expect(last.message).to.equal(header(1, 0n, ts + 7n * DAY) + body.slice(2));
    expect(await b.nonce(1)).to.equal(1);
    expect(await b.bodyHash(1, 0)).to.equal(ethers.keccak256(body));
    await expect(tx).to.emit(b, "Broadcast");
  });

  it("keeps one nonce sequence per lane", async () => {
    const { b, own, par, emg } = await deploy();
    await b.connect(par).broadcast(body, 0, GAS, { value: FEE });
    await b.connect(par).broadcast(body, 0, GAS, { value: FEE });
    await b.connect(emg).broadcast(body, 0, GAS, { value: FEE });
    expect(await b.nonce(0)).to.equal(0);
    expect(await b.nonce(1)).to.equal(2);
    expect(await b.nonce(2)).to.equal(1);
    await b.connect(own).broadcast(body, 0, GAS, { value: FEE });
    expect(await b.nonce(0)).to.equal(1);
  });

  it("refuses anyone who is not one of the three admins, including the owner", async () => {
    const { b, owner, stranger } = await deploy();
    await expect(b.connect(stranger).broadcast(body, 0, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "NotAdmin");
    await expect(b.connect(owner).broadcast(body, 0, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "NotAdmin");
  });

  it("enforces Curve's TTL bounds per lane", async () => {
    const { b, par, emg } = await deploy();
    await expect(b.connect(par).broadcast(body, DAY - 1n, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "BadTtl");
    await expect(b.connect(par).broadcast(body, 21n * DAY + 1n, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "BadTtl");
    await expect(b.connect(emg).broadcast(body, 7n * DAY + 1n, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "BadTtl");
    const tx = await b.connect(emg).broadcast(body, 0, GAS, { value: FEE });
    const ts = BigInt((await ethers.provider.getBlock(tx.blockNumber!))!.timestamp);
    expect(await b.deadline(2, 0)).to.equal(ts + DAY);
  });

  it("refuses empty or oversized bodies and out-of-range gas", async () => {
    const { b, par } = await deploy();
    await expect(b.connect(par).broadcast("0x", 0, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "BadBody");
    const big = "0x" + "00".repeat(8193);
    await expect(b.connect(par).broadcast(big, 0, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "BadBody");
    await expect(b.connect(par).broadcast(body, 0, 99_999, { value: FEE })).to.be.revertedWithCustomError(b, "BadGas");
  });

  it("rejects three admins that are not distinct", async () => {
    const [owner, a, c] = await ethers.getSigners();
    const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
    const F = await ethers.getContractFactory("Broadcaster");
    await expect(F.deploy(endpoint.target, owner.address, STELLAR_EID, a.address, a.address, c.address)).to.be.revertedWithCustomError(F, "SameAdmin");
    await expect(F.deploy(endpoint.target, owner.address, STELLAR_EID, a.address, c.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "NotAdmin");
  });

  it("refunds what was paid above the fee", async () => {
    const { b, par } = await deploy();
    const before = await ethers.provider.getBalance(par.address);
    const tx = await b.connect(par).broadcast(body, 0, GAS, { value: FEE * 3n });
    const rc = await tx.wait();
    const spent = before - (await ethers.provider.getBalance(par.address));
    expect(spent).to.equal(FEE + rc!.gasUsed * rc!.gasPrice);
  });
});

describe("WritGovernor -> Broadcaster", () => {
  it("only a passed vote reaches the Broadcaster", async () => {
    const [deployer, emg, voter] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("VoteToken")).deploy(voter.address, ethers.parseEther("1000"));
    await token.connect(voter).delegate(voter.address);
    const G = await ethers.getContractFactory("WritGovernor");
    const own = await G.deploy("Writ Ownership Vote", token.target, 1, 10, 30, 20);
    const par = await G.deploy("Writ Parameter Vote", token.target, 1, 10, 15, 20);
    const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
    const b = await (await ethers.getContractFactory("Broadcaster")).deploy(
      endpoint.target, deployer.address, STELLAR_EID, own.target, par.target, emg.address,
    );
    await b.setPeer(STELLAR_EID, ethers.zeroPadValue("0x1234", 32));

    const data = b.interface.encodeFunctionData("broadcast", [body, 0, GAS]);
    const desc = "Set pool fee";
    await par.connect(voter).propose([b.target], [FEE * 2n], [data], desc);
    const id = await par.hashProposal([b.target], [FEE * 2n], [data], ethers.id(desc));
    await mine(2);
    await par.connect(voter).castVote(id, 1);
    await mine(11);
    await par.execute([b.target], [FEE * 2n], [data], ethers.id(desc), { value: FEE * 2n });

    expect(await endpoint.sent()).to.equal(1);
    expect((await endpoint.last()).message.slice(0, 6)).to.equal("0x0101"); // version 1, PARAMETER lane
    expect(await b.nonce(1)).to.equal(1);
    await time.increase(1);
  });

  it("a passed proposal expires if nobody executes it in time", async () => {
    const [deployer, emg, voter] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("VoteToken")).deploy(voter.address, ethers.parseEther("1000"));
    await token.connect(voter).delegate(voter.address);
    const par = await (await ethers.getContractFactory("WritGovernor")).deploy("Writ Parameter Vote", token.target, 1, 10, 15, 20);
    const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
    const b = await (await ethers.getContractFactory("Broadcaster")).deploy(
      endpoint.target, deployer.address, STELLAR_EID, emg.address, par.target, voter.address,
    );
    await b.setPeer(STELLAR_EID, ethers.zeroPadValue("0x1234", 32));
    const data = b.interface.encodeFunctionData("broadcast", [body, 0, GAS]);
    const desc = "Old fee";
    await par.connect(voter).propose([b.target], [FEE * 2n], [data], desc);
    const id = await par.hashProposal([b.target], [FEE * 2n], [data], ethers.id(desc));
    await mine(2);
    await par.connect(voter).castVote(id, 1);
    await mine(11);
    expect(await par.state(id)).to.equal(4); // Succeeded
    await mine(21);
    expect(await par.state(id)).to.equal(6); // Expired
    await expect(par.execute([b.target], [FEE * 2n], [data], ethers.id(desc), { value: FEE * 2n }))
      .to.be.revertedWithCustomError(par, "GovernorUnexpectedProposalState");
    expect(await endpoint.sent()).to.equal(0);
  });

  it("an older passed proposal cannot run after a newer one", async () => {
    const [deployer, emg, voter, own] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("VoteToken")).deploy(voter.address, ethers.parseEther("1000"));
    await token.connect(voter).delegate(voter.address);
    const par = await (await ethers.getContractFactory("WritGovernor")).deploy("Writ Parameter Vote", token.target, 1, 10, 15, 20);
    const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
    const b = await (await ethers.getContractFactory("Broadcaster")).deploy(
      endpoint.target, deployer.address, STELLAR_EID, own.address, par.target, emg.address,
    );
    await b.setPeer(STELLAR_EID, ethers.zeroPadValue("0x1234", 32));
    const data = b.interface.encodeFunctionData("broadcast", [body, 0, GAS]);
    const ids = [];
    for (const desc of ["Fee A", "Fee B"]) {
      await par.connect(voter).propose([b.target], [FEE * 2n], [data], desc);
      ids.push(await par.hashProposal([b.target], [FEE * 2n], [data], ethers.id(desc)));
    }
    await mine(2);
    for (const id of ids) await par.connect(voter).castVote(id, 1);
    await mine(11);
    await par.execute([b.target], [FEE * 2n], [data], ethers.id("Fee B"), { value: FEE * 2n });
    await expect(par.execute([b.target], [FEE * 2n], [data], ethers.id("Fee A"), { value: FEE * 2n }))
      .to.be.revertedWithCustomError(par, "OlderThanLastExecuted");
    expect(await endpoint.sent()).to.equal(1);
  });
});

describe("Broadcaster.resend", () => {
  it("sends the same bytes again, and only for a message that was sent", async () => {
    const { b, endpoint, par, stranger } = await deploy();
    await b.connect(par).broadcast(body, 0, GAS, { value: FEE });
    const first = (await endpoint.last()).message;
    await b.connect(stranger).resend(1, 0, body, GAS, { value: FEE });
    expect((await endpoint.last()).message).to.equal(first);
    expect(await endpoint.sent()).to.equal(2);
    expect(await b.nonce(1)).to.equal(1);
    await expect(b.connect(stranger).resend(1, 1, body, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "NotSent");
    await expect(b.connect(stranger).resend(1, 0, "0x00", GAS, { value: FEE })).to.be.revertedWithCustomError(b, "NotSent");
    await expect(b.connect(stranger).resend(3, 0, body, GAS, { value: FEE })).to.be.revertedWithCustomError(b, "NotSent");
  });
});
