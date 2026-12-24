// Small shared pieces: icons, status pills, hash rows with copy and explorer buttons.
import { esc, short } from "./format";
import type { State } from "./store";

// Lucide icons (ISC licence), 1.5 px stroke.
const PATHS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  shieldX:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m14.5 9.5-5 5"/><path d="m9.5 9.5 5 5"/>',
  shieldCheck:
    '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  box: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  menu: '<path d="M4 12h16"/><path d="M4 18h16"/><path d="M4 6h16"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  vote: '<path d="m9 12 2 2 4-4"/><path d="M5 7c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v12H5V7Z"/><path d="M22 19H2"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  play: '<path d="M6 3 20 12 6 21z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  terminal: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
};
export type IconName = keyof typeof PATHS;

export const icon = (name: IconName, size = 16) =>
  `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;

const PILL: Record<State, { cls: string; icon: IconName; word: string }> = {
  executed: { cls: "ok", icon: "check", word: "Executed" },
  waiting: { cls: "live", icon: "clock", word: "Queued" },
  inflight: { cls: "live", icon: "clock", word: "In flight" },
  refused: { cls: "bad", icon: "shieldX", word: "Refused" },
  cancelled: { cls: "bad", icon: "ban", word: "Cancelled" },
  expired: { cls: "bad", icon: "ban", word: "Expired" },
};
export const stateWord = (s: State) => PILL[s].word;
export const pill = (s: State) => `<span class="pill pill-${PILL[s].cls}">${icon(PILL[s].icon, 14)}${PILL[s].word}</span>`;

/** A recorded value: truncated mono text, a copy button and, when given, an explorer button. */
export function hash(value: string, href?: string, what = "value", where = "explorer"): string {
  const full = esc(value);
  return `<span class="hash"><code title="${full}">${esc(short(value))}</code><button type="button" class="ib" data-copy="${full}" aria-label="Copy ${esc(what)}">${icon("copy")}</button>${
    href
      ? `<a class="ib" href="${esc(href)}" target="_blank" rel="noopener" aria-label="Open ${esc(what)} on ${esc(where)}">${icon("external")}</a>`
      : ""
  }</span>`;
}

/** An external link in text: the words, then an icon, never an arrow glued to the text. */
export const ext = (href: string, text: string) =>
  `<a class="ext" href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}${icon("external", 14)}</a>`;

/** A button-shaped link. `kind` is primary (green) or secondary (white). */
export const button = (href: string, text: string, kind: "primary" | "secondary" = "primary", arrow = true) =>
  `<a class="btn btn-${kind}" href="${esc(href)}"><span>${esc(text)}</span>${arrow ? icon("arrowRight", 18) : ""}</a>`;

/** A copyable command line. */
export const command = (cmd: string) =>
  `<span class="cmd"><code>${esc(cmd)}</code><button type="button" class="ib" data-copy="${esc(cmd)}" aria-label="Copy the command ${esc(cmd)}">${icon("copy")}</button></span>`;

export const skeleton = (lines = 3) =>
  `<div class="skeleton" aria-hidden="true">${Array.from({ length: lines }, (_, i) => `<span style="--w:${[92, 74, 58, 86, 66][i % 5]}%"></span>`).join("")}</div>`;

// One delegated handler for every copy button on every page.
let announcer: HTMLElement | null = null;
export function installCopy() {
  announcer = document.getElementById("announce");
  document.addEventListener("click", async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-copy]");
    if (!b) return;
    try {
      await navigator.clipboard.writeText(b.dataset.copy!);
    } catch {
      return;
    }
    const before = b.innerHTML;
    b.innerHTML = icon("check");
    b.classList.add("copied");
    if (announcer) announcer.textContent = "Copied";
    setTimeout(() => {
      b.innerHTML = before;
      b.classList.remove("copied");
      if (announcer) announcer.textContent = "";
    }, 1500);
  });
}
