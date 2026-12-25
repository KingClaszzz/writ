# Writ

Writ makes a DAO vote on an EVM chain the admin of a contract on Stellar.

[![Watch the demo video (2:31): a vote on Arbitrum changes the fee of a Curve pool on Stellar testnet from 0.04% to 0.10%.](docs/img/demo.png)](https://youtu.be/6Fl6CN9OmhU)

<sub>One real vote on testnet, cast by us, from the click to the changed fee. The wait is sped up where the screen says so. The narration is an AI clone of the author's own voice.</sub>

[![ci](https://github.com/KingClaszzz/writ/actions/workflows/ci.yml/badge.svg)](https://github.com/KingClaszzz/writ/actions/workflows/ci.yml)

[Vote on the live page](https://writ-web.vercel.app) · [Dashboard](https://writ-web.vercel.app/#/app) · [Design](docs/DESIGN.md) · [Security review](docs/REVIEW.md) · [Testnet runs](docs/TESTNET.md) · [For the judges](#for-the-judges)

- **Problem.** Some DAOs vote on Ethereum or Arbitrum, but the vote stops there. On Stellar, a few people with keys decide instead. On Stellar mainnet, any three of five keys can change the fee on every Curve pool.
- **What Writ does.** It carries a passed vote to Stellar over LayerZero V2, holds it for a fixed delay, then runs it as the contract's admin. A guardian can stop a vote during the delay but cannot start one.
- **Status.** Testnet only. Writ is the admin of a Curve factory and pool there, both running Curve's own mainnet code. Writ is not affiliated with Curve.

## How to run

You need Node.js 22. No keys, no funds.

```
git clone https://github.com/KingClaszzz/writ.git
cd writ
npm install
npm run status      # 24 checks of the live deployment on Stellar testnet and Arbitrum Sepolia
npm run challenge   # 27 attempts to take control from a new account with no keys; all must fail
npm run web         # the open vote and the dashboard on http://localhost:5173, read live from testnet
```

`npm run web` starts the demo. `npm run status` prints one line per check and exits with code 1 if any fails (shortened here):

```
Writ on Stellar testnet, read at ledger 6433295

ok    Agent obeys the Relayer
ok    Relayer has no LayerZero owner (no key can change its peer)
ok    Guardian cannot skip a LayerZero nonce that was not sent  (NothingToSkip (#118))
ok    Curve factory admin is the Writ Agent
ok    Relayer code on testnet is contracts/wasm/writ_relayer.wasm
```

Tests, environment variables and the repo layout are under [Development](#development).

## How it works

![Diagram: a vote on Arbitrum Sepolia calls the Broadcaster, LayerZero carries the message to the Relayer on Stellar, and the Agent changes the Curve pool. The guardian can stop it and anyone can run it after the delay.](docs/img/how-it-works.png)

The same path as calls:

```
Arbitrum Sepolia (EID 40231)
  Governor.execute(proposal)
    Broadcaster.broadcast(body, ttl, gas)     lane = laneOf(msg.sender), nonce = next on that lane
      EndpointV2.send(...)                    LayerZero V2, to EID 40600

Stellar testnet (EID 40600)
  Relayer.lz_receive(...)                     peer, nonce order, deadline, scope of every call
    stored as Queued                          eta = now + delay(lane)
  Relayer.cancel(lane, nonce)                 guardian only, before the eta
  Relayer.execute(lane, nonce)                anyone, from the eta to the deadline
    Agent.execute(calls)                      requires the Relayer's auth
      pool.set_new_fee(fee, multiplier)       passes admin.require_auth(): the Agent is the direct caller
```

The message is a fixed 18-byte header and a body that the EVM side never parses:

```
byte 0       version, 1
byte 1       lane: 0 OWNERSHIP, 1 PARAMETER, 2 EMERGENCY
bytes 2-9    nonce, big-endian u64, one sequence per lane
bytes 10-17  deadline, big-endian u64, unix seconds
bytes 18-    XDR of Vec<Call { target: Address, func: Symbol, args: Vec<Val> }>
```

A body holds at most 8 calls and 8192 bytes. Both chains store `keccak256(body)` for each lane and nonce, so you can match the two records without trusting an indexer.

### Contracts

| Contract | Function | Who can call it |
|---|---|---|
| [Broadcaster](evm/contracts/Broadcaster.sol) (Solidity, LayerZero OApp) | `broadcast(body, ttl, gas)` | its three admins, one per lane |
| | `resend(lane, nonce, body, gas)` | anyone, with the exact body that was sent before |
| [Relayer](contracts/relayer/src/lib.rs) (Soroban, LayerZero OApp) | `lz_receive(...)` | anyone, with a message LayerZero has verified. Normally LayerZero's executor |
| | `execute(lane, nonce)` | anyone, from the eta to the deadline |
| | `cancel(lane, nonce)` | the guardian, before the eta |
| | `skip(src_eid, nonce)` | the guardian, for a message that is stuck in LayerZero |
| | `expire(lane, nonce)`, `advance(lane)` | anyone, to clear a lane after a deadline |
| | `item`, `nonces`, `delay`, `allowed`, `agent`, `guardian` | anyone, read only |
| [Agent](contracts/agent/src/lib.rs) (Soroban) | `execute(calls)` | the Relayer |

### Rules the contracts enforce

| Lane | Sent by | Delay on testnet | May call |
|---|---|---|---|
| OWNERSHIP | a vote on the OWNERSHIP Governor | 15 min | 9 admin functions on the factory and pool |
| PARAMETER | a vote on the PARAMETER Governor | 5 min | `set_new_fee`, `ramp_a`, `stop_ramp_a` on the pool |
| EMERGENCY | one key, no vote | none | `stop_ramp_a` on the pool |

The three lanes are the ones Curve uses on its EVM chains. The delays are minutes so that a demo fits in one sitting; a real deployment would use days.

- **The sender cannot pick its lane.** The Broadcaster reads it from `msg.sender`.
- **Order holds.** Each lane runs its messages in nonce order. On the EVM side, a passed proposal expires after about a day, and one made before the last executed proposal can no longer run.
- **Scope is a table, fixed at deploy.** Each entry is a lane, a contract and a function. A message with any other call is stored as `Rejected` with a reason code, and the lane moves on. So does one whose body does not decode.
- **A failed call changes nothing.** The transaction reverts and the message stays queued until its deadline, so nobody can burn a vote by running it at a bad moment.
- **The guardian can only stop things.** It can skip a LayerZero nonce only while a later one is already verified, and anyone can send the skipped message again.
- **There are no setters.** Delays, scopes and guardian are set in the constructor. The Relayer's LayerZero owner is renounced.

Errors are `WritError` codes 101 to 118. Every check is in [docs/DESIGN.md](docs/DESIGN.md), with a table of [every privileged role](docs/DESIGN.md#every-privileged-role), who holds it and what limits it.

## Use it for your own contract

Writ can govern a Soroban contract if:

- its admin is an address, and it checks that address with `require_auth`;
- the admin can be moved to a contract;
- the admin function does not need the admin's auth again deeper in the call, because the Agent only authorizes the call it makes itself.

We have only tried it with Curve's factory and pool. [`scripts/open.ts`](scripts/open.ts) is a complete deployment in one file: it deploys a second Writ from the same wasm, moves an admin to it and drops the operator's roles. This is the part to change:

```ts
const DELAYS = [60, 60, 0]; // seconds for OWNERSHIP, PARAMETER, EMERGENCY

const scopes = [
  { lane: LANES.OWNERSHIP, target: factory, func: "accept_transfer_ownership" },
  { lane: LANES.PARAMETER, target: pool, func: "set_new_fee" },
];
```

A proposal then carries the Soroban call, as in [`scripts/vote.ts`](scripts/vote.ts):

```ts
const body = encodeBody([{ target: pool, func: "set_new_fee", args: [sv.i128(fee), sv.i128(multiplier)] }]);
const value = await broadcaster.quote(body, GAS);
const data = broadcaster.interface.encodeFunctionData("broadcast", [body, ttl, GAS]);
await governor.propose([broadcasterAddress], [value], [data], description);
```

You also choose the guardian and the three Broadcaster admins, which can be a Governor, an Aragon Agent or a Safe. A real deployment should pin at least two DVNs before it drops the owner role ([Limits](#limits)).

## The open vote

<p align="center"><img src="docs/img/vote.gif" width="520" alt="The vote card on the live page. A visitor picks 0.10%, the ballot is counted on Arbitrum Sepolia, the result arrives on Stellar, and the pool fee goes from 0.04% to 0.10%."></p>
<p align="center"><sub>A real vote on testnet, cast by us. The waits are cut; the clock shows the time since the click.</sub></p>

The [live page](https://writ-web.vercel.app) has a second Writ with its own Curve factory and pool, where anyone can vote without a wallet:

1. The browser tab makes a one-time key and signs a ballot (EIP-712).
2. [`api/ballot.ts`](api/ballot.ts) puts it on Arbitrum Sepolia and pays the gas. It has no other power, and anyone can call [`OpenBallot`](evm/contracts/OpenBallot.sol) directly.
3. The round closes 30 seconds after its first ballot, and the contract sends the winning fee to Stellar.
4. The Relayer holds it for 60 seconds. Then the voter's tab runs it with an account that friendbot funded.

Nobody owns its Relayer or its Broadcaster, and `npm run status` checks that. It is not a fair election: keys are free, so one person can cast many ballots.

Rounds 1 to 31 are not a sign of outside use. We cast them to test it, apart from round 17, which we did not log. Round 30 is the vote in the video. [docs/TESTNET.md](docs/TESTNET.md#the-open-vote) has the timings and which rounds were load tests.

## What has run on testnet

Thirteen messages have gone through the main deployment and its two earlier versions. These show the most:

| What was sent | What happened | On Stellar |
|---|---|---|
| Take over the Curve factory | The admin moved from a 3-of-5 multisig to Writ's Agent | [1cdcc2…238e](https://stellar.expert/explorer/testnet/tx/1cdcc22744082b6f0cc5c640532f58c4c60b0029d016f201fe204bd73932238e) |
| Change the pool fee | 0.01% to 0.02%, 5 min 51 s after the vote's transaction, 5 minutes of it the delay | [fe0bbc…2e44](https://stellar.expert/explorer/testnet/tx/fe0bbca10025d893cff4debba538c1d7bff7c77fd8f6847c8f5e021af4352e44) |
| A PARAMETER vote asking for a factory admin call | Refused on arrival, because that call is not on the lane's list | [4a984c…d948](https://stellar.expert/explorer/testnet/tx/4a984c0061beeb130e239dcfd3f30c80e2acc96bfe5e9a3e70845309f8e0d948) |
| Set the fee to 0.4% | Cancelled by the guardian 5 seconds after it arrived | [ab85f1…4022](https://stellar.expert/explorer/testnet/tx/ab85f187ea144e41cc9d200bede4b901edab6f8cf2ff8f5378aa0bda0f934022) |
| Stop a change to the pool's A parameter, from the emergency key | Ran 40 s after it was sent, with no delay | [ec0351…871e](https://stellar.expert/explorer/testnet/tx/ec03515853b8e3e6148b82a8a2f9db8115d837916033653c011d3884ff0b871e) |
| Move the admin to a new Writ version, twice | Two votes each time, without the multisig | [fa947b…baf6](https://stellar.expert/explorer/testnet/tx/fa947b887d21d23a67cae019d490e5ab4ab65fc714da7359421a1ab50f2fbaf6), [dd5a70…69fd](https://stellar.expert/explorer/testnet/tx/dd5a700b0ef49be73b2acebde74427463ab7ea91204c215901268567424669fd) |

One key holds every vote here, so the DAO is staged, and we sent the refused message and the vetoed one on purpose. LayerZero's executor refused two messages, which we delivered by hand. All thirteen are in [docs/TESTNET.md](docs/TESTNET.md) and on the [dashboard](https://writ-web.vercel.app/#/app/messages).

### Attacks

The dashboard's [Security page](https://writ-web.vercel.app/#/app/security) runs attacks from your browser, and each refusal comes from the contracts themselves:

[![The Security page after a run: six attacks, all refused, and one control call that was accepted.](docs/img/attacks.png)](https://writ-web.vercel.app/#/app/security)

`npm run challenge` tries 27 from the command line. It makes a random Stellar account and a random EVM address, simulates each attempt against current testnet state with auth enforced, and spends nothing. Only an error from the contracts counts as a refusal. Our last run, at Stellar testnet ledger 6,431,050 (25 Dec 2026, 06:08 UTC), was refused 27 of 27 times ([list](docs/TESTNET.md#attacks)).

## Why Curve

Curve's factory on Stellar mainnet has one admin, a classic account with five signers and a threshold of three. It can change the fee on every pool, move the fee receiver, register new pool code and hand the factory to someone else. On 10 Dec 2026, three of those keys signed `set_new_fee` on a mainnet pool ([9855e0…cc0b](https://stellar.expert/explorer/public/tx/9855e03f5afd7914822f1dc327d178b769d9bb73b7a69f1bc3684a76bf3bcc0b)). On the EVM chains Curve runs on, a DAO vote on Ethereum holds those powers, relayed by [curve-xgov](https://github.com/curvefi/curve-xgov). Nothing relays it to Stellar.

SDF's [DeFi security standard](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices) asks for "Timelocks on non-urgent privileged changes", "Clearly scoped emergency powers" and "Public documentation of every privileged role". Writ is built around those three points.

Writ is for any team whose DAO votes on an EVM chain and whose Stellar contracts are still run by a multisig. Curve has not asked for it, and neither has any other team yet. The sources, and a second team in the same position, are in [docs/CURVE.md](docs/CURVE.md).

### Curve's real DAO, on a mainnet fork

[`evm/test/CurveFork.test.ts`](evm/test/CurveFork.test.ts) forks Ethereum mainnet and puts Writ's Broadcaster under Curve DAO's real contracts. A passed vote runs the way Aragon runs it, and LayerZero's real endpoint emits the packet for Stellar mainnet. The test does not include a Relayer on Stellar mainnet. [docs/CURVE.md](docs/CURVE.md#curves-real-dao-on-a-mainnet-fork) has the addresses, and what adopting Writ would take.

## Prior art

| System | What it does | What Writ adds |
|---|---|---|
| [Curve xgov](https://github.com/curvefi/curve-xgov) | Ethereum vote broadcast to EVM chains, three lanes, an Agent per lane | A Soroban receiving side. A scope table per lane, because the Stellar factory has one admin for everything. A delay and a guardian on the receiving chain |
| Aave Governance v3 + a.DI | Payload queue with a delay and a guardian on each EVM chain; on some chains several bridges must agree | Same shape on Soroban. Writ uses one bridge, not a quorum |
| Venus omnichain governance | BNB Chain vote, remote timelock per route, guardian, function allowlist | The closest design. Venus is EVM only and runs on LayerZero v1 |
| Sky GovernanceOApp | Ethereum governance to EVM and Solana over LayerZero V2 | Stellar as the receiving chain |
| LayerZero OneSig | One signed Merkle root executed on many chains, Stellar included | Votes instead of signatures, with a delay and a scope per role |
| Chainlink MCMS and timelock ([chainlink-stellar](https://github.com/smartcontractkit/chainlink-stellar)) | A many-chain multisig with a timelock, with Soroban contracts | Votes instead of signatures, a scope per lane |
| OpenZeppelin stellar-governance, Script3 soroban-governor | Governor and timelock on Stellar | Those votes happen on Stellar. Writ carries a vote held on another chain |

We searched GitHub on 22 Dec 2026 and found nothing that relays EVM DAO decisions to Soroban contracts. We ran about 40 repository queries; code search was not available to us.

## Limits

- **Testnet only, and not audited.** We reviewed our own code three times, which is not an external audit. The third pass found a critical hole in v3, which v4 closes. Every finding is in [docs/REVIEW.md](docs/REVIEW.md).
- **The DAO is staged.** One key holds every vote token and is also the EMERGENCY key, and the guardian is the same operator. The Governors use demo settings that are only safe because of that. The "3-of-5 multisig" that held Curve's testnet admin before Writ had all five keys in our own `.env`.
- **One DVN.** The path uses LayerZero's default: one required DVN (LayerZero Labs), 5 confirmations. Kelp DAO lost about $292 million in April 2026 on a route with a single DVN ([The Block](https://www.theblock.co/post/398204/kelp-dao-shifts-blame-layerzero)). A production deployment should pin at least two independent ones before it gives up its owner; on testnet the owner is already gone, so Writ follows LayerZero's defaults.
- **The guardian is trusted not to block.** It can cancel every OWNERSHIP and PARAMETER vote, including one that would replace it, so it should be a multisig held by people other than the voters. EMERGENCY has no delay, so it cannot cancel there.
- **A message whose calls always fail blocks its lane** until its deadline, then anyone can expire it. Curve's xgov behaves the same way.
- **No Curve code in this repo.** Curve's Stellar wasm has no public license. The testnet factory and pool are instantiated, by hash, from the wasm Curve already uploaded.

More in [docs/DESIGN.md](docs/DESIGN.md#limits), with the [earlier versions](docs/DESIGN.md#history) and why each was replaced.

## Development

```
npm --prefix evm install && npm --prefix evm test                # Hardhat: Broadcaster, Governor and OpenBallot, 18 tests
cd contracts && npm install && npm run resolve && cargo test     # Soroban: Relayer and Agent, 21 tests
```

- The Soroban tests need Rust 1.90 with the `wasm32v1-none` target. `npm run resolve` puts LayerZero's Stellar crates, from npm, into `contracts/dependencies`. On Windows, run cargo in WSL. A cold build and test run took about 20 minutes on our laptop, and 1 min 14 s on GitHub Actions.
- `stellar contract build` (stellar-cli 30.0.1) reproduces the deployed wasm hashes exactly. A plain `cargo build` gives different hashes.
- `FORK_RPC=https://eth.drpc.org npm --prefix evm test` adds the Curve mainnet fork test.
- To deploy your own Writ and run votes, you need testnet keys (`npm run keys`) and Arbitrum Sepolia ETH. The steps are in [AGENTS.md](AGENTS.md).
- [CI](.github/workflows/ci.yml) runs the tests on every push. [A second workflow](.github/workflows/testnet.yml) runs `status` and `challenge` against testnet every six hours.

No environment variable is needed for the commands in [How to run](#how-to-run). These are optional and go in a `.env` file in the repo root, which git ignores:

| Variable | Used for |
|---|---|
| `EVM_RPC` | Another Arbitrum Sepolia RPC for the scripts, if the public one is slow or rate limited. `https://arbitrum-sepolia-rpc.publicnode.com` works |
| `STELLAR_RPC` | Another Stellar testnet RPC for the scripts |
| `FORK_RPC` | An Ethereum archive RPC, for the Curve fork test. Set this one in the shell, not in `.env` |
| `BALLOT_RELAY_KEY` | A testnet key with a little Arbitrum Sepolia ETH, to put ballots on chain yourself. Without it, a local copy uses the relay on the live site |
| `EVM_PRIVATE_KEY`, `STELLAR_*`, `CURVE_*`, `TOKEN_ISSUER` | Testnet keys for deploying your own Writ. `npm run keys` creates them, and the relay key too |

```
contracts/   Soroban: Relayer (LayerZero OApp, queue, delay, guardian, scope table) and Agent
evm/         Solidity: Broadcaster (LayerZero OApp), WritGovernor, VoteToken, OpenBallot, with Hardhat tests
scripts/     deploy, vote, open, deliver, fees, status, challenge, keepalive (TypeScript, run with tsx)
web/         the open vote and the dashboard, a static site that reads testnet live
api/         ballot.ts, the one server function: puts signed ballots on Arbitrum Sepolia
evidence/    runs.json, open.json, fees.json and challenge.json, written by the scripts, never by hand
deployments/ testnet.json: every contract id, setup transaction and wasm hash, earlier versions included
docs/        DESIGN.md, REVIEW.md, TESTNET.md, CURVE.md and the images on this page
```

## Addresses

Stellar testnet:

| Contract | Id |
|---|---|
| Writ Relayer | [`CACB6HW4SYUD2TAYC4LWT4VEICTXWOWM2HRGJDWXXGVGJ44PSN3QYLAQ`](https://stellar.expert/explorer/testnet/contract/CACB6HW4SYUD2TAYC4LWT4VEICTXWOWM2HRGJDWXXGVGJ44PSN3QYLAQ) |
| Writ Agent | [`CDYJPV4KF3MA5DDVDTS4EJMFLSMSVB4CVJ4E3ITMD5LGDNDSDTOCZ52F`](https://stellar.expert/explorer/testnet/contract/CDYJPV4KF3MA5DDVDTS4EJMFLSMSVB4CVJ4E3ITMD5LGDNDSDTOCZ52F) |
| Curve factory (testnet instance) | [`CBEVUWINNJZI4KAH52ILIIZEQWGCQR5XASDBK2KRYTJ5T66ZR24WO66J`](https://stellar.expert/explorer/testnet/contract/CBEVUWINNJZI4KAH52ILIIZEQWGCQR5XASDBK2KRYTJ5T66ZR24WO66J) |
| Curve pool | [`CA4PWYROWG4RQCBZIR45GROGMII6OYWUYJQOGTC4A7Z2LH4M2FVSLTLV`](https://stellar.expert/explorer/testnet/contract/CA4PWYROWG4RQCBZIR45GROGMII6OYWUYJQOGTC4A7Z2LH4M2FVSLTLV) |
| Open vote: Relayer | [`CALWOEUAVICMKTBL3MM3YBX3VZLTZWQINGFADBAH6O25XPTO463EB7SL`](https://stellar.expert/explorer/testnet/contract/CALWOEUAVICMKTBL3MM3YBX3VZLTZWQINGFADBAH6O25XPTO463EB7SL) |
| Open vote: Agent | [`CAX6GRYXFLQXNYICD3SPNG5L5B5KVYN7V6XDUTXSEZE7SFZYUGWBRWF5`](https://stellar.expert/explorer/testnet/contract/CAX6GRYXFLQXNYICD3SPNG5L5B5KVYN7V6XDUTXSEZE7SFZYUGWBRWF5) |
| Open vote: Curve pool | [`CDBJNOAKJKORLIL3Q6ZT6U3JETL4AXGMZ2ZRVNZQWK5G2EL2PJMJDPQF`](https://stellar.expert/explorer/testnet/contract/CDBJNOAKJKORLIL3Q6ZT6U3JETL4AXGMZ2ZRVNZQWK5G2EL2PJMJDPQF) |
| LayerZero endpoint | `CALTBA5S6GRJEHAXFP45LGGLKWWAF7HTZCPNUBUJF2HWWRRLQNV35AIV` |
| Guardian | `GDWBILX5IEBRICO6DKWHACF2ZYPNMDUJ2PZIHU4TO4IL5HZXZMZPXICK` |

Arbitrum Sepolia:

| Contract | Address |
|---|---|
| Broadcaster | [`0x4Fb9d371E52aB8BcD04B02B867E3e010B72d8F67`](https://sepolia.arbiscan.io/address/0x4Fb9d371E52aB8BcD04B02B867E3e010B72d8F67) |
| OWNERSHIP Governor | [`0xcA159A3D9e5fD2056032b47ea9e3B0423af19149`](https://sepolia.arbiscan.io/address/0xcA159A3D9e5fD2056032b47ea9e3B0423af19149) |
| PARAMETER Governor | [`0xAE59F9cb33bC0d4ADb835FdBe742402423eB649e`](https://sepolia.arbiscan.io/address/0xAE59F9cb33bC0d4ADb835FdBe742402423eB649e) |
| Vote token | [`0xBFCBa60eFa778F37beFC65b75B20f302A6fbb1F5`](https://sepolia.arbiscan.io/address/0xBFCBa60eFa778F37beFC65b75B20f302A6fbb1F5) |
| Open vote: OpenBallot | [`0x74c181238dd984505880623a276503c86f66E095`](https://sepolia.arbiscan.io/address/0x74c181238dd984505880623a276503c86f66E095) |
| Open vote: Broadcaster | [`0xc957a6ecDb178E554b19470c3A69870DBD1aFa33`](https://sepolia.arbiscan.io/address/0xc957a6ecDb178E554b19470c3A69870DBD1aFa33) |
| EMERGENCY key | `0xb5D8fc3356c15f58d39335Ebdb7F9EeCDe73DD0E` |

## For the judges

| Question | Where to look |
|---|---|
| **Working product:** does it build, run and do what this file says? | Cast a vote on [the live page](https://writ-web.vercel.app). Then `npm install`, `npm run status` and `npm run challenge`, with no keys |
| **Innovation:** is it new for Stellar? | [Prior art](#prior-art): what exists on EVM, Solana and Stellar, and what Writ adds to each |
| **Market fit:** who is it for? | [Why Curve](#why-curve): teams whose DAO governs their EVM contracts but whose Stellar admin is a multisig. No such team has asked for it yet |
| **Code quality:** would another developer trust it? | [docs/REVIEW.md](docs/REVIEW.md) lists every bug we found in our own code. 21 Soroban tests, 18 EVM tests, and CI |

MIT license.
