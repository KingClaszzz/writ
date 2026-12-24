# Writ

Writ makes a DAO vote on an EVM chain the admin key of a Soroban contract. A passed vote crosses to Stellar over LayerZero V2 and waits out a fixed delay, during which a guardian can veto it. Then it runs. A message can only make the calls its lane is allowed to make.

On Stellar testnet, Writ is the admin of a Curve StableSwap factory and pool, built from Curve's own mainnet wasm, and it receives that pool's admin fees. The votes happen on Arbitrum Sepolia.

**You can vote yourself** at [writ-web.vercel.app](https://writ-web.vercel.app). The page has an open ballot on a second Curve pool. Pick a fee, and the pool on Stellar changes about two minutes later. You need no wallet and no funds ([how it works](#the-open-vote)).

**Who it is for:** teams whose DAO already votes on an EVM chain and whose contracts on Stellar are still run by a multisig.

Writ runs on testnet only and is not affiliated with Curve.

Two things that reached Stellar in 2026 meet here: LayerZero carries the vote, and Curve is the first contract it governs. Nothing in the contracts is specific to Curve ([use it for your own contract](#use-it-for-your-own-contract)).

We reviewed our own code three times, which is not an external audit. Each pass led to a new version, and each time Curve's admin moved to it by two votes. The third pass found a critical hole in v3's guardian `skip` that could have stopped every lane for good; v4 closes it. Every finding, its fix and its test are in [docs/REVIEW.md](docs/REVIEW.md).

## Where to check each judging question

| Question | Where to look |
|---|---|
| **Working product:** does it build, run and do what this file says? | Cast a vote on [the live page](https://writ-web.vercel.app). Then `npm install`, `npm run status` and `npm run challenge`, with no keys |
| **Innovation:** is it new for Stellar? | [Prior art](#prior-art): what exists on EVM, Solana and Stellar, and what Writ adds to each |
| **Market fit:** who is it for? | [Why](#why): teams whose DAO governs their EVM contracts but whose Stellar admin is a multisig. No such team has asked for it yet |
| **Code quality:** would another developer trust it? | [docs/REVIEW.md](docs/REVIEW.md) lists every bug we found in our own code. 21 Soroban tests, 18 EVM tests, and CI |

[Limits](#limits) lists what is staged or unfinished.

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
- It writes the result to `evidence/challenge.json` and exits with code 1 if any attempt would go through.

**Tests:**

```
npm --prefix evm install && npm --prefix evm test                # Hardhat: Broadcaster, Governor and OpenBallot, 18 tests
cd contracts && npm install && npm run resolve && cargo test     # Soroban: Relayer and Agent, 21 tests
```

- The Soroban tests need Rust 1.90 with the `wasm32v1-none` target. `npm run resolve` puts LayerZero's Stellar crates, from npm, into `contracts/dependencies`. On Windows, run cargo in WSL. A cold build and test run took about 20 minutes on our laptop, and 1 min 14 s on GitHub Actions.
- `stellar contract build` (stellar-cli 30.0.1) reproduces the deployed wasm hashes exactly. A plain `cargo build` gives different hashes.
- With `FORK_RPC` set to an Ethereum archive RPC, the Hardhat run adds the Curve mainnet fork test described below: `FORK_RPC=https://eth.drpc.org npm --prefix evm test`.

To run votes of your own, you need testnet keys (`npm run keys`) and Arbitrum Sepolia ETH. The setup steps are in [AGENTS.md](AGENTS.md).

## The open vote

The votes in the next section were cast by our own key. The open vote is for everyone else. It is a second Writ on testnet, with the same Relayer and Agent wasm and the same Broadcaster code, and with its own Curve factory and pool. Its PARAMETER lane belongs to [`OpenBallot`](evm/contracts/OpenBallot.sol), where any address can sign one ballot per round.

1. You pick one of three fees. The browser tab makes a one-time key and signs the ballot (EIP-712).
2. [`api/ballot.ts`](api/ballot.ts) puts the ballot on Arbitrum Sepolia and pays the gas. It has no other power, and anyone can call the contract directly.
3. The round closes 30 seconds after its first ballot. The ballot contract sends the winning call to Stellar and pays LayerZero from its own balance.
4. The Relayer checks the message and holds it for 60 seconds, the shortest delay it allows.
5. Your tab runs it with a Stellar account that friendbot funded. If LayerZero's executor has not delivered after 90 seconds, the tab delivers it too.

The first seven rounds were ours, to test it. From the close on Arbitrum Sepolia, they arrived on Stellar after 26 to 35 seconds and ran after 96 to 193 seconds (`evidence/open.json`). The two slowest are rounds whose voter's tab stopped early, round 2 on purpose and round 5 because of a bug in the page that is now fixed. In both cases the next voter's tab ran them.

Nobody can change how it works: the Relayer and the Broadcaster have no owner, the three calls on the ballot were fixed at deploy, and the Agent is the only admin of that factory. `npm run status` checks this. `npm run open -- rounds` reads every round from both chains into `evidence/open.json`, without keys.

**What it does not show:** a fair election. One key has one vote, but keys are free, so one person can cast many. It runs on testnet ETH, and it stops when that runs out; anyone can top up the ballot contract.

A fresh copy has no relay key, so `npm run web` sends your signed ballot through the live site's relay. To use your own, set `BALLOT_RELAY_KEY` ([environment variables](#how-to-run)).

## What has run on testnet

### Votes

Every row comes from `evidence/runs.json`, which `scripts/vote.ts` writes when a run settles. v2, v3 and v4 are three deployments of Writ; Curve's admin moved from v2 to v3 and then from v3 to v4 on 23 Dec (see below).

| Run | Sent on Arbitrum Sepolia | Arrived on Stellar | Settled on Stellar | Result |
|---|---|---|---|---|
| v2 OWNERSHIP: accept admin of the Curve factory | [0x359502…d2b7](https://sepolia.arbiscan.io/tx/0x359502c1ed8540121bdcc316195c7bed8b3409afc65210b05b55684ddeafd2b7), 22 Dec 09:31:44 | [1d6c10…c81d](https://stellar.expert/explorer/testnet/tx/1d6c10f7f560ada5abdb21b5f7bb77ed1b11c7ab4a926bfbdbaa742b8e0dc81d), 09:32:22 (38 s later) | [1cdcc2…238e](https://stellar.expert/explorer/testnet/tx/1cdcc22744082b6f0cc5c640532f58c4c60b0029d016f201fe204bd73932238e), 09:47:37 | `factory.admin()` moved from the 3-of-5 multisig `GBHA…VNLA` to the v2 Agent `CABR…MXGP` |
| v2 PARAMETER: set the pool fee | [0xce036f…7ac3](https://sepolia.arbiscan.io/tx/0xce036f429686174055b0756bcf9404ec9d60d566b8dcac3a072a4530fbd57ac3), 22 Dec 10:02:28 | [f9e2eb…56bb](https://stellar.expert/explorer/testnet/tx/f9e2eb37b42eaa04522074ef79237217d2ef0dcdfb8e30ebe2605554f6a556bb), 23 Dec 02:01:47, delivered by hand (see below) | [2ec663…eb20](https://stellar.expert/explorer/testnet/tx/2ec663151e3b5c3bc7594da0f4ef4d62e40ddeba6e4e280ab21d37dbd875eb20), 23 Dec 02:07:02 | `pool.fee()` went from 500000 to 1000000 (0.005% to 0.01%) |
| v2 PARAMETER: ramp A to 1500 | [0xc01f1f…a834](https://sepolia.arbiscan.io/tx/0xc01f1febc01d9adf833385ae63d22b37ed1f6344d91a1c8828c2e17f2c03a834), 23 Dec 02:10:04 | [72252f…14d9](https://stellar.expert/explorer/testnet/tx/72252f57f9f13feb74e57cee3b274cc4958a93bbca4d60c095aa186ebdfb14d9), 02:10:32 | Still queued (see below) | Never ran |
| v2 PARAMETER: ask for a factory admin call | [0xa4a575…de0e](https://sepolia.arbiscan.io/tx/0xa4a575005036f804b874dbfc2f92297d660dc04aed2cdee5cf00e4892424de0e), 23 Dec 02:20:34 | [4a984c…d948](https://stellar.expert/explorer/testnet/tx/4a984c0061beeb130e239dcfd3f30c80e2acc96bfe5e9a3e70845309f8e0d948), 02:21:07 | Refused on arrival: reason 108 `FunctionNotAllowed` | Nothing ran; the lane moved on |
| v2 PARAMETER: a body that is not valid XDR | [0xebf4e0…bcbc](https://sepolia.arbiscan.io/tx/0xebf4e0805c7700682297ef71a9f844d5ee23a58eda3ae0989e8673084b1cadbc), 23 Dec 02:24:33 | [d242b3…bb02](https://stellar.expert/explorer/testnet/tx/d242b31bf734124e21145579920533ab803029403209c587cad6c3f38c1bbb02), 02:25:02 | Refused on arrival: reason 109 `BadBody` | Nothing ran; the lane moved on |
| v2 PARAMETER: set the fee to 0.4%, vetoed | [0xcfd2f1…dc45](https://sepolia.arbiscan.io/tx/0xcfd2f1724ecf9d88f629cea0b6131ad3954ee5d5096e17379a29bd6e1b83dc45), 23 Dec 02:28:37 | [7faffc…ea96](https://stellar.expert/explorer/testnet/tx/7faffcb701487bc5063b6db4f6dc8ce86a8427ab2fd867ca364802ad088aea96), 02:28:57, eta 02:33:57 | Cancelled by the guardian at 02:29:02 ([ab85f1…4022](https://stellar.expert/explorer/testnet/tx/ab85f187ea144e41cc9d200bede4b901edab6f8cf2ff8f5378aa0bda0f934022)) | Nothing ran; the fee stayed 1000000 |
| v2 OWNERSHIP: offer the factory to the v3 Agent | [0x5097c8…d74b](https://sepolia.arbiscan.io/tx/0x5097c8972291155212e4357ffa8b336c8bf4dcfd00e44ceab0728b0560abd74b), 23 Dec 03:59:07 | [07ebea…e825](https://stellar.expert/explorer/testnet/tx/07ebeada1a782e4ff918d38fc238eda8303e82649882e234c2f90fe45973e825), 03:59:33 (26 s later) | [e560ba…8c54](https://stellar.expert/explorer/testnet/tx/e560ba3aeaf2afa67b287d30b3762b240d0a5a04a8c593aaf03a6bb2d9138c54), 04:14:48 | `factory.future_admin()` became the v3 Agent `CAY7…74JE` |
| v3 OWNERSHIP: accept admin, send admin fees to the Agent | [0xa46564…6a56](https://sepolia.arbiscan.io/tx/0xa46564abba439637f0016175a66401fe3c7caa0c0e8e35a6ba34d946e9e66a56), 23 Dec 04:19:07 | [42de5c…9b26](https://stellar.expert/explorer/testnet/tx/42de5cfaa409a57be52b17e058279fcfb2d41d8340af967ed680b0591d839b26), 04:19:38 | [fa947b…baf6](https://stellar.expert/explorer/testnet/tx/fa947b887d21d23a67cae019d490e5ab4ab65fc714da7359421a1ab50f2fbaf6), 04:34:53 | `factory.admin()` and `factory.fee_receiver()` became the v3 Agent; the fee receiver had been the multisig |
| v3 PARAMETER: set the pool fee | [0x104780…f6bb](https://sepolia.arbiscan.io/tx/0x10478062e08e193e208ba2b1028a184fec9e7e1698c3d920691d98a2af1df6bb), 23 Dec 04:39:22 | [c517e1…efcd0](https://stellar.expert/explorer/testnet/tx/c517e17e70fbdb8e514607d55853e9516379db1cef49c9b3c47e0643956efcd0), 04:39:58 | [fe0bbc…2e44](https://stellar.expert/explorer/testnet/tx/fe0bbca10025d893cff4debba538c1d7bff7c77fd8f6847c8f5e021af4352e44), 04:45:13 | `pool.fee()` went from 1000000 to 2000000 (0.01% to 0.02%) |
| v3 OWNERSHIP: offer the factory to the v4 Agent | [0xce5e21…8dc3](https://sepolia.arbiscan.io/tx/0xce5e210fe5ae3f23c21610108da6800666e5965462cb4c99a937deedaf4d8dc3), 23 Dec 05:53:24 | [9634ec…68b8](https://stellar.expert/explorer/testnet/tx/9634ecfaf7ed37026d1b9049a9424d62b295efcdc3fb912b6610b894078368b8), 05:54:43 | [217a45…c31b](https://stellar.expert/explorer/testnet/tx/217a45e7acca3a96f3da7afddf877cc247a156d7123938e5a92610367e27c31b), 06:09:58 | `factory.future_admin()` became the v4 Agent `CDYJ…Z52F` |
| v4 OWNERSHIP: accept admin, send admin fees to the Agent | [0xfe9866…6ad9](https://sepolia.arbiscan.io/tx/0xfe986684ec0805aeab0cb4b76d14182f5b218ebbd511d778eea907adba406ad9), 23 Dec 06:18:37 | [f7a79d…9826](https://stellar.expert/explorer/testnet/tx/f7a79d6f8f8c31dc941ffc5dd4f2c508e7d7d5a9ac718869a049a2bc93009826), 06:35:18, delivered by hand (see below) | [dd5a70…69fd](https://stellar.expert/explorer/testnet/tx/dd5a700b0ef49be73b2acebde74427463ab7ea91204c215901268567424669fd), 06:50:33 | `factory.admin()` and `factory.fee_receiver()` became the v4 Agent |
| v4 PARAMETER: ramp A to 1500 over two days | [0x037903…e6dc](https://sepolia.arbiscan.io/tx/0x03790314c780a72b41dbafa2514ad06338a466bd5b973caabef455ba4eb3e6dc), 23 Dec 07:01:24 | [52db79…798a](https://stellar.expert/explorer/testnet/tx/52db79a28e19f18765d85aa117e2fe1dd10f4604fb633a1b368eba1d80e2798a), 07:01:53 | [5825ce…afbb](https://stellar.expert/explorer/testnet/tx/5825ce5ed4fa3a8d0abbfb59486b502ffc2c16ec96d33e9f35fc9c81f3ffafbb), 07:07:08 | The ramp started: `pool.a_precise()` went from 100000 to 100017 in the next minute |
| v4 EMERGENCY: stop the ramp, one key, no vote | [0x5d4155…f28f](https://sepolia.arbiscan.io/tx/0x5d4155812864267feafdbd5a5fbb8bc3411faa299746c877e8c5da70612bf28f), 23 Dec 07:07:38 | [b92ed9…1c0b](https://stellar.expert/explorer/testnet/tx/b92ed938b431d27c3a0dfe5630804ed14dd9c07aaea18d393d1964765dad1c0b), 07:08:03 | [ec0351…871e](https://stellar.expert/explorer/testnet/tx/ec03515853b8e3e6148b82a8a2f9db8115d837916033653c011d3884ff0b871e), 07:08:18 | No delay on this lane. A stopped at 100020 (`a_precise`) instead of climbing to 150000 |

- Times are UTC, December 2026. Every arrival except the two hand deliveries was made by LayerZero's own executor.
- Most of the time between arrival and execution is the lane's delay: 15 minutes for OWNERSHIP, 5 for PARAMETER, none for EMERGENCY.
- The proposal and vote transactions are in `runs.json` too.
- **Two messages were delivered by hand: v2 set-fee and v4 take-over.**
  - LayerZero's executor refused it on 22 Dec: "Gas limit exceeded: simulated 79777259 stroops > profiled 6803686 stroops". The first delivery that day had been charged 2,648,733 stroops (the accept-ownership arrival above). We did not find what made the second one look so expensive, and the executor does not retry a failed message.
  - Delivery on Stellar is permissionless, so on 23 Dec we sent it with `npm run deliver`; it was charged 299,096 stroops. The Relayer ran the same checks as for any delivery. `runs.json` records it as `deliveredBy`.
  - The v4 take-over hit the same refusal on 23 Dec: "Gas limit exceeded: simulated 10723466 stroops > profiled 6806422 stroops" (LayerZero Scan, guid `0x4b5c6e…b0bb`). The DVN had verified it, so we delivered it the same way, 17 minutes after it was sent.
- **The v2 `ramp_a` never ran.** It was queued before Curve's minimum ramp time had passed, so Curve refused it with `StateRampTooSoon` (10203), and it held the v2 PARAMETER lane. Curve's admin then moved to v3, so the v2 Agent can no longer make the call: `runs.json` records the last attempt failing with missing authorization. Anyone can expire it after its deadline, 30 Dec 2026 02:10 UTC. This is item 1 in [docs/REVIEW.md](docs/REVIEW.md): v3 keeps PARAMETER messages for one day, and `vote.ts` now runs every call as the Agent before it starts a vote.

### Upgrading Writ: v2 to v3 to v4

Writ's settings are fixed at deploy, so a new version means a new Relayer and Agent. On 23 Dec we did this twice, each time after a pass of our own review ([docs/REVIEW.md](docs/REVIEW.md)). Curve's admin moved across with two votes each time, without the multisig:

1. Through the old version: `factory.commit_transfer_ownership(new Agent)`.
2. Through the new version: `factory.accept_transfer_ownership()`, then `factory.set_fee_receiver(new Agent)` in the same message.

The commands: `npm run retire`, the three deploy steps, `npm run vote -- move-admin <new agent> --previous`, `npm run vote -- take-over`.

### Admin fees go to the DAO's Agent

After the v3 take-over, the factory's fee receiver was the v3 Agent. **Staged:** the testnet pool has no other traders, so we sent four swaps of 10,000 tokens from our own deployer account. Then a fresh account with no role called `withdraw_admin_fees`, which needs no signature ([a545ad…7309](https://stellar.expert/explorer/testnet/tx/a545ad5d4181ecfa3ca11fc93ae4b19749fe82d2eb8a29f3a761a93463057309)). The Agent's balances went from 0 to 1.0024795 TUSDA and 1.0022783 TUSDB. Everything is in `evidence/fees.json` (`npm run fees`).

The scope tables have no token transfers, so these fees stay in the v3 Agent for good, even though the fee receiver is now the v4 Agent. A deployment that should pass fees on needs a token transfer in its scope table.

### Handing over the keys (v4)

- **Relayer on Stellar:** endpoint delegate removed ([8a9f61…a4b9](https://stellar.expert/explorer/testnet/tx/8a9f611ab92bdbe840abde4ba08bd0794952031d85a72cff2478743a0aaca4b9)); LayerZero owner renounced ([bd4e5c…455a](https://stellar.expert/explorer/testnet/tx/bd4e5ccfbb550374b7e31c59307b7eeeca81e4fe326237fc9e976e3d484a455a)).
- **Broadcaster on Arbitrum Sepolia:** LayerZero delegate and owner moved to the OWNERSHIP Governor ([0x5a565b…ca9f](https://sepolia.arbiscan.io/tx/0x5a565b38db8cf5104ac0c5a1fe09311d2d195ea00f352c002644eaab2497ca9f), [0x5b5bf5…1503](https://sepolia.arbiscan.io/tx/0x5b5bf5e5bfc73c14726a5d4d947472cacc225d496a77e49c9376ed3267e51503)).

`npm run status` reads each of these from current state. It also simulates the guardian calling `skip` with no later nonce verified, and expects `NothingToSkip` (118). The same steps for v3 are in `deployments/testnet.json` under `previous`, and for v1 and v2 under `history`.

### Attacks

Our last `npm run challenge` ran against v4 at Stellar testnet ledger 6,422,061 (24 Dec 2026, 17:39 UTC): 27 of 27 attempts refused. The script first makes a control call that the attacker is allowed to make, and stops if that is refused. An earlier version of the script had a bug that this control now catches (item 13 in [docs/REVIEW.md](docs/REVIEW.md)).

You can also run six of these attacks from the browser, on the dashboard's Security page. Each refusal comes from the contracts themselves:

| Attempt | Refused with |
|---|---|
| Take the Curve factory, change the pool fee, or order the Agent directly | missing authorization |
| Deliver a message LayerZero never verified | endpoint `InvalidNonce` |
| Send from a contract other than the Broadcaster | OApp `OnlyPeer` |
| Cancel a queued decision without the guardian key | missing authorization |
| Run an executed decision again | Writ `NotQueued` |
| Point the Relayer at another sender, become its delegate, or grant yourself a role | LayerZero access `Unauthorized` |
| Change the Relayer's LayerZero config or receive library, skip or erase a message | endpoint `Unauthorized` |
| Claim ownership of the Relayer, change its storage lifetimes | `NoPendingTransfer`, `AuthorizerNotFound` (no owner left) |
| Upgrade the Relayer's code | no such function |
| Send a decision without a vote, re-point or take the Broadcaster, become its delegate | `NotAdmin`, `OwnableUnauthorizedAccount` |
| Resend a decision with a body other than the one voted on | `NotSent` |
| Execute a proposal that was never made, call through the Governor, lower its quorum | `GovernorNonexistentProposal`, `GovernorOnlyExecutor` |
| Change the Broadcaster's send library or DVN config | endpoint `LZ_Unauthorized` |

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

## How it works

```
Arbitrum Sepolia                              Stellar testnet
Governor vote passes
  -> Broadcaster.broadcast(body)
     lane from msg.sender, nonce per lane
     LayerZero V2  ------------------------>  DVN verifies, executor calls Relayer.lz_receive
                                                 peer and nonce checks, body decoded, scope checked
                                                 queued with eta = now + lane delay
                                              guardian may cancel before the eta
                                              anyone calls Relayer.execute after the eta
                                                 -> Agent -> Curve factory or pool admin call
```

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
  - Its owner and delegate are gone, so Writ cannot pin that config. LayerZero can still change its defaults.
  - A production deployment should pin at least two independent DVNs before giving up its owner.
  - The guardian's window is there to stop a forged message before it runs.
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
docs/        DESIGN.md and REVIEW.md
.github/     CI (tests, typecheck, web build) and the six-hourly testnet check
```

MIT license.
