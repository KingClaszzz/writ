// Formatting for the record: hashes, times, durations, Curve units. Plus HTML escaping.
import { ARG_NAMES, D, nameOf } from "./data";
import type { Call } from "./chain";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Middle truncation with one ellipsis: G/C keys 4…4, Stellar tx 6…4, EVM 0x + 6…4. */
export function short(s: string | null | undefined): string {
  if (!s) return "";
  if (/^0x/i.test(s)) return s.length > 14 ? `${s.slice(0, 8)}…${s.slice(-4)}` : s;
  if (/^[GC][A-Z2-7]{55}$/.test(s)) return `${s.slice(0, 4)}…${s.slice(-4)}`;
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 2026-12-22 05:09:08 UTC */
export function utc(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}
export const utcTime = (sec: number) => utc(sec).slice(11);
export const utcDate = (sec: number) => utc(sec).slice(0, 10);
export const local = (sec: number) => new Date(sec * 1000).toString();

/** 45s, 2m 14s, 1h 02m */
export function dur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

/** A configured delay, in words: 15 min, 5 min, none. */
export const delay = (sec: number) => (sec <= 0 ? "none" : sec % 60 === 0 ? `${sec / 60} min` : dur(sec));

export function ago(sec: number, now = Date.now() / 1000): string {
  const d = now - sec;
  if (d < 0) return `in ${dur(-d)}`;
  if (d < 5) return "just now";
  return `${dur(d)} ago`;
}

export const int = (n: number | bigint) => Number(n).toLocaleString("en-US");

// Curve units: fee and multiplier are scaled by 1e10, A by 100, tokens have 7 decimals.
const trim = (s: string) => s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
export const pct = (fee: bigint | string | number) => `${trim((Number(fee) / 1e8).toFixed(6))}%`;
export const mult = (m: bigint | string | number) => `${trim((Number(m) / 1e10).toFixed(4))}×`;
export const amp = (aPrecise: bigint | string | number) => trim((Number(aPrecise) / 100).toFixed(2));
export const tokens = (raw: bigint | string | number) => trim((Number(raw) / 1e7).toFixed(7));

export function label(id: string): string {
  return nameOf(id) ?? short(id);
}

/** The decision in words, from the decoded calls. */
export function describeCall(c: Call): string {
  const a = c.args.map((x) => x.value);
  switch (c.func) {
    case "set_new_fee":
      return `Set the pool fee to ${pct(a[0])} and the off-peg multiplier to ${mult(a[1])}`;
    case "ramp_a":
      return `Ramp the pool’s A to ${a[0]} by ${utc(Number(a[1]))}`;
    case "stop_ramp_a":
      return "Stop the pool’s A ramp";
    case "accept_transfer_ownership":
      return "Accept admin of the Curve factory";
    case "commit_transfer_ownership":
      return `Propose ${label(a[0])} as the next factory admin`;
    case "revert_transfer_ownership":
      return "Withdraw the pending factory admin transfer";
    case "set_fee_receiver":
      return `Send factory fees to ${label(a[0])}`;
    case "register_implementation":
      return `Register a ${a[0]}-coin pool implementation`;
    case "set_implementation_deployable":
      return `Mark ${a[0]}-coin implementation ${a[1]} as ${a[2] === "true" ? "deployable" : "not deployable"}`;
  }
  return `Call ${c.func} on ${label(c.target)}`;
}

export const describeCalls = (calls: Call[]) => calls.map((c, i) => (i ? describeCall(c).replace(/^./, (x) => x.toLowerCase()) : describeCall(c))).join("; then ");

export function argName(func: string, i: number): string {
  return ARG_NAMES[func]?.[i] ?? `arg${i}`;
}

/** A human reading next to a raw argument, when the unit is known. */
export function argHint(func: string, i: number, value: string): string {
  if (func === "set_new_fee") return i === 0 ? pct(value) : mult(value);
  if ((func === "ramp_a" && i === 1) || (func === "commit_transfer_ownership" && i === 1)) return utc(Number(value));
  if (/^[GC][A-Z2-7]{55}$/.test(value)) return nameOf(value) ?? "";
  return "";
}

export const laneDelay = (lane: number) => Object.values(D.writ.delays)[lane];
