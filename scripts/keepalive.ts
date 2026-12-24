// Extends the TTL of every testnet entry Writ's demo depends on, so the record stays readable
// while judges look at it. Anyone can extend TTLs; this only spends testnet XLM. Without
// STELLAR_DEPLOYER in .env it pays from a fresh account funded by friendbot, so it needs no keys.
//   npm run keepalive [days]   (default 30)
import { Operation, SorobanDataBuilder, Address, Keypair } from "@stellar/stellar-sdk";
import { key, submit, read, sv, log, deployments, server, xdr, LANES, friendbot } from "./lib.ts";

const days = Number(process.argv[2] ?? 30);
const D = deployments();
const me = process.env.STELLAR_DEPLOYER ? key("STELLAR_DEPLOYER") : Keypair.random();
await friendbot(me.publicKey());

const instance = (id: string) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: (xdr.ContractDataDurability as any).persistent }));
const data = (id: string, k: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(id).toScAddress(), key: k, durability: (xdr.ContractDataDurability as any).persistent }));
const code = (hex: string) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hex, "hex") }));

const { factory, pool, tokens } = D.curve;
const keys: xdr.LedgerKey[] = [
  instance(factory),
  instance(pool),
  ...tokens.map((t: any) => instance(t.contract)),
  code("0738851daec0513310d9714f0d2757002f2a1102c22f3b23e9cf340bd1170834"),
  code("a14b7606884d4a493145600c1538052ef7fbd3ab509302c0be54dbeb06c96984"),
];
// Every deployment, current and replaced, so the record of each version stays readable.
if (D.open) keys.push(instance(D.open.factory), instance(D.open.pool));
for (const w of [D.writ, D.open, D.previous, ...(D.history ?? [])].filter((x) => x?.relayer && x.endpoint?.startsWith("C"))) {
  const { relayer, agent, relayerWasm, agentWasm, scopes } = w;
  keys.push(instance(relayer), instance(agent), code(relayerWasm), code(agentWasm));
  keys.push(...scopes.map((s: any) => data(relayer, sv.vec([sv.sym("Allowed"), sv.u32(s.lane), sv.addr(s.target), sv.sym(s.func)]))));
  for (const n of Object.values(LANES)) {
    const [next] = await read(relayer, "nonces", [sv.u32(n)]);
    for (let i = 0n; i < next; i++) keys.push(data(relayer, sv.vec([sv.sym("Item"), sv.u32(n), sv.u64(i)])));
  }
}

// Only entries that exist can be extended. v2 and v3 share the Agent wasm, so drop repeats.
const unique = [...new Map(keys.map((k) => [k.toXDR("base64"), k])).values()];
const live: xdr.LedgerKey[] = [];
for (let i = 0; i < unique.length; i += 100) live.push(...(await server.getLedgerEntries(...unique.slice(i, i + 100))).entries.map((e) => e.key)); // the RPC takes 200 at most
for (let i = 0; i < live.length; i += 50) {
  const batch = live.slice(i, i + 50);
  const op = Operation.extendFootprintTtl({ extendTo: days * 17_280 });
  const r = await submit(me, op, undefined, new SorobanDataBuilder().setReadOnly(batch).build());
  log(`extended ${batch.length} entries to ${days} days`, r.hash);
}
log(`${live.length} of ${unique.length} entries found and extended`);
