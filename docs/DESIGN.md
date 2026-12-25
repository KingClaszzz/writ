# Writ design

## The problem

Curve's Stellar factory (`CC2DWZ5RDSC5BZKEDQ5BABNUATX5EFJ4GCOENDXULEDVBHH2OKXFKYS5`, mainnet) has one admin: `GAZAA5GXBEFPTKSEZJJASWVLB7NA4D2NZL2RYCZOLWE4VEOQGJOI52VQ`, a classic account with five signers of weight 1, thresholds 3/3/3 and master weight 0. That admin can change the fee and amplification of every pool the factory deployed, move the fee receiver, register new pool code and hand the factory to someone else. On 10 Dec 2026 three of the five keys signed `set_new_fee` on a mainnet pool.

On Curve's EVM sidechains the same powers sit behind the Curve DAO: a vote on Ethereum is broadcast to each chain, where a Relayer passes it to one of three Agents (OWNERSHIP, PARAMETER, EMERGENCY) ([curvefi/curve-xgov](https://github.com/curvefi/curve-xgov)). Soroban has nothing like it. Other Stellar protocols are in the same position; on 22 Dec we read admins that are single keys (Sushi V3, DeFindex, Soroswap aggregator) or small multisigs (Soroswap factory 2-of-3, Zenex 2-of-3, Aquarius router 2-of-3).

Writ is the missing receiving side: a vote on an EVM chain becomes the admin of a Soroban contract.

## Flow

```
Arbitrum Sepolia                                   Stellar testnet
----------------                                   ---------------
Governor vote passes
  -> Broadcaster.broadcast(body, ttl, gas)
       lane = which admin called (msg.sender)
       nonce = next for that lane
       LayerZero V2 send to EID 40600  ---------->  ULN302 verifies (DVN), executor calls
                                                     Relayer.lz_receive
                                                       peer check + endpoint.clear (LayerZero)
                                                       header checks, per-lane nonce order
                                                       Agent.decode(body) via try-call
                                                       scope check of every call
                                                       queue: eta = now + delay[lane]
                                                   (guardian may cancel before eta)
                                                   anyone: Relayer.execute(lane, nonce) at eta
                                                     -> Agent.execute(calls)
                                                          -> Curve pool / factory admin call
```

## Message

```
byte 0       version, 1
byte 1       lane: 0 OWNERSHIP, 1 PARAMETER, 2 EMERGENCY
bytes 2-9    nonce, big-endian u64, its own sequence per lane
bytes 10-17  deadline, big-endian u64, unix seconds
bytes 18-    body: XDR of Vec<Call { target: Address, func: Symbol, args: Vec<Val> }>
```

The Broadcaster treats the body as opaque bytes and stores `keccak256(body)` and the deadline per (lane, nonce). The Relayer stores the same hash, so the record on both chains can be matched without trusting either side's indexer. Curve's own xgov message is a list of `(address, bytes)` EVM calls, which cannot name a Soroban contract, so Writ uses its own body format.

## Contracts

**Broadcaster** (Solidity, `evm/contracts/Broadcaster.sol`). A LayerZero OApp. Three distinct admin addresses fixed at deploy; the lane is derived from `msg.sender`, never from calldata. TTL bounds per lane copy Curve's XYZBroadcaster: EMERGENCY 1 day by default and at most 7, the others 7 days by default and between 1 and 21. After setup its LayerZero owner and delegate are the OWNERSHIP Governor, so only a vote can change where messages go.

**Relayer** (Soroban, `contracts/relayer`). A LayerZero OApp built with LayerZero's own macros, so the generated `lz_receive` checks the executor's auth, checks that the sender is the configured peer for the source chain, and clears the payload at the endpoint before any Writ code runs. A message is therefore processed at most once. Then:

- Per-lane nonce order at queue time: an old nonce fails with `NonceUsed`; a nonce from the future fails with `NonceGap` and reverts, which leaves the LayerZero message verified so it can be delivered again once the earlier one arrives.
- The body is decoded by the Agent through a try-call. Bytes that are not a list of calls, an empty list, more than 8 calls, or any call outside the lane's scope table are recorded `Rejected` with a reason code, and the lane moves on. A bad body can never block a lane.
- A deadline that ends before the delay does is recorded `Expired` on arrival. A deadline more than 21 days away, which the Broadcaster never sets, is recorded `Rejected` with reason 117 `DeadlineTooFar` (v3).
- Otherwise the item is `Queued` with `eta = now + delay[lane]`.
- `execute(lane, nonce)` is open to anyone after the eta and before the deadline, only for the lowest unfinished nonce of that lane. If any call fails the whole transaction reverts and the item stays `Queued`, so nobody can burn a valid decision by running it at a bad moment.
- `cancel(lane, nonce)` needs the guardian's auth and works only before the eta.
- `skip(src_eid, nonce)` needs the guardian's auth too. It skips the next LayerZero nonce from the peer, for a message the DVN never verifies, which would otherwise hold back every later message on all three lanes. The endpoint lets an OApp skip a nonce nobody has sent yet, so since v4 the Relayer only calls it while `pending_inbound_nonces` is not empty: a later nonce is verified, so the skipped one was sent. Otherwise it fails with 118 `NothingToSkip`. A skipped message can no longer be verified, and its lane waits for that lane nonce, so anyone can send the same bytes again with `Broadcaster.resend(lane, nonce, body, gas)` (v4). The guardian has no other power: it can stop decisions, never make one.
- `expire(lane, nonce)` is open to anyone after the deadline.
- After an item is settled the lane's execution pointer moves past finished items, at most 32 per call; `advance(lane)` is open to anyone and continues from there.

**Agent** (Soroban, `contracts/agent`). Holds the admin role on the targets. `execute(calls)` requires the Relayer's auth; Soroban counts a direct contract caller as authorized, so this passes only when the Relayer itself is calling. The Agent never calls `authorize_as_current_contract` and has no `__check_auth`, so its authority does not reach past the contract it calls directly. Its Relayer is fixed at deploy. `decode(body)` converts every element of the list, so a body of the wrong shape fails inside the Relayer's try-call and is recorded as `Rejected`.

Why one Agent and not three: Curve's Stellar factory has a single admin for itself and every pool. Three Agent contracts would give no separation at the target, because only one of them can be the factory admin. The separation lives in the Relayer instead, as a scope table per lane:

| Lane | Delay on testnet | May call |
|---|---|---|
| OWNERSHIP | 900 s | factory: accept/commit/revert_transfer_ownership, set_fee_receiver, register_implementation, set_implementation_deployable; pool: set_new_fee, ramp_a, stop_ramp_a |
| PARAMETER | 300 s | pool: set_new_fee, ramp_a, stop_ramp_a |
| EMERGENCY | 0 | pool: stop_ramp_a |

Delays are minutes so the demo can be recorded. A production deployment would use days. The bounds in code are 60 s to 14 days, below the Broadcaster's longest message lifetime of 21 days, and EMERGENCY must be 0.

Soroban refuses re-entry at any depth, so Curve's pattern of an Agent calling back into its Relayer to reconfigure it is impossible here. Writ's own settings (delays, guardian, scope table) are fixed at deploy. Changing them means deploying a new Agent and Relayer and moving the factory admin to the new Agent with two OWNERSHIP decisions: `commit_transfer_ownership(new agent)` through the old path, then `accept_transfer_ownership()` through the new one (`npm run retire`, deploy, `npm run vote -- move-admin <agent> --previous`, then `npm run vote -- take-over` or `accept-ownership`). This path ran on testnet twice on 23 Dec 2026, from v2 to v3 and from v3 to v4; all four votes are in `evidence/runs.json`.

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

`npm run status` checks these against testnet state.

## Handover

1. The current admin (on testnet, a 3-of-5 multisig set up like the mainnet one) calls `factory.commit_transfer_ownership(agent, deadline)` with three signatures.
2. An OWNERSHIP vote on Arbitrum Sepolia sends `factory.accept_transfer_ownership()`. After the delay anyone executes it, and the factory's admin is the Agent.

From then on the multisig keys have no power over the factory or its pools.

On testnet both steps ran on 22 Dec 2026; the accept vote and its Stellar execution (`1cdcc227...238e`) are in `evidence/runs.json`. The Relayer's owner and endpoint delegate were then removed (`npm run deploy:stellar -- lock`), and the Broadcaster's owner and delegate handed to the OWNERSHIP Governor (`npm run deploy:evm -- handover`).

## Limits

- Testnet only. On testnet one key holds the entire vote supply and is also the EMERGENCY admin. The mechanism is what is being shown, not the decentralisation of the demo DAO.
- One LayerZero DVN (LayerZero Labs) verifies the Arbitrum Sepolia to Stellar path on testnet, the default. A production deployment should require at least two independent DVNs; Kelp's single-DVN setup is the incident to learn from. The guardian's window exists so a forged message can still be stopped before it runs.
- The Relayer is immutable. If LayerZero redeploys its Stellar endpoint, the factory admin has to move to a new Agent as above, through the old path while it still works.
- The Relayer's receive config is LayerZero's default for Arbitrum Sepolia to Stellar: library ULN302, one required DVN (LayerZero Labs, CB7EWGPR...ZLSA), 5 confirmations, no optional DVNs (`effective_receive_uln_config` and `get_receive_library` on testnet, 22 Dec 2026). With its owner renounced and no delegate, Writ cannot pin or change it, so LayerZero's defaults apply. For the same reason no delegate can skip a LayerZero message. In v2, one that was never verified would have held back every later message from that Broadcaster for good. v3 let the guardian skip it, but also let it skip nonces not yet sent, which v4 closes.
- The guardian is fixed at deploy. Replacing it means a new deployment, as above. It can also cancel the decision that would replace it, so Writ trusts the guardian not to block governance: it should be a multisig held by people other than the voters. On testnet it is one key, and the one veto was sent by our script; nothing watches the queue.
- The guardian cannot cancel an EMERGENCY item: the lane's delay is 0 and `cancel` needs `now < eta`. The scope table limits that lane to `stop_ramp_a`, which can only stop a change.
- An item whose calls always fail blocks later items of the same lane until its deadline passes, then anyone can `expire` it. Curve's xgov audit describes the same behaviour as by design.
- The Relayer's instance, items and scope entries are extended to 30 days when written or used. `npm run keepalive` extends everything, code included, before a quiet period.

## History

- **v3, replaced by v4 on 23 Dec 2026.** Agent `CAY73TY7NG2G3CU7TL65D4HQRP63GEXAPBBAM7I2VV6W7RO3ATKM74JE`, Relayer `CBXTO6EDTB734X6KBJVWQGKWMOHEMO3ZRVJRK2IJDKSP7EDTEFNANRG6`. It held Curve's testnet admin from 23 Dec 04:34 to 06:50 UTC. Our third review ([REVIEW.md](REVIEW.md), items 8 to 12) found that its `skip` let the guardian skip nonces nobody had sent, which would have stopped every lane for good, that a skipped message stopped its lane because it could not be sent again, and that two passed proposals could run in reverse order inside the execution window. The admin fees withdrawn in v3 stay in its Agent. The factory admin moved to the v4 Agent through the upgrade path above.

- **v2, replaced by v3 on 23 Dec 2026.** Agent `CABR2L5JCLGGF77JA7JEDH2ADU535Q36F6ZQA67PUKM5YRGFRNSBMXGP`, Relayer `CAYZJXB5GWSAS6DMSBQVI6BARA4N62KDSPCBWXTVYXD5Z6KKAJQ22AC5`. It held Curve's testnet admin from 22 Dec. Our second review ([REVIEW.md](REVIEW.md)) found the issues v3 fixes: no upper bound on a message deadline, a lane delay longer than any message lifetime, no way to skip a LayerZero nonce once locked, and Governor proposals that never expire. v2 also showed the blocked-lane case live: its PARAMETER `ramp_a` was queued before Curve's minimum ramp time and Curve refused it with 10203. The admin moved to v3 before that time came, so it can no longer run; anyone can expire it after its deadline, 30 Dec 2026 02:10 UTC. The factory admin moved to the v3 Agent through the upgrade path above.

- **v1, replaced before it held any power.** Agent `CBD277G3UJDLOBSANUXCQYFCC42MQHPH3NDJ6OX2GD7H242WAOJRXONX`, Relayer `CDAGTGGQZWZ7P6V3KUDHMSMNJNKESF2BYPNYUKH4MAWZT3VCY74VUN6R`. A review found that a body made of valid XDR whose elements are not calls passed `Agent.decode` and failed later, outside the try-call, so its nonce would never queue and its lane would stop for good. v2 converts every element inside the try-call (test `wrong_element_body_is_rejected`), caps how far one call moves the execution pointer, extends scope entries when they are used, and drops the unreachable `set_relayer`. Curve's testnet multisig had committed the handover to the v1 Agent; it re-committed it to the v2 Agent before any vote landed.
- **Ethereum Sepolia, abandoned for Arbitrum Sepolia.** The first EVM side ran on Ethereum Sepolia. On 22 Dec 2026 none of three Sepolia to Stellar messages was delivered for hours (5M and 200k gas, default config; hashes under `sepolia.undelivered` in `deployments/testnet.json`), while Arbitrum Sepolia to Stellar messages were delivered the same day. LayerZero Scan indexed all three later that day, at 15:19 UTC, after we had removed the Sepolia peer: the two v1 messages show the DVN verified them and the destination simulation reverted, and the v2 one is blocked as "Not Initializable". The vote moved to Arbitrum Sepolia. The Stellar contracts did not change: the Relayer's peer moved from EID 40161 to 40231 before it was locked.
