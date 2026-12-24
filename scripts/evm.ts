// Shared EVM helpers (Arbitrum Sepolia): RPC, wallet and compiled artifacts from evm/.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JsonRpcProvider, Wallet } from "ethers";
import { ROOT } from "./lib.ts";

export const EVM_RPC = process.env.EVM_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc";

export function artifact(name: string) {
  const a = JSON.parse(readFileSync(join(ROOT, "evm", "artifacts", "contracts", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: a.abi, bytecode: a.bytecode };
}

export function evmWallet() {
  const pk = process.env.EVM_PRIVATE_KEY;
  if (!pk) throw new Error("EVM_PRIVATE_KEY is not set (npm run keys)");
  return new Wallet(pk, new JsonRpcProvider(EVM_RPC));
}
