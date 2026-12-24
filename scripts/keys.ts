// Creates the testnet keys Writ's scripts use and appends them to .env (never printed).
// Prints only public addresses. Run once: npm run keys
import { Keypair } from "@stellar/stellar-sdk";
import { Wallet } from "ethers";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.ts";

const envPath = join(ROOT, ".env");
const current = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const has = (k: string) => new RegExp(`^${k}=`, "m").test(current);

const stellar = [
  "STELLAR_DEPLOYER", // deploys contracts, holds test tokens, delivers messages if needed
  "STELLAR_GUARDIAN", // can only cancel queued items before their eta
  "CURVE_ADMIN", // the testnet copy of Curve's factory admin: a classic 3-of-5 multisig
  "CURVE_SIGNER_1",
  "CURVE_SIGNER_2",
  "CURVE_SIGNER_3",
  "CURVE_SIGNER_4",
  "CURVE_SIGNER_5",
  "TOKEN_ISSUER", // issues the two test assets in the pool
];

let added = "";
for (const k of stellar) {
  if (!has(k)) added += `${k}=${Keypair.random().secret()}\n`;
}
if (!has("EVM_PRIVATE_KEY")) added += `EVM_PRIVATE_KEY=${Wallet.createRandom().privateKey}\n`;
// Pays gas for ballots visitors sign on the web page. Holds a little testnet ETH and no role anywhere.
if (!has("BALLOT_RELAY_KEY")) added += `BALLOT_RELAY_KEY=${Wallet.createRandom().privateKey}\n`;
if (added) appendFileSync(envPath, (current && !current.endsWith("\n") ? "\n" : "") + added);

const env = Object.fromEntries(
  readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
for (const k of stellar) console.log(k.padEnd(18), Keypair.fromSecret(env[k]).publicKey());
console.log("EVM deployer".padEnd(18), new Wallet(env.EVM_PRIVATE_KEY).address);
console.log("ballot relay".padEnd(18), new Wallet(env.BALLOT_RELAY_KEY).address);
