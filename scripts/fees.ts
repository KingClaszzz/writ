// Shows where the pool's admin fees go. Staged: the swaps come from our own deployer account,
// because the testnet pool has no other traders. Then a fresh account with no role calls
// withdraw_admin_fees, which needs no signature and pays the factory's fee_receiver.
//   npm run fees -- [swaps]   (default 4 swaps of 10,000 tokens, alternating direction)
import { Keypair } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, key, invoke, read, sv, log, deployments, friendbot } from "./lib.ts";

const D = deployments();
const { pool, factory, tokens } = D.curve;
const n = Number(process.argv[2] ?? 4);
const me = key("STELLAR_DEPLOYER");
const UNIT = 10_000_000n;
const s = (x: bigint[]) => x.map(String);
const balances = (who: string) => Promise.all(tokens.map((t: any) => read(t.contract, "balance", [sv.addr(who)]) as Promise<bigint>));

const receiver: string = await read(factory, "fee_receiver");
log("fee receiver", receiver, receiver === D.writ.agent ? "(the Writ Agent)" : "");
const swaps: string[] = [];
for (let k = 0; k < n; k++) {
  const [i, j] = k % 2 ? [1, 0] : [0, 1];
  const r = await invoke(me, pool, "exchange", [sv.addr(me.publicKey()), sv.u32(i), sv.u32(j), sv.i128(10_000n * UNIT), sv.i128(0n), sv.addr(me.publicKey())]);
  swaps.push(r.hash);
  log(`swap ${i} -> ${j}`, r.hash);
}
const owed: bigint[] = await Promise.all([0, 1].map((i) => read(pool, "admin_balances", [sv.u32(i)])));
const before = await balances(receiver);
const anyone = Keypair.random();
await friendbot(anyone.publicKey());
const w = await invoke(anyone, pool, "withdraw_admin_fees", []);
const after = await balances(receiver);
log("withdrawn by", anyone.publicKey(), w.hash, "receiver balances", s(before), "->", s(after));

writeFileSync(
  join(ROOT, "evidence", "fees.json"),
  JSON.stringify({ ranAt: new Date().toISOString(), staged: "swaps sent from our own deployer account", pool, factory, receiver, swaps, adminBalances: s(owed), withdrawnBy: anyone.publicKey(), withdrawTx: w.hash, receiverBefore: s(before), receiverAfter: s(after) }, null, 2) + "\n",
);
