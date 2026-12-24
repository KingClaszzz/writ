# AGENTS.md

Notes for anyone working in this repo.

## What this is

Writ turns a DAO vote on an EVM chain into the admin key of a Soroban contract. A passed vote on Arbitrum Sepolia sends a message over LayerZero V2 to a Relayer on Stellar testnet, which holds it for a delay and then has an Agent run it. On testnet the Agent holds the admin role of Curve's Stellar factory and pool, instantiated from Curve's mainnet wasm. Writ is not affiliated with Curve.

## Layout

```
contracts/          Soroban workspace (rustc 1.90.0, soroban-sdk =25.1.1, wasm32v1-none)
  relayer/          LayerZero OApp: receive, queue, delay, guardian cancel, scope table, execute
  agent/            Holds admin roles; runs calls only when the Relayer is its direct caller
  wasm/             The exact wasm deployed on testnet (hashes in deployments/testnet.json)
  dependencies/     LayerZero's Stellar crates, filled from npm by `npm run resolve` (not committed)
evm/                Hardhat project: Broadcaster (LayerZero OApp), WritGovernor, VoteToken, OpenBallot
scripts/            TypeScript run with tsx: deploy, vote, deliver, status, keepalive
deployments/        testnet.json: every contract id and setup transaction
evidence/           runs.json: every real run, written by scripts/vote.ts, never by hand
api/                ballot.ts, a Vercel function that relays ballots signed in the browser
web/                The open vote and the public record (Vite, static, reads testnet live)
```

## Commands

```
npm install                      script dependencies (root)
npm run status                   read-only health check of the testnet deployment, no keys needed
npm test                         EVM tests (Hardhat) and Soroban tests (cargo)
npm run web                      the record UI on http://localhost:5173

npm run keys                     create testnet keys in .env (prints public addresses only)
npm run curve                    Curve factory + pool on testnet, admin = 3-of-5 multisig
npm run deploy:stellar           Agent + Relayer
npm run deploy:evm               VoteToken, two Governors, Broadcaster, peer to Stellar
npm run deploy:stellar -- peer   peer to Arbitrum Sepolia
npm run deploy:stellar -- lock   drop the deployer's LayerZero owner and delegate roles
npm run deploy:evm -- handover   Broadcaster owner and delegate -> OWNERSHIP Governor
npm run handover                 the multisig commits the Agent as future factory admin
npm run vote -- <action>         one decision end to end (see the header of scripts/vote.ts)
npm run vote -- resume           continue a run that stopped waiting (evidence/pending.json)
npm run vote -- rescan           refresh LayerZero Scan status of every run in runs.json
npm run retire                   keep the current deployment as `previous`, an older one moves to `history`
npm run fees -- [swaps]          staged swaps from the deployer, then a keyless withdraw_admin_fees
npm run open                     deploy the open demo: a second Writ whose PARAMETER lane is a public ballot
npm run open -- fund             top up the ballot and the relay key with testnet ETH
npm run open -- rounds           read every open round into evidence/open.json (no keys needed)
npm run challenge                27 attempts to take control without keys, writes evidence/challenge.json
npm run deliver -- <arb sep tx>  deliver a message yourself if the LayerZero executor did not
npm run keepalive [days]         extend TTLs of every entry the demo depends on (no keys needed)
```

## Building the Soroban contracts

```
cd contracts
npm install && npm run resolve   # LayerZero crates from npm into ./dependencies
stellar contract build           # or: cargo build --target wasm32v1-none --release
cargo test
```

On Windows, `build-utils-rust resolve` writes `\` into the vendored Cargo.toml path dependencies; `npm run resolve` runs `fix-paths.mjs` afterwards to turn them into `/`. `stellar contract build` (stellar-cli 30.0.1) reproduces the deployed wasm hashes exactly; a plain `cargo build` does not. The workspace must keep `exclude = ["dependencies"]`, otherwise cargo adopts the vendored crates as members and fails on inherited workspace keys. Cargo.lock pins `soroban-spec`, `soroban-spec-rust`, `soroban-sdk-macros` and `soroban-ledger-snapshot` to 25.1.1 because 25.3 needs rustc 1.91.

## Rules

- Every number shown anywhere (README, web, video) comes from a chain read or from `evidence/runs.json`. Do not type results by hand.
- Do not extend TTLs to `max_ttl()`: on testnet it is far larger than on mainnet and the rent makes the transaction exceed the fee limit. Use the fixed 30-day constants.
- Read LayerZero addresses from the registry (`https://metadata.layerzero-api.com/v1/metadata/deployments`) at deploy time; the testnet endpoint was redeployed once in 2026.
- Contract errors use `WritError` codes 101-118 so tests can assert exact codes. Keep them stable; the web app shows their names.
- Curve's wasm has no public license. Instantiate it by hash from what is already on testnet; never copy the bytes into this repo.
- The web page casts ballots through `api/ballot.ts`, which needs `BALLOT_RELAY_KEY` (made by `npm run keys`). In production, set that one variable in Vercel and no other key. In dev, Vite serves the same file.
- `.env` holds testnet keys and is gitignored. Scripts print public addresses only.
