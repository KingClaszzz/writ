import "@nomicfoundation/hardhat-chai-matchers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const EID = 40600;
const GAS = 1_000_000n;
const BODIES = ["0x0a", "0x0b", "0x0c"];

async function deploy(fund = true) {
  const [owner, own, emg, relay] = await ethers.getSigners();
  const endpoint = await (await ethers.getContractFactory("MockEndpoint")).deploy();
  const next = await ethers.provider.getTransactionCount(owner.address);
  const ballotAt = ethers.getCreateAddress({ from: owner.address, nonce: next + 1 });
  const b = await (await ethers.getContractFactory("Broadcaster")).deploy(endpoint.target, owner.address, EID, own.address, ballotAt, emg.address);
  const ballot = (await (await ethers.getContractFactory("OpenBallot")).deploy(b.target, GAS, BODIES as any)).connect(relay) as any;
  expect(ballot.target).to.equal(ballotAt);
  await b.setPeer(EID, ethers.zeroPadValue("0x1234", 32));
  if (fund) await owner.sendTransaction({ to: ballot.target, value: ethers.parseEther("1") });
  const domain = { name: "Writ Open Ballot", version: "1", chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: ballot.target };
  const sign = (round: number, choice: number, who = ethers.Wallet.createRandom()) =>
    who.signTypedData(domain, { Ballot: [{ name: "round", type: "uint64" }, { name: "choice", type: "uint8" }] }, { round, choice });
  return { b, ballot, sign };
}

describe("OpenBallot", () => {
  it("sends the winning body on the PARAMETER lane, paid from its own balance", async () => {
    const { b, ballot, sign } = await deploy();
    await ballot.vote(0, 0, await sign(0, 0));
    await ballot.vote(0, 2, await sign(0, 2));
    await ballot.vote(0, 2, await sign(0, 2));
    await expect(ballot.close()).to.be.revertedWithCustomError(ballot, "StillOpen");
    await time.increase(31);
    await expect(ballot.close()).to.emit(ballot, "Closed").and.to.emit(b, "Broadcast");
    expect(await b.bodyHash(1, 0)).to.equal(ethers.keccak256(BODIES[2]));
    expect(await b.nonce(1)).to.equal(await ballot.round());
  });

  it("counts one ballot per address, and only for the open round", async () => {
    const { ballot, sign } = await deploy();
    const who = ethers.Wallet.createRandom();
    await ballot.vote(0, 1, await sign(0, 1, who));
    await expect(ballot.vote(0, 2, await sign(0, 2, who))).to.be.revertedWithCustomError(ballot, "AlreadyVoted");
    await expect(ballot.vote(1, 1, await sign(1, 1))).to.be.revertedWithCustomError(ballot, "WrongRound");
    await expect(ballot.vote(0, 3, await sign(0, 3))).to.be.revertedWithCustomError(ballot, "BadChoice");
    await time.increase(31);
    await expect(ballot.vote(0, 1, await sign(0, 1))).to.be.revertedWithCustomError(ballot, "RoundOver");
    expect(await ballot.tally(0)).to.deep.equal([0n, 1n, 0n]);
  });

  it("a signature altered by the relay counts for a different address, not for the signer", async () => {
    const { ballot, sign } = await deploy();
    const who = ethers.Wallet.createRandom();
    await ballot.vote(0, 0, await sign(0, 1, who));
    expect(await ballot.voted(0, who.address)).to.equal(false);
  });

  it("pauses between rounds and cannot close a round nobody opened", async () => {
    const { ballot, sign } = await deploy();
    await expect(ballot.close()).to.be.revertedWithCustomError(ballot, "StillOpen");
    await ballot.vote(0, 0, await sign(0, 0));
    await time.increase(31);
    await ballot.close();
    await expect(ballot.vote(1, 0, await sign(1, 0))).to.be.revertedWithCustomError(ballot, "NotOpenYet");
    await time.increase(121);
    await ballot.vote(1, 0, await sign(1, 0));
  });

  it("opens the next round at once when the last one was left unclosed", async () => {
    const { ballot, sign } = await deploy();
    await ballot.vote(0, 0, await sign(0, 0));
    await time.increase(3600);
    await ballot.close();
    await ballot.vote(1, 0, await sign(1, 0));
  });

  it("caps a round at 40 ballots", async () => {
    const { ballot, sign } = await deploy();
    // Automine moves the clock a second per block, so the whole round has to fit in a few blocks.
    const sigs = await Promise.all(Array.from({ length: 41 }, () => sign(0, 1)));
    await ethers.provider.send("evm_setAutomine", [false]);
    const txs = [];
    for (const s of sigs) txs.push(await ballot.vote(0, 1, s, { gasLimit: 200_000 }));
    await ethers.provider.send("evm_mine", []);
    await ethers.provider.send("evm_setAutomine", [true]);
    expect((await ethers.provider.getTransactionReceipt(txs[39].hash))!.status).to.equal(1);
    expect((await ethers.provider.getTransactionReceipt(txs[40].hash))!.status).to.equal(0);
  });

  it("keeps the round when it cannot pay LayerZero", async () => {
    const { ballot, sign } = await deploy(false);
    await ballot.vote(0, 1, await sign(0, 1));
    await time.increase(31);
    await expect(ballot.close()).to.be.revertedWithCustomError(ballot, "NotFunded");
    expect(await ballot.round()).to.equal(0);
  });
});
