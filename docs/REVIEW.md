# Security review

This is our own review of Writ, not an external audit. It was done in three passes:
- The first found F1 and led to v2.
- The second, on 23 Dec 2026, found items 1 to 7 and led to v3.
- The third, later on 23 Dec, reviewed the v3 fixes themselves. It found items 8 to 12 and led to v4. Item 8 was a hole that the fix for item 7 opened.

Items 13 and 14 are bugs in our own attack script, and item 15 is one in the open vote's relay. All three were found after v4 was live.

The severities are our own judgement.

| # | Finding | Severity | What changed | Test |
|---|---|---|---|---|
| F1 | A body of valid XDR whose elements are not calls passed `Agent.decode` and failed outside the Relayer's try-call. Its nonce never queued, so its lane stopped for good. | High | v2: `decode` converts every element inside the try-call, so such a body is recorded as `Rejected` (109). | `wrong_element_body_is_rejected` |
| 1 | A PARAMETER decision whose call fails until some later time holds its lane until its deadline, 7 days by default. This happened on v2: `ramp_a` was queued before Curve's minimum ramp time had passed, and Curve refused it with `StateRampTooSoon` (10203). | High | `vote.ts` now runs every call as the Agent before it starts a vote, and refuses to start if a call would fail. PARAMETER decisions now live one day instead of seven. | `failing_head_blocks_until_expired` |
| 2 | The guardian can cancel every OWNERSHIP and PARAMETER decision, including one that would replace the guardian. | Medium | Not changed. Letting the guardian veto a body only once would let a forged message through when it is sent again. This is a trust assumption, listed under Limits: the guardian should be a multisig held by people other than the voters. | - |
| 3 | The deadline in a message header had no upper bound. A forged EMERGENCY message with a deadline of `u64::MAX` and a call that fails would hold its lane forever. | Medium | v3 rejects a message whose deadline is more than 21 days away, the Broadcaster's longest lifetime (`DeadlineTooFar`, 117). | `far_deadline_is_rejected_and_lane_moves_on` |
| 4 | An OpenZeppelin Governor without a timelock keeps a passed proposal executable forever. An old decision could be executed after a newer one and undo it. | Medium | v3's `WritGovernor` expires a passed proposal 7200 blocks (about a day) after its vote ends. | `a passed proposal expires if nobody executes it in time` |
| 5 | The Relayer uses LayerZero's default receive config: one DVN, 5 confirmations. With its owner and delegate removed, nobody can pin it. | Low | Not changed on testnet, where only LayerZero Labs' DVN serves this path. Listed under Limits. A mainnet deployment must pin at least two DVNs before it gives up its owner. | - |
| 6 | The longest lane delay (30 days) was longer than the Broadcaster's longest message lifetime (21 days), so a lane could be set up where every message expires before it can run. | Low | v3 caps lane delays at 14 days. | `constructor_checks` |
| 7 | All three lanes share one LayerZero nonce sequence from the Broadcaster. A message the DVN never verifies holds back every later message, and once the Relayer is locked nobody can skip it. | Medium | v3 adds `skip(src_eid, nonce)`, which only the guardian can call and only on the path from the Relayer's peer. A skipped message can no longer be verified; a message that is already verified still arrives. | `guardian_can_skip_a_stuck_layerzero_nonce` |
| 8 | v3's `skip` passed any nonce to the endpoint. The endpoint only checks that it is the next one, not that it was sent. A guardian could skip nonces nobody had sent yet. When those messages were later sent, the endpoint would refuse to verify them, and with the owner and delegate removed nothing could undo it. Every lane would stop for good. | Critical | v4 calls the endpoint only while a later nonce is already verified (`pending_inbound_nonces` is not empty). That proves the skipped nonce is a message that was sent and is stuck. Otherwise it fails with `NothingToSkip` (118). | `guardian_can_skip_a_stuck_layerzero_nonce` |
| 9 | Even a correct skip removes a message for good. The Relayer takes each lane's nonces in order, and the Broadcaster could not send that lane nonce again, so the skipped message's lane stopped forever. Without the guard from item 8, the guardian could use this to shut the OWNERSHIP lane. | High | v4's Broadcaster has `resend(lane, nonce, body, gas)`. Anyone can call it, and it sends the same bytes again: same lane, nonce, deadline and body, checked against the stored hash. A copy of a message that already arrived is refused on Stellar (`NonceUsed`); a copy past its deadline is recorded as expired, and the lane moves on. | `sends the same bytes again, and only for a message that was sent` |
| 10 | Item 4's expiry window is a day, but a vote takes minutes. Two passed proposals on one Governor could be executed in reverse order inside that window, so the older decision would land last and override the newer one. | Medium | v4's `WritGovernor` numbers proposals as they are made. A proposal made before the last executed one reverts with `OlderThanLastExecuted`. | `an older passed proposal cannot run after a newer one` |
| 11 | The GitHub workflows had no `permissions` block, so their token took the repository default. | Low | Both workflows now ask for `contents: read` only. | - |
| 12 | The Agent's instance TTL was only extended in `execute`, so a long run of rejected messages could let it archive. | Low | `decode` extends it too. Archived entries can be restored by anyone, so this was never permanent. | - |
| 13 | `scripts/challenge.ts` meant to sign with the attacker's own account, but a wrong field check dropped that signature too. A call that needs only the caller's signature would have been shown as refused, so the Stellar half of the earlier results proved less than we said. The contracts were not affected. | Medium | The check is fixed. The script now starts with a control, a call the attacker is allowed to make, and stops if that call is refused. All 27 attempts, run again on v4, are still refused. | the control in `scripts/challenge.ts` |
| 14 | `scripts/challenge.ts` counted any error from the Arbitrum Sepolia RPC as a refusal, so a busy RPC could look like a contract saying no. On the Stellar side a busy RPC did the opposite and was printed as `ALLOWED`. The contracts were not affected, and every refusal in the runs we committed names the contract's own error. | Medium | Only an error from a contract counts as a refusal. The scripts ask a busy RPC again, and an attempt that still gets no answer is reported as that and nothing is recorded. | run against an RPC that fails on purpose |
| 15 | `api/ballot.ts` gave ballots that arrived at the same moment the same nonce. In a test on the live site, 5 of 6 ballots sent together were refused with an error. The relay also answered with a transaction hash before the transaction was in a block, and one RPC took a ballot and dropped it. | Medium | The relay sends one ballot at a time, waits until each one is in a block, sends a dropped one again, and has a second RPC. | on testnet: 12 of 12 together through two relays, 10 of 10 with the main RPC down, and 6 of 6 through an RPC that dropped 4 transactions |

`npm run challenge` tries 27 ways to take control of the live deployment without keys. Its last result is in `evidence/challenge.json`.

## Trust assumptions on testnet

These are not bugs, but a reader should know them:
- **One operator holds every key.** One key holds the whole vote supply, and the Governors use demo settings: threshold 0, a 1-block delay and a vote of about 3 minutes. The same operator holds the EMERGENCY key, the guardian and the keys behind the Curve testnet admin account that handed the factory to Writ.
  - With a real token, the Governors need a real threshold, delay, voting period and quorum, and a timelock.
- **OWNERSHIP is full factory control.** Its scope includes `register_implementation` and `set_implementation_deployable`, which amount to full control of the factory.
- **The OWNERSHIP Governor can stop every lane, and nothing on Stellar can intervene.** It owns the Broadcaster and is its endpoint delegate. A vote that clears the peer or points the send config at a DVN that never verifies would stop all three lanes from Arbitrum. That vote does not pass the Stellar delay or the guardian. It cannot forge or redirect a message, because the Relayer's peer is fixed.
- **The EMERGENCY key is one address with no delay.** Its only call is `stop_ramp_a`, so it can stop any A ramp the DAO passes, as often as it likes.
- **The guardian can stop more than cancel suggests.** It can skip a stuck message on any lane, EMERGENCY included, but only once a later message is verified, and anyone can resend it.

The open vote is a separate deployment (`open` in `deployments/testnet.json`), written after this review and checked by its own tests only:
- **Ballots can be stuffed.** Keys are free, so one person can cast all 40 ballots of a round. The outcome is always one of three fees fixed at deploy.
- **Anyone can spend its balance.** Each round costs one LayerZero fee, and rounds can start two and a half minutes apart. When the balance is gone, rounds stop until someone tops it up. Nothing else is at risk.
- **The relay key pays gas and holds no role.** If it leaks, the loss is the testnet ETH in it.
- **Our deployer key still speaks on its OWNERSHIP lane.** The only call allowed there is `accept_transfer_ownership`, which did its job once and has nothing left to accept.
- **The guardian is the same key as in the main deployment,** so its holder can cancel a round during its 60 seconds.

Not covered by this review: LayerZero's own contracts, Curve's closed-source wasm, and denial of service by spending a lane's messages on calls that are in scope but unwanted, which only the voters can cause.
