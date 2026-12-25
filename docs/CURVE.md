# Curve as the first case

Why Writ was built against Curve, what we read on mainnet, and what Curve would have to do to use it. Writ is not affiliated with Curve.

## Who holds the keys today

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

## Curve's real DAO, on a mainnet fork

[`evm/test/CurveFork.test.ts`](../evm/test/CurveFork.test.ts) forks Ethereum mainnet at block 26,690,000 (23 Dec 2026) and puts Writ's Broadcaster under Curve DAO's real contracts. Nothing is sent to mainnet.

- The Broadcaster's three admins are the ones Curve's own broadcaster (`0xDa00628311FD4f37bCA15b4fbc7F7cc1DDbfca57`) returns from `admins()`: the Ownership Agent `0x40907540d8a6C65c637785e8f8B742ae6b0b9968`, the Parameter Agent `0x4EEb3bA4f221cA16ed4A0cC7254E2E32DF948c5f` and the emergency Safe `0x467947EE34aF926cF1DCac093870f613C96B1E0c`.
- A passed vote is run the way Aragon runs it: the Ownership Voting app (`0xE478de485ad2fe566d49342Cbd03E49ed7DB3356`, which holds `EXECUTE_ROLE` on the Ownership Agent) calls `Agent.execute(target, value, data)`.
- Through that path the Ownership Agent sets the Broadcaster's peer and picks LayerZero Labs' DVN for Stellar mainnet (EID 30600). LayerZero's default there is a dead DVN, so nothing can be sent until the sender picks one. Then it calls `broadcast`. LayerZero's real EndpointV2 emits `PacketSent` to EID 30600 with lane 0 in the header. The quoted fee was about 0.000054 ETH.
- The Parameter Agent's vote gets lane 1. The Parameter vote cannot use the Ownership Agent (Aragon refuses with `APP_AUTH_FAILED`), and any other caller gets `NotAdmin`.

What this does not show: a Writ Relayer on Stellar mainnet with its own pinned DVNs, and the ETH each Agent would need to pay LayerZero (both held none at that block).

## What adopting it would take

1. On Stellar mainnet: deploy an Agent and Relayer with Curve's three lanes, a scope table, delays in days, a guardian multisig, and at least two DVNs pinned before the Relayer is locked.
2. On Ethereum: deploy the Broadcaster with Curve's three admins as above, then one Ownership vote to set its peer and DVNs.
3. Curve's Stellar multisig calls `commit_transfer_ownership(Agent)`. An Ownership vote sends `accept_transfer_ownership()` and `set_fee_receiver(Agent)`, as on testnet.
