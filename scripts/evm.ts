// Shared EVM helpers (Arbitrum Sepolia): RPC, wallet and compiled artifacts from evm/.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JsonRpcProvider, Wallet, type JsonRpcPayload } from "ethers";
import { ROOT, retry } from "./lib.ts";

export const EVM_RPC = process.env.EVM_RPC ?? "https://sepolia-rollup.arbitrum.io/rpc";

/** For reads: asks again when the public RPC is busy. A revert is an answer and is passed on. */
export class ReadProvider extends JsonRpcProvider {
  async _send(payload: JsonRpcPayload | JsonRpcPayload[]) {
    return retry(async () => {
      const results = await super._send(payload);
      const busy = results.find((r: any) => r.error && !r.error.data && !/revert/i.test(r.error.message)) as any;
      if (busy) throw new Error(busy.error.message);
      return results;
    });
  }
}

export function artifact(name: string) {
  const a = JSON.parse(readFileSync(join(ROOT, "evm", "artifacts", "contracts", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: a.abi, bytecode: a.bytecode };
}

export function evmWallet() {
  const pk = process.env.EVM_PRIVATE_KEY;
  if (!pk) throw new Error("EVM_PRIVATE_KEY is not set (npm run keys)");
  return new Wallet(pk, new JsonRpcProvider(EVM_RPC));
}
