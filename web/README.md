# Writ web

The landing page and the dashboard for Writ. This is a static site with one server function, [`../api/ballot.ts`](../api/ballot.ts), which puts ballots from the open vote on chain. It reads the Writ contracts on Stellar testnet and Arbitrum Sepolia live, and shows every governance message, from the vote to the change on Curve's testnet contracts.

## Run

```
npm install
npm run dev       # http://localhost:5173
npm run build     # type-checks, then writes dist/
npm run preview   # serves dist/
```

`dist/` is plain static files with relative paths and hash routes, so everything except voting works on any static host. On Vercel, import the repository root: `vercel.json` builds this folder and serves the function. Voting needs `BALLOT_RELAY_KEY` there, and in `../.env` for `npm run dev`.

## Routes

| Route | What it shows |
|---|---|
| `#/` | The landing page: the open vote, who holds Curve's admin on mainnet and on testnet, how a decision travels, the challenge result, and the commands to run |
| `#/app` | Overview of the three lanes and the latest message |
| `#/app/messages` | Every message. Filters live in the URL: `?status=executed`, `waiting` or `stopped`, and `?lane=ownership`, `parameter` or `emergency` |
| `#/app/m/<lane>-<nonce>` | One message on the live Relayer, for example `#/app/m/ownership-0`. A message on an earlier Relayer starts with its version: `#/app/m/v2-parameter-0`. It shows: the five steps with times and links; the before and after reads; the decoded calls with the raw XDR; the Relayer's checks; every transaction |
| `#/app/keys` | Who holds which power, read live. Includes Curve's mainnet admin and every privileged role, mapped to SDF's security standard |
| `#/app/deployment` | Every contract id, the wasm hashes checked against the live instances, and every earlier version |
| `#/app/health` | Most of what `npm run status` checks, run in the browser |
| `#/app/security` | The last `npm run challenge` result |

## Where the data comes from

Nothing on the page is typed by hand. Each value says where it was read.

- **Stellar testnet, live.** Read with `simulateTransaction` from `https://soroban-testnet.stellar.org`. Refreshed every 15 s while the tab is visible.
  - Relayer: `nonces`, `item`, `delay`, `guardian`, `agent`, `owner`, `peer(40231)`, `allowed`. A queued item past its eta is also simulated with `execute(lane, nonce)`, so "ready" means the call would succeed now.
  - Earlier Relayers (the one in `previous`, and any a run names in its `relayer` field): `nonces`, `item`, `peer(40231)`. Each message is read from the Relayer it was sent to.
  - Agent: `relayer`
  - Curve pool and factory: fee, amplification, quote, `admin`, `future_admin`, `fee_receiver`
- **Stellar mainnet, live.** Curve's factory admin, read from `https://mainnet.sorobanrpc.com`.
- **Horizon, mainnet and testnet.** Signers and thresholds of the two 3-of-5 multisig accounts.
- **Arbitrum Sepolia, live.** The Broadcaster's peer, owner and lane admins.
- **LayerZero Scan testnet API.** Message status by Broadcaster, for every Broadcaster on Arbitrum Sepolia in the deployment file.
- **Build time.** These files are read when the site is built. Rebuild after a new run or challenge to include it. Live chain state needs no rebuild.
  - `../deployments/testnet.json`
  - `../evidence/runs.json`
  - `../evidence/challenge.json`
  - `../evidence/fees.json`, shown only when it exists

## Not affiliated

Testnet only. Writ is not made by or affiliated with Curve or Safe. The Curve contracts on testnet are instantiated from the mainnet wasm that Curve already uploaded to testnet.
