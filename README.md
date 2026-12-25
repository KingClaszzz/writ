# Writ

Writ lets a DAO vote on an EVM chain act as the admin of a contract on Stellar.

[Vote on the live page](https://writ-web.vercel.app) · [Dashboard](https://writ-web.vercel.app/#/app) · [Design](docs/DESIGN.md) · [Security review](docs/REVIEW.md) · [Every testnet run](docs/TESTNET.md)

<p align="center"><img src="docs/img/vote.gif" width="520" alt="The vote card on the live page. A visitor picks 0.10%, the ballot is counted on Arbitrum Sepolia, the result arrives on Stellar, and the pool fee goes from 0.04% to 0.10%."></p>
<p align="center"><sub>A real vote on testnet, cast by us. The waits are cut; the clock shows the time since the click.</sub></p>

**The problem.** Some DAOs vote on Ethereum or Arbitrum, but their votes stop there. On Stellar, a few people with keys decide instead. Curve is one example: on Stellar mainnet, any three of five keys can change the fee on every pool ([details](#why)).

**What Writ does.** It carries a passed vote to Stellar over LayerZero, waits out a fixed delay, and then runs it as the contract's admin. A guardian can stop a vote during the delay but cannot start one. Each kind of vote can only call the functions on its own list.

**Where it stands.** It runs on testnet only. There, Writ is the admin of a Curve pool factory and pool built from Curve's own mainnet code. Writ is not affiliated with Curve.

**Who it is for.** Teams whose DAO already votes on an EVM chain and whose contracts on Stellar are still run by a multisig. Nothing in the contracts is specific to Curve ([use it for your own contract](#use-it-for-your-own-contract)).

## How it works

![Diagram: a vote on Arbitrum Sepolia calls the Broadcaster, LayerZero carries the message to the Relayer on Stellar, and the Agent changes the Curve pool. The guardian can stop it and anyone can run it after the delay.](docs/img/how-it-works.png)

1. **Vote.** A proposal passes on an OpenZeppelin Governor on Arbitrum Sepolia.
2. **Send.** The Governor calls the Broadcaster. The Broadcaster looks at who is calling to decide which lane the message gets: OWNERSHIP, PARAMETER or EMERGENCY.
3. **Check and wait.** On Stellar, the Relayer checks that the message came from its one Broadcaster, that it is the next in order, and that every call in it is on that lane's list. Then it holds the message for the lane's delay.
4. **Run.** After the delay, anyone can run it. The Agent makes the call. It is the contract's admin, and it only listens to the Relayer.
5. **Change.** The Curve pool or factory accepts the call, because its admin made it.

The exact rules are under [What the contracts enforce](#what-the-contracts-enforce).

## How to run

You need Node.js 22. There are no keys to set up and no funds to get.

```
git clone https://github.com/KingClaszzz/writ.git
cd writ
npm install
npm run status      # 24 checks of the live deployment on Stellar testnet and Arbitrum Sepolia
npm run challenge   # 27 attempts to take control from a new account with no keys; all must fail
npm run web         # the open vote and the dashboard on http://localhost:5173, read live from testnet
```

`npm run web` is the one that starts the demo.

**Environment variables:** none are needed for the commands above. All of these are optional and go in a `.env` file in the repo root, which git ignores:

| Variable | Used for |
|---|---|
| `EVM_RPC` | Another Arbitrum Sepolia RPC for the scripts, if the public one is slow or rate limited. `https://arbitrum-sepolia-rpc.publicnode.com` works |
| `STELLAR_RPC` | Another Stellar testnet RPC for the scripts |
| `FORK_RPC` | An Ethereum archive RPC, for the Curve fork test. Set this one in the shell, not in `.env` |
| `BALLOT_RELAY_KEY` | A testnet key with a little Arbitrum Sepolia ETH, to put ballots on chain yourself. Without it, a local copy uses the relay on the live site |
| `EVM_PRIVATE_KEY`, `STELLAR_*`, `CURVE_*`, `TOKEN_ISSUER` | Testnet keys for deploying your own Writ. `npm run keys` creates them, and the relay key too |

`npm run status` checks, among other things, that the code running on testnet is the wasm in `contracts/wasm` (the live hash, the recorded hash and the file's hash must match), that nobody holds the Relayer's LayerZero owner or delegate role, and that every scope entry is in place.

**About `npm run challenge`:**

- It creates a random Stellar account and a random EVM address, and funds neither.
- On Stellar it simulates each attempt against the current ledger with auth enforced. The attacker signs only for itself.
- On Arbitrum Sepolia it sends each attempt as an `eth_call`.
- Only an error from the contracts counts as a refusal. If a public RPC is busy, the script asks again, and says so if it still gets no answer.
- It writes the result to `evidence/challenge.json` and exits with code 1 if any attempt would go through or gets no answer.

**Tests:**

```
npm --prefix evm install && npm --prefix evm test                # Hardhat: Broadcaster, Governor and OpenBallot, 18 tests
cd contracts && npm install && npm run resolve && cargo test     # Soroban: Relayer and Agent, 21 tests
```

- The Soroban tests need Rust 1.90 with the `wasm32v1-none` target. `npm run resolve` puts LayerZero's Stellar crates, from npm, into `contracts/dependencies`. On Windows, run cargo in WSL. A cold build and test run took about 20 minutes on our laptop, and 1 min 14 s on GitHub Actions.
- `stellar contract build` (stellar-cli 30.0.1) reproduces the deployed wasm hashes exactly. A plain `cargo build` gives different hashes.
- With `FORK_RPC` set to an Ethereum archive RPC, the Hardhat run adds the Curve mainnet fork test described below: `FORK_RPC=https://eth.drpc.org npm --prefix evm test`.

To run votes of your own, you need testnet keys (`npm run keys`) and Arbitrum Sepolia ETH. The setup steps are in [AGENTS.md](AGENTS.md).

## Where to check each judging question

| Question | Where to look |
|---|---|
| **Working product:** does it build, run and do what this file says? | Cast a vote on [the live page](https://writ-web.vercel.app). Then `npm install`, `npm run status` and `npm run challenge`, with no keys |
| **Innovation:** is it new for Stellar? | [Prior art](#prior-art): what exists on EVM, Solana and Stellar, and what Writ adds to each |
| **Market fit:** who is it for? | [Why](#why): teams whose DAO governs their EVM contracts but whose Stellar admin is a multisig. No such team has asked for it yet |
| **Code quality:** would another developer trust it? | [docs/REVIEW.md](docs/REVIEW.md) lists every bug we found in our own code. 21 Soroban tests, 18 EVM tests, and CI |

[Limits](#limits) lists what is staged or unfinished.

We reviewed our own code three times, which is not an external audit. Each pass led to a new version, and each time Curve's admin moved to it by two votes. The third pass found a critical hole in v3's guardian `skip` that could have stopped every lane for good; v4 closes it. Every finding, its fix and its test are in [docs/REVIEW.md](docs/REVIEW.md).

## Why

Curve's pool factory on Stellar mainnet (`CC2DWZ5RDSC5BZKEDQ5BABNUATX5EFJ4GCOENDXULEDVBHH2OKXFKYS5`) has one admin: `GAZAA5GXBEFPTKSEZJJASWVLB7NA4D2NZL2RYCZOLWE4VEOQGJOI52VQ`. It is a classic account with five signers and a threshold of three (read from Horizon, 23 Dec 2026). That account can:

- change fees and amplification on every pool;
- move the fee receiver, which is the account itself today;
- register new pool code;
- hand the factory to someone else.

On 10 Dec 2026, three of those keys signed `set_new_fee` on a mainnet pool ([9855e0…cc0b](https://stellar.expert/explorer/public/tx/9855e03f5afd7914822f1dc327d178b769d9bb73b7a69f1bc3684a76bf3bcc0b)).

On every EVM chain Curve runs on, the same powers belong to the Curve DAO. A vote on Ethereum is relayed to each chain by [curve-xgov](https://github.com/curvefi/curve-xgov). The DAO used that path to send Arbitrum and Base fees to its treasury: Ownership vote 1445, executed on 2 Jul 2026 ([vote](https://prices.curve.finance/v1/dao/proposals/details/ownership/1445), [forum thread](https://gov.curve.finance/t/redirect-arbitrum-and-base-l2-fees-to-the-curve-dao-treasury/11100)). Stellar has no such path, so a multisig holds the powers and the fees.

Other teams that came from EVM run their Stellar admin from small key sets too. USDT0's OFT on Stellar mainnet (`CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6`) is owned by `CBCZ5CETG3XR5MZVDC7QBDOTIH6P7MOLUH2SSC52J3NVBYIV45D4QKR6`, a LayerZero OneSig whose `threshold()` is 3 and whose `get_signers()` returns five EVM addresses (read 23 Dec 2026, ledger 66,141,696).

SDF's [DeFi security standard](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices) asks for "Timelocks on non-urgent privileged changes", "Clearly scoped emergency powers" and "Public documentation of every privileged role". Writ is built around those three points.

Curve has not asked for Writ. The Curve DAO has no public thread about governing Stellar (forum search, 22 Dec 2026).

## The open vote

The votes in the next section were cast by our own key. The open vote is for everyone else. It is a second Writ on testnet, with the same Relayer and Agent wasm and the same Broadcaster code, and with its own Curve factory and pool. Its PARAMETER lane belongs to [`OpenBallot`](evm/contracts/OpenBallot.sol), where any address can sign one ballot per round.

1. You pick one of three fees. The browser tab makes a one-time key and signs the ballot (EIP-712).
2. [`api/ballot.ts`](api/ballot.ts) puts the ballot on Arbitrum Sepolia, pays the gas and answers once the ballot is in a block. It has no other power, and anyone can call the contract directly.
3. The round closes 30 seconds after its first ballot. The ballot contract sends the winning call to Stellar and pays LayerZero from its own balance.
4. The Relayer checks the message and holds it for 60 seconds, the shortest delay it allows.
5. Your tab runs it with a Stellar account that friendbot funded. If LayerZero's executor has not delivered after 90 seconds, the tab delivers it too.

Rounds 1 to 30 are not a sign of outside use. We cast them to test it, apart from round 17, which we did not log. Round 30 is the vote in the demo video. In rounds 19 to 23, 25, 26 and 28 we sent up to 12 ballots at once, so those tallies are not visitors. From the close on Arbitrum Sepolia, results arrived on Stellar after 17 to 35 seconds. When the voter's tab stayed open, the pool changed after 87 to 105 seconds. In rounds 2, 5, 11, 14, 20, 22, 23, 26 and 28 no tab was left to run it, because we closed or reloaded it, sent the ballots by script, or hit a page bug that is now fixed. The next voter's tab ran those. Every round is in `evidence/open.json`.

Nobody can change how it works: the Relayer and the Broadcaster have no owner, the three calls on the ballot were fixed at deploy, and the Agent is the only admin of that factory. `npm run status` checks this. `npm run open -- rounds` reads every round from both chains into `evidence/open.json`, without keys.

**What it does not show:** a fair election. One key has one vote, but keys are free, so one person can cast many. It runs on testnet ETH, and it stops when that runs out; anyone can top up the ballot contract.

A fresh copy has no relay key, so `npm run web` sends your signed ballot through the live site's relay. To use your own, set `BALLOT_RELAY_KEY` ([environment variables](#how-to-run)).

## What has run on testnet

Thirteen messages have gone through the main deployment and its two earlier versions. These are the ones that show the most:

| What was sent | What happened | On Stellar |
|---|---|---|
| Take over the Curve factory | The admin moved from a 3-of-5 multisig to Writ's Agent | [1cdcc2…238e](https://stellar.expert/explorer/testnet/tx/1cdcc22744082b6f0cc5c640532f58c4c60b0029d016f201fe204bd73932238e) |
| Change the pool fee | 0.01% to 0.02%, 5 min 51 s after the vote's transaction, 5 minutes of it the delay | [fe0bbc…2e44](https://stellar.expert/explorer/testnet/tx/fe0bbca10025d893cff4debba538c1d7bff7c77fd8f6847c8f5e021af4352e44) |
| A PARAMETER vote asking for a factory admin call | Refused on arrival, because that call is not on the lane's list | [4a984c…d948](https://stellar.expert/explorer/testnet/tx/4a984c0061beeb130e239dcfd3f30c80e2acc96bfe5e9a3e70845309f8e0d948) |
| Set the fee to 0.4% | Cancelled by the guardian 5 seconds after it arrived | [ab85f1…4022](https://stellar.expert/explorer/testnet/tx/ab85f187ea144e41cc9d200bede4b901edab6f8cf2ff8f5378aa0bda0f934022) |
| Stop a change to the pool's A parameter, from the emergency key | Ran 40 s after it was sent, with no delay | [ec0351…871e](https://stellar.expert/explorer/testnet/tx/ec03515853b8e3e6148b82a8a2f9db8115d837916033653c011d3884ff0b871e) |
| Move the admin to a new Writ version, twice | Two votes each time, without the multisig | [fa947b…baf6](https://stellar.expert/explorer/testnet/tx/fa947b887d21d23a67cae019d490e5ab4ab65fc714da7359421a1ab50f2fbaf6), [dd5a70…69fd](https://stellar.expert/explorer/testnet/tx/dd5a700b0ef49be73b2acebde74427463ab7ea91204c215901268567424669fd) |

The dashboard has a page for every message, with each step, its time and its transaction. This is the fee change:

[![The dashboard page for the fee change: voted, verified, queued, executed and changed, each with its time and transaction. The pool fee goes from 0.01% to 0.02%.](docs/img/fee-change.png)](https://writ-web.vercel.app/#/app/m/v3-parameter-0)

One key holds every vote on this deployment, so the DAO is staged. The refused message and the veto were sent on purpose. LayerZero's executor also refused two messages, and we delivered those by hand.

[docs/TESTNET.md](docs/TESTNET.md) has all thirteen with their transactions on both chains, the hand deliveries, the upgrades from v2 to v4, the admin fees and how the deployer's keys were given up.

### Attacks

You can try to break it from the browser, on the dashboard's [Security page](https://writ-web.vercel.app/#/app/security). Each refusal comes from the contracts themselves:

[![The Security page after a run: six attacks, all refused, and one control call that was accepted.](docs/img/attacks.png)](https://writ-web.vercel.app/#/app/security)

`npm run challenge` tries 27 attacks from the command line. Our last run was against v4 at Stellar testnet ledger 6,431,050 (25 Dec 2026, 06:08 UTC): 27 of 27 attempts refused. The script first makes a control call that the attacker is allowed to make, and stops if that is refused. Two bugs we found in the script itself are items 13 and 14 in [docs/REVIEW.md](docs/REVIEW.md). The full list is in [docs/TESTNET.md](docs/TESTNET.md#attacks).

The workflow in `.github/workflows/testnet.yml` runs `keepalive`, `status` and `challenge` every six hours, with no keys.

## Curve's real DAO, on a mainnet fork

`evm/test/CurveFork.test.ts` forks Ethereum mainnet at block 26,690,000 (23 Dec 2026) and puts Writ's Broadcaster under Curve DAO's real contracts. Nothing is sent to mainnet.

- The Broadcaster's three admins are the ones Curve's own broadcaster (`0xDa00628311FD4f37bCA15b4fbc7F7cc1DDbfca57`) returns from `admins()`: the Ownership Agent `0x40907540d8a6C65c637785e8f8B742ae6b0b9968`, the Parameter Agent `0x4EEb3bA4f221cA16ed4A0cC7254E2E32DF948c5f` and the emergency Safe `0x467947EE34aF926cF1DCac093870f613C96B1E0c`.
- A passed vote is run the way Aragon runs it: the Ownership Voting app (`0xE478de485ad2fe566d49342Cbd03E49ed7DB3356`, which holds `EXECUTE_ROLE` on the Ownership Agent) calls `Agent.execute(target, value, data)`.
- Through that path the Ownership Agent sets the Broadcaster's peer and picks LayerZero Labs' DVN for Stellar mainnet (EID 30600). LayerZero's default there is a dead DVN, so nothing can be sent until the sender picks one. Then it calls `broadcast`. LayerZero's real EndpointV2 emits `PacketSent` to EID 30600 with lane 0 in the header. The quoted fee was about 0.000054 ETH.
- The Parameter Agent's vote gets lane 1. The Parameter vote cannot use the Ownership Agent (Aragon refuses with `APP_AUTH_FAILED`), and any other caller gets `NotAdmin`.

What this does not show: a Writ Relayer on Stellar mainnet with its own pinned DVNs, and the ETH each Agent would need to pay LayerZero (both held none at that block).

### What adopting it would take

1. On Stellar mainnet: deploy an Agent and Relayer with Curve's three lanes, a scope table, delays in days, a guardian multisig, and at least two DVNs pinned before the Relayer is locked.
2. On Ethereum: deploy the Broadcaster with Curve's three admins as above, then one Ownership vote to set its peer and DVNs.
3. Curve's Stellar multisig calls `commit_transfer_ownership(Agent)`. An Ownership vote sends `accept_transfer_ownership()` and `set_fee_receiver(Agent)`, as on testnet.

## Use it for your own contract

Writ can govern a Soroban contract if its admin is an address, it checks that admin with `require_auth`, and the admin can be moved to a contract. We have only tried it with Curve's factory and pool.

[`scripts/open.ts`](scripts/open.ts) is a complete example in one file: it deploys a second Writ from the same wasm, moves an admin to it and drops the operator's roles. For another contract, change:

1. `scopes`: which functions each lane may call, on which contract. The Relayer refuses everything else.
2. `DELAYS` and the guardian address.
3. The three Broadcaster admins: the EVM addresses whose decisions count, such as a Governor, an Aragon Agent or a Safe.
4. The two calls that hand over your admin. Curve uses `commit_transfer_ownership` and `accept_transfer_ownership`.

A real deployment should also pin its DVNs before it drops the owner role (see [Limits](#limits)).

## What the contracts enforce

There are three lanes, as in Curve's xgov:

| Lane | Sent by | Delay on Stellar | May call |
|---|---|---|---|
| OWNERSHIP | a vote on the OWNERSHIP Governor | 15 min | 9 admin functions on the factory and pool, including handing the factory on and moving the fee receiver |
| PARAMETER | a vote on the PARAMETER Governor | 5 min | `set_new_fee`, `ramp_a`, `stop_ramp_a` on the pool |
| EMERGENCY | one key, no vote | none | `stop_ramp_a` on the pool |

The delays are minutes so that a whole demo fits in one sitting. A real deployment would use days.

What the contracts enforce:

- **Broadcaster:** takes the lane from `msg.sender`, never from the message.
- **Governor:** a passed proposal expires 7200 blocks (about a day) after its vote ends, and a proposal made before the last executed one can no longer run, so an old decision cannot land after a newer one.
- **Broadcaster `resend`:** anyone can send an earlier message again with the same lane, nonce, deadline and body, checked against the hash stored when it was first sent. This is how a lane recovers if its message was skipped.
- **Relayer, on arrival:**
  - accepts only messages that LayerZero's endpoint verified from its one peer, in nonce order per lane;
  - checks every call in a message against that lane's scope table (13 entries, fixed at deploy);
  - refuses a deadline more than 21 days away, which only a forged message could carry.
- **Bad messages:** a message that asks for anything outside the scope table, or whose body does not decode, is recorded as rejected with a reason code and never runs. The lane moves on, so a bad message cannot block it.
- **Guardian:** can cancel a queued message before its eta. It can skip a LayerZero nonce only while a later one is already verified, so only a message that was sent and is stuck; anyone can then resend it. It cannot start or change anything.
- **Anyone:** can execute a message after its eta, or expire it after its deadline.
- **Agent:** runs calls only when the Relayer is its direct caller.
- **Settings:** delays, scope table and guardian are set in the constructor. There is no setter.

The message format, every check and the upgrade path are in [docs/DESIGN.md](docs/DESIGN.md). Our own security review, and what each version fixed, is in [docs/REVIEW.md](docs/REVIEW.md).

## Every privileged role

This is our answer to SDF's "Public documentation of every privileged role". The dashboard's Keys page reads each holder live.

| Role | What it can do | Held by on testnet | What limits it |
|---|---|---|---|
| OWNERSHIP vote | The 9 OWNERSHIP calls on the Curve factory and pool, which include registering new pool code: full factory control | OWNERSHIP Governor `0xcA15…9149` | 15 min delay on Stellar, guardian veto, scope table |
| PARAMETER vote | Pool fee and amplification | PARAMETER Governor `0xAE59…649e` | 5 min delay, guardian veto, scope table |
| EMERGENCY key | `stop_ramp_a` only | `0xb5D8…dd0E` | Scope table: one function that can only stop a change. One key can still stop every A ramp the DAO passes |
| Guardian | Cancel a queued message before its eta; skip a stuck LayerZero nonce once a later one is verified | `GDWB…XICK` | Cannot start, change or speed up anything; a skipped message can be resent by anyone |
| Writ Agent | Admin of the Curve factory and pool; receives the pool's admin fees | `CDYJ…Z52F` | Acts only when the Relayer calls it |
| Relayer LayerZero owner and delegate | Change peer or LayerZero config | nobody (renounced) | none needed |
| Broadcaster owner and delegate | Change peer or LayerZero config on the EVM side | OWNERSHIP Governor | Only through an OWNERSHIP vote. Such a vote could stop all three lanes from Arbitrum, without the Stellar delay or the guardian; it cannot forge a message, because the Relayer's peer is fixed |
| Delays, scopes, guardian | Change Writ's own settings | nobody | Changing them needs a new deployment and two OWNERSHIP votes, as done from v2 to v3 and from v3 to v4 |
| Executor | Run or expire a message once it is due | anyone | Cannot change what runs or when |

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

- **Testnet only.** No mainnet contract is touched. Mainnet is only read, to show who holds Curve's admin today, and forked locally in the test above.
- **The DAO is staged.** One key holds every vote token on Arbitrum Sepolia and is also the EMERGENCY key, and the guardian is the same operator. The Governors use demo settings (proposal threshold 0, a 1-block delay, a vote of about 3 minutes) that are only safe because one key holds the supply; a real token needs a real threshold, delay, period and quorum, and a timelock. The testnet "3-of-5 multisig" that held Curve's admin before Writ had all five keys in our own `.env`. This demo shows the mechanism, not a decentralised DAO.
- **One DVN, LayerZero's defaults.** The Relayer uses LayerZero's default receive config for Arbitrum Sepolia to Stellar: ULN302, one required DVN (LayerZero Labs), 5 confirmations.
  - Kelp DAO lost about $292 million in April 2026 on a LayerZero route with a single DVN ([The Block](https://www.theblock.co/post/398204/kelp-dao-shifts-blame-layerzero)). One DVN is fine for a testnet demo and not for real funds.
  - Its owner and delegate are gone, so Writ cannot pin that config. LayerZero can still change its defaults.
  - A production deployment should pin at least two independent DVNs before giving up its owner.
  - If a forged message did get through, the scope table would still limit what it can call, and the guardian could cancel it during the delay.
- **The guardian is trusted not to block.** It can cancel every OWNERSHIP and PARAMETER decision, including one that would replace it. It should be a multisig held by people other than the voters. On testnet it is one key, and the one veto above was sent by our script; nothing watches the queue.
- **The guardian cannot cancel EMERGENCY messages.** That lane has no delay, so there is nothing to cancel in time. Its scope is `stop_ramp_a` only, which can only stop a change. The guardian could skip one that is stuck behind a verified message, and anyone could resend it.
- **A message whose calls always fail blocks its lane** until its deadline. After that, anyone can expire it. Curve's xgov behaves the same way. v3 keeps PARAMETER messages for one day, and `vote.ts` simulates every call before a vote starts.
- **Earlier versions were replaced.** v1 had a body that could block a lane for good, fixed before v1 held admin. v2 and v3 held admin and were each replaced through two votes. v3's guardian `skip` could have stopped every lane for good (item 8 in [docs/REVIEW.md](docs/REVIEW.md)); it never did, and v4 fixes it. The ids are in [docs/DESIGN.md](docs/DESIGN.md#history).
- **Ethereum Sepolia was abandoned.** The first EVM side ran there. On 22 Dec 2026 none of three Ethereum Sepolia to Stellar messages was delivered for hours, while Arbitrum Sepolia messages were, so the vote moved to Arbitrum Sepolia. LayerZero Scan indexed the three later that day, after we had removed the Sepolia peer. The hashes are in `deployments/testnet.json` under `sepolia`.
- **No Curve code in this repo.** Curve's Stellar wasm has no public license. The testnet factory and pool are instantiated, by hash, from the wasm Curve already uploaded to testnet.

## Addresses

Stellar testnet, Writ v4:

| Contract | Id |
|---|---|
| Writ Relayer | [`CACB6HW4SYUD2TAYC4LWT4VEICTXWOWM2HRGJDWXXGVGJ44PSN3QYLAQ`](https://stellar.expert/explorer/testnet/contract/CACB6HW4SYUD2TAYC4LWT4VEICTXWOWM2HRGJDWXXGVGJ44PSN3QYLAQ) |
| Writ Agent | [`CDYJPV4KF3MA5DDVDTS4EJMFLSMSVB4CVJ4E3ITMD5LGDNDSDTOCZ52F`](https://stellar.expert/explorer/testnet/contract/CDYJPV4KF3MA5DDVDTS4EJMFLSMSVB4CVJ4E3ITMD5LGDNDSDTOCZ52F) |
| Guardian | `GDWBILX5IEBRICO6DKWHACF2ZYPNMDUJ2PZIHU4TO4IL5HZXZMZPXICK` |
| Curve factory (testnet instance) | [`CBEVUWINNJZI4KAH52ILIIZEQWGCQR5XASDBK2KRYTJ5T66ZR24WO66J`](https://stellar.expert/explorer/testnet/contract/CBEVUWINNJZI4KAH52ILIIZEQWGCQR5XASDBK2KRYTJ5T66ZR24WO66J) |
| Curve pool | [`CA4PWYROWG4RQCBZIR45GROGMII6OYWUYJQOGTC4A7Z2LH4M2FVSLTLV`](https://stellar.expert/explorer/testnet/contract/CA4PWYROWG4RQCBZIR45GROGMII6OYWUYJQOGTC4A7Z2LH4M2FVSLTLV) |
| Former factory admin (3-of-5 multisig) | `GBHAXOG63GR75ZSFP3PV3ZBCR7LSZYWL7JEAJ5LAED7KUEMZZMVUVNLA` |
| LayerZero endpoint | `CALTBA5S6GRJEHAXFP45LGGLKWWAF7HTZCPNUBUJF2HWWRRLQNV35AIV` |

Arbitrum Sepolia, Writ v4:

| Contract | Address |
|---|---|
| Broadcaster | [`0x4Fb9d371E52aB8BcD04B02B867E3e010B72d8F67`](https://sepolia.arbiscan.io/address/0x4Fb9d371E52aB8BcD04B02B867E3e010B72d8F67) |
| OWNERSHIP Governor | [`0xcA159A3D9e5fD2056032b47ea9e3B0423af19149`](https://sepolia.arbiscan.io/address/0xcA159A3D9e5fD2056032b47ea9e3B0423af19149) |
| PARAMETER Governor | [`0xAE59F9cb33bC0d4ADb835FdBe742402423eB649e`](https://sepolia.arbiscan.io/address/0xAE59F9cb33bC0d4ADb835FdBe742402423eB649e) |
| Vote token (shared with v2 and v3) | [`0xBFCBa60eFa778F37beFC65b75B20f302A6fbb1F5`](https://sepolia.arbiscan.io/address/0xBFCBa60eFa778F37beFC65b75B20f302A6fbb1F5) |
| EMERGENCY key | `0xb5D8fc3356c15f58d39335Ebdb7F9EeCDe73DD0E` |

The v3 contracts (Relayer `CBXTO6EDTB734X6KBJVWQGKWMOHEMO3ZRVJRK2IJDKSP7EDTEFNANRG6`, Agent `CAY73TY7NG2G3CU7TL65D4HQRP63GEXAPBBAM7I2VV6W7RO3ATKM74JE`, Broadcaster `0x13A7fC982F215042b0dF6cE01F729CC6fC4ab20E`) and the v2 contracts (Relayer `CAYZJXB5GWSAS6DMSBQVI6BARA4N62KDSPCBWXTVYXD5Z6KKAJQ22AC5`, Agent `CABR2L5JCLGGF77JA7JEDH2ADU535Q36F6ZQA67PUKM5YRGFRNSBMXGP`, Broadcaster `0xc0aBaB083E195A790fcB5D74b15C0ad5DC148924`) stay readable and are kept alive by `npm run keepalive`. `deployments/testnet.json` has every setup transaction and wasm hash, under `writ` and `evm` for v4, `previous` for v3 and `history` for v1 and v2.

## Repository

```
contracts/   Soroban: Relayer (LayerZero OApp, queue, delay, guardian, scope table) and Agent
evm/         Solidity: Broadcaster (LayerZero OApp), WritGovernor, VoteToken, OpenBallot, with Hardhat tests
scripts/     deploy, vote, open, deliver, fees, status, challenge, keepalive (TypeScript, run with tsx)
web/         the open vote and the dashboard, a static site that reads testnet live
api/         ballot.ts, the one server function: puts signed ballots on Arbitrum Sepolia
evidence/    runs.json, open.json, fees.json and challenge.json, written by the scripts, never by hand
deployments/ testnet.json
docs/        DESIGN.md, REVIEW.md, TESTNET.md and the images on this page
.github/     CI (tests, typecheck, web build) and the six-hourly testnet check
```

MIT license.
