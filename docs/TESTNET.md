# What has run on testnet

Every message sent through Writ's main deployment, with its transactions on both chains. The [README](../README.md#what-has-run-on-testnet) has the short version, and the [dashboard](https://writ-web.vercel.app/#/app/messages) reads the same messages live.

## Votes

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
  - LayerZero's executor refused the set-fee message on 22 Dec: "Gas limit exceeded: simulated 79777259 stroops > profiled 6803686 stroops". The first delivery that day had been charged 2,648,733 stroops (the accept-ownership arrival above). We did not find what made the second one look so expensive, and the executor does not retry a failed message.
  - Delivery on Stellar is permissionless, so on 23 Dec we sent it with `npm run deliver`; it was charged 299,096 stroops. The Relayer ran the same checks as for any delivery. `runs.json` records it as `deliveredBy`.
  - The v4 take-over hit the same refusal on 23 Dec: "Gas limit exceeded: simulated 10723466 stroops > profiled 6806422 stroops" (LayerZero Scan, guid `0x4b5c6e…b0bb`). The DVN had verified it, so we delivered it the same way, 17 minutes after it was sent.
- **The v2 `ramp_a` never ran.** It was queued before Curve's minimum ramp time had passed, so Curve refused it with `StateRampTooSoon` (10203), and it held the v2 PARAMETER lane. Curve's admin then moved to v3, so the v2 Agent can no longer make the call: `runs.json` records the last attempt failing with missing authorization. Anyone can expire it after its deadline, 30 Dec 2026 02:10 UTC. This is item 1 in [docs/REVIEW.md](REVIEW.md): v3 keeps PARAMETER messages for one day, and `vote.ts` now runs every call as the Agent before it starts a vote.

The dashboard has a page for every message, with each step, its time and its transaction. This is the fee change:

[![The dashboard page for the fee change: voted, verified, queued, executed and changed, each with its time and transaction. The pool fee goes from 0.01% to 0.02%.](img/fee-change.png)](https://writ-web.vercel.app/#/app/m/v3-parameter-0)

## The open vote

The [live page](https://writ-web.vercel.app) runs on a second deployment, under `open` in `deployments/testnet.json`: the same Relayer and Agent wasm, the same Broadcaster code, and its own Curve factory and pool. Its PARAMETER lane belongs to [`OpenBallot`](../evm/contracts/OpenBallot.sol). If LayerZero's executor has not delivered a result after 90 seconds, the voter's tab delivers it.

Rounds 1 to 31 are not a sign of outside use. We cast them to test it, apart from round 17, which we did not log. Round 30 is the vote in the [demo video](https://youtu.be/6Fl6CN9OmhU). In rounds 19 to 23, 25, 26, 28 and 31 we sent up to 12 ballots at once, so those tallies are not visitors. From the close on Arbitrum Sepolia, results arrived on Stellar after 17 to 35 seconds. When the voter's tab stayed open, the pool changed after 87 to 105 seconds. In rounds 2, 5, 11, 14, 20, 22, 23, 26 and 28 no tab was left to run it, because we closed or reloaded it, sent the ballots by script, or hit a page bug that is now fixed. The next voter's tab ran those. Every round is in `evidence/open.json`.

Nobody can change how it works: the Relayer and the Broadcaster have no owner, the three calls on the ballot were fixed at deploy, and the Agent is the only admin of that factory. `npm run status` checks this. `npm run open -- rounds` reads every round from both chains into `evidence/open.json`, without keys.

It runs on testnet ETH and stops when that runs out; anyone can top up the ballot contract.

## Upgrading Writ: v2 to v3 to v4

Writ's settings are fixed at deploy, so a new version means a new Relayer and Agent. On 23 Dec we did this twice, each time after a pass of our own review ([docs/REVIEW.md](REVIEW.md)). Curve's admin moved across with two votes each time, without the multisig:

1. Through the old version: `factory.commit_transfer_ownership(new Agent)`.
2. Through the new version: `factory.accept_transfer_ownership()`, then `factory.set_fee_receiver(new Agent)` in the same message.

The commands: `npm run retire`, the three deploy steps, `npm run vote -- move-admin <new agent> --previous`, `npm run vote -- take-over`.

## Admin fees go to the DAO's Agent

After the v3 take-over, the factory's fee receiver was the v3 Agent. **Staged:** the testnet pool has no other traders, so we sent four swaps of 10,000 tokens from our own deployer account. Then a fresh account with no role called `withdraw_admin_fees`, which needs no signature ([a545ad…7309](https://stellar.expert/explorer/testnet/tx/a545ad5d4181ecfa3ca11fc93ae4b19749fe82d2eb8a29f3a761a93463057309)). The Agent's balances went from 0 to 1.0024795 TUSDA and 1.0022783 TUSDB. Everything is in `evidence/fees.json` (`npm run fees`).

The scope tables have no token transfers, so these fees stay in the v3 Agent for good, even though the fee receiver is now the v4 Agent. A deployment that should pass fees on needs a token transfer in its scope table.

## Handing over the keys (v4)

- **Relayer on Stellar:** endpoint delegate removed ([8a9f61…a4b9](https://stellar.expert/explorer/testnet/tx/8a9f611ab92bdbe840abde4ba08bd0794952031d85a72cff2478743a0aaca4b9)); LayerZero owner renounced ([bd4e5c…455a](https://stellar.expert/explorer/testnet/tx/bd4e5ccfbb550374b7e31c59307b7eeeca81e4fe326237fc9e976e3d484a455a)).
- **Broadcaster on Arbitrum Sepolia:** LayerZero delegate and owner moved to the OWNERSHIP Governor ([0x5a565b…ca9f](https://sepolia.arbiscan.io/tx/0x5a565b38db8cf5104ac0c5a1fe09311d2d195ea00f352c002644eaab2497ca9f), [0x5b5bf5…1503](https://sepolia.arbiscan.io/tx/0x5b5bf5e5bfc73c14726a5d4d947472cacc225d496a77e49c9376ed3267e51503)).

`npm run status` reads each of these from current state. It also simulates the guardian calling `skip` with no later nonce verified, and expects `NothingToSkip` (118). The same steps for v3 are in `deployments/testnet.json` under `previous`, and for v1 and v2 under `history`.

## Attacks

Our last `npm run challenge` ran against v4 at Stellar testnet ledger 6,431,050 (25 Dec 2026, 06:08 UTC): 27 of 27 attempts refused. The script first makes a control call that the attacker is allowed to make, and stops if that is refused. Two bugs we found in the script itself are items 13 and 14 in [docs/REVIEW.md](REVIEW.md).

What was tried, and what refused it:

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
