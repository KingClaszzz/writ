// The two frames around a page: the site (top nav, footer) and the dashboard (sidebar). Plus their menus.
import { D, link } from "./data";
import { delay, esc } from "./format";
import { S, messages, settled } from "./store";
import { checks, tally } from "./health";
import { decision, msgHref } from "./parts";
import { icon, pill, type IconName } from "./ui";

export const disclaimer = () => {
  const d = D.writ.delays;
  return `Testnet only. The DAO on Arbitrum Sepolia is staged: one key holds the whole vote supply and is also the emergency key. Delays are minutes so a demo fits in one sitting: ${delay(d.OWNERSHIP)} for ownership, ${delay(d.PARAMETER)} for parameters, none for emergency. Writ is not made by or affiliated with Curve or Safe. The Curve contracts on testnet are instantiated from Curve’s mainnet wasm already installed on testnet.`;
};

/** Writ's mark: one cell on the Arbitrum Sepolia side, one on the Stellar side, the second one green. */
export const mark = (size = 24) =>
  `<svg class="mark-svg" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><rect x="1.75" y="12.25" width="10" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="12.25" y="1.75" width="10" height="10" rx="2.5" fill="var(--green)" stroke="currentColor" stroke-width="1.5"/></svg>`;

export const APP_PAGES: { id: string; href: string; label: string; icon: IconName; text: string }[] = [
  { id: "overview", href: "#/app", label: "Overview", icon: "grid", text: "Each lane’s delay and queue, the latest message, the factory admin" },
  { id: "messages", href: "#/app/messages", label: "Messages", icon: "list", text: "Every message, its five steps and the proof for each" },
  { id: "keys", href: "#/app/keys", label: "Keys and powers", icon: "key", text: "Who can change what, on mainnet and on testnet" },
  { id: "deployment", href: "#/app/deployment", label: "Deployment", icon: "box", text: "Contract ids, wasm hashes and the versions Writ replaced" },
  { id: "health", href: "#/app/health", label: "Health", icon: "activity", text: "Most of what npm run status checks, run live" },
  { id: "security", href: "#/app/security", label: "Security", icon: "shieldCheck", text: "Attacks from an account with no keys, and the refusal each got" },
];

export const SECTIONS: [string, string][] = [
  ["#/problem", "The problem"],
  ["#/proof", "Proof"],
  ["#/how", "How it works"],
  ["#/security", "Security"],
  ["#/run", "Run it"],
];

// ---------- site ----------

export function siteNav(): string {
  const items = APP_PAGES.map(
    (p) => `<li><a class="menu-item" href="${p.href}">${icon(p.icon, 20)}<span><span class="menu-title">${esc(p.label)}</span><span class="menu-text">${esc(p.text)}</span></span></a></li>`,
  ).join("");
  return `<header class="nav" id="nav">
    <div class="wrap nav-in">
      <a class="brand" href="#/" aria-label="Writ, home">${mark()}<span>Writ</span></a>
      <nav class="nav-links" aria-label="Main">
        <ul>
          <li class="has-menu">
            <button type="button" class="nav-link" id="dash-btn" aria-expanded="false" aria-controls="dash-menu">Dashboard${icon("chevronDown", 16)}</button>
            <div class="menu" id="dash-menu" hidden>
              <ul class="menu-list">${items}</ul>
              <div class="menu-side" id="menu-live">${menuLive()}</div>
            </div>
          </li>
          <li><a class="nav-link" href="#/proof" data-nav="proof">Proof</a></li>
          <li><a class="nav-link" href="#/how" data-nav="how">How it works</a></li>
          <li><a class="nav-link" href="#/security" data-nav="security">Security</a></li>
          <li><a class="nav-link" href="#/run" data-nav="run">Run it</a></li>
        </ul>
      </nav>
      <div class="nav-end">
        <a class="nav-text" href="#/app/health">Health</a>
        <a class="btn btn-primary btn-nav" href="#/app"><span>Open dashboard</span>${icon("arrowRight", 18)}</a>
        <button type="button" class="menu-btn" id="menu-btn" aria-expanded="false" aria-controls="sheet">${icon("menu", 20)}<span>Menu</span></button>
      </div>
    </div>
    <div class="sheet" id="sheet" hidden>
      <div class="wrap">
        <p class="sheet-h">Dashboard</p>
        <ul class="sheet-list">${APP_PAGES.map((p) => `<li><a href="${p.href}">${icon(p.icon, 20)}${esc(p.label)}</a></li>`).join("")}</ul>
        <p class="sheet-h">On this page</p>
        <ul class="sheet-list">${SECTIONS.map(([h, t]) => `<li><a href="${h}">${esc(t)}</a></li>`).join("")}</ul>
      </div>
    </div>
  </header>`;
}

/** The right side of the Dashboard menu: what the Relayer holds right now. */
export function menuLive(): string {
  const list = messages();
  const latest = list[0];
  const c = S.core;
  const ledger = `<p class="menu-meta">Stellar testnet, ledger <span class="num" data-ledger="testnet">${c ? c.ledger.toLocaleString("en-US") : ""}</span></p>`;
  let body: string;
  if (!settled()) body = `<p class="menu-kicker">Latest message</p><p class="menu-text">Reading the Relayer on Stellar testnet.</p>`;
  else if (latest) body = `<p class="menu-kicker">Latest message</p>${pill(latest.state)}<p class="menu-decision">${esc(decision(latest))}</p><a class="link-arrow" href="${msgHref(latest)}">Open it${icon("arrowRight", 16)}</a>`;
  else body = `<p class="menu-kicker">Latest message</p><p class="menu-decision">No message on this deployment yet.</p><a class="link-arrow" href="#/app">See the lanes${icon("arrowRight", 16)}</a>`;
  return `${body}${ledger}`;
}

export function siteFooter(): string {
  const col = (h: string, items: [string, string, boolean?][]) =>
    `<div class="foot-col"><h2 class="foot-h">${esc(h)}</h2><ul>${items
      .map(([href, t, out]) => `<li><a href="${esc(href)}"${out ? ' target="_blank" rel="noopener"' : ""}>${esc(t)}${out ? icon("external", 14) : ""}</a></li>`)
      .join("")}</ul></div>`;
  const e = D.evm ?? {};
  const explorers: [string, string, boolean][] = [
    [link.stellarContract(D.writ.relayer), "Relayer", true],
    [link.stellarContract(D.writ.agent), "Agent", true],
    [link.stellarContract(D.curve.factory), "Curve factory", true],
  ];
  if (e.broadcaster) explorers.push([link.evmAddr(e.broadcaster), "Broadcaster", true]);
  return `<footer class="foot">
    <div class="wrap foot-top">
      <div class="foot-lead">
        <p class="foot-claim">Every admin decision, from the vote to the change on Stellar</p>
        <div class="actions">
          <a class="btn btn-primary" href="#/app"><span>Open dashboard</span>${icon("arrowRight", 18)}</a>
        </div>
      </div>
      <div class="foot-cols">
        ${col("Dashboard", APP_PAGES.map((p) => [p.href, p.label]))}
        ${col("This page", SECTIONS.map(([h, t]) => [h, t]))}
        ${col("Explorers", explorers)}
      </div>
    </div>
    ${strip()}
    <div class="wrap foot-base">
      <p class="foot-word" aria-hidden="true">Writ</p>
      <p class="foot-note">${esc(disclaimer())}</p>
    </div>
  </footer>`;
}

/** A band of cells with a stepped green path through it: the route a message takes, drawn once. */
function strip(): string {
  const cols = 48, rows = 4;
  const on = new Set<number>();
  // A message's route, left (Arbitrum Sepolia) to right (Stellar): runs of cells that step between rows.
  const runs: [number, number, number][] = [
    [3, 2, 3], [6, 1, 2], [8, 1, 1], [12, 3, 2], [14, 2, 1], [19, 0, 2], [21, 1, 1],
    [26, 2, 3], [29, 3, 1], [33, 1, 2], [35, 0, 1], [40, 2, 2], [42, 1, 1], [45, 3, 2],
  ];
  for (const [c, r, len] of runs) for (let i = 0; i < len; i++) on.add(r * cols + c + i);
  const grey = new Set<number>();
  for (let i = 0; i < cols * rows; i++) if ((i * 7 + Math.floor(i / cols) * 3) % 5 < 2) grey.add(i);
  const cells = Array.from({ length: cols * rows }, (_, i) => `<span${on.has(i) ? ' class="on"' : grey.has(i) ? ' class="g"' : ""}></span>`).join("");
  return `<div class="foot-strip" aria-hidden="true"><div class="strip-cells" style="--cols:${cols}">${cells}</div></div>`;
}

// ---------- dashboard ----------

export function appSidebar(): string {
  return `<aside class="side" aria-label="Dashboard">
    <div class="side-top">
      <a class="brand" href="#/" aria-label="Writ, back to the site">${mark()}<span>Writ</span></a>
      <span class="net">Testnet</span>
      <button type="button" class="menu-btn side-menu-btn" id="side-btn" aria-expanded="false" aria-controls="side-nav">${icon("menu", 20)}<span>Menu</span></button>
    </div>
    <nav class="side-nav" id="side-nav" aria-label="Dashboard pages">
      <ul>${APP_PAGES.map(
        (p) =>
          `<li><a href="${p.href}" data-nav="${p.id}">${icon(p.icon, 18)}<span>${esc(p.label)}</span>${p.id === "messages" ? '<span class="count" id="side-count"></span>' : p.id === "health" ? '<span class="count" id="side-health"></span>' : ""}</a></li>`,
      ).join("")}</ul>
      <div class="side-foot">
        <p>Stellar testnet ledger <span class="num" data-ledger="testnet"></span></p>
        <p>Read <span data-read>not yet</span>, again every 15 s</p>
        <a class="side-back" href="#/">${icon("arrowLeft", 16)}Back to the site</a>
      </div>
    </nav>
  </aside>`;
}

/** Badges in the sidebar and the menu's live panel, updated in place after each read. */
export function updateChrome() {
  const n = document.getElementById("side-count");
  if (n) n.textContent = settled() ? String(messages().length) : "";
  const h = document.getElementById("side-health");
  if (h) {
    const t = tally(checks());
    h.textContent = t.done ? `${t.pass}/${t.total}` : "";
    h.classList.toggle("is-bad", t.done && t.fail > 0);
  }
  const live = document.getElementById("menu-live");
  if (live && !live.matches(":hover, :focus-within")) live.innerHTML = menuLive();
}

// ---------- behaviour ----------

export function installMenus() {
  // Small screens: the site menu and the dashboard menu share one pattern.
  const toggles: [string, string][] = [
    ["menu-btn", "sheet"],
    ["side-btn", "side-nav"],
  ];
  document.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    for (const [b, p] of toggles) {
      const btn = document.getElementById(b), panel = document.getElementById(p);
      if (!btn || !panel) continue;
      if (btn.contains(t)) {
        setSheet(btn, panel, btn.getAttribute("aria-expanded") !== "true");
        return;
      }
      if (panel.contains(t) && t.closest("a")) setSheet(btn, panel, false);
    }
    const db = document.getElementById("dash-btn"), dm = document.getElementById("dash-menu");
    if (db && dm) {
      if (db.contains(t)) setMenu(db.getAttribute("aria-expanded") !== "true");
      else if (!dm.contains(t) || t.closest("a")) setMenu(false);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const db = document.getElementById("dash-btn");
    if (db?.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      db.focus();
    }
    for (const [b, p] of toggles) {
      const btn = document.getElementById(b), panel = document.getElementById(p);
      if (btn && panel && btn.getAttribute("aria-expanded") === "true") {
        setSheet(btn, panel, false);
        btn.focus();
      }
    }
  });
  // A mouse opens the Dashboard menu on hover, like the reference; short delays stop it flickering.
  let timer = 0;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    if (!(e.target as HTMLElement).closest(".has-menu")) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => setMenu(true), 80);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse") return;
    const from = (e.target as HTMLElement).closest(".has-menu");
    const to = (e.relatedTarget as HTMLElement | null)?.closest?.(".has-menu");
    if (from && !to) {
      clearTimeout(timer);
      timer = window.setTimeout(() => setMenu(false), 160);
    }
  });
  document.addEventListener("focusout", (e) => {
    const li = (e.target as HTMLElement).closest(".has-menu");
    if (li && e.relatedTarget && !li.contains(e.relatedTarget as Node)) setMenu(false);
  });
}

export function closeMenus() {
  setMenu(false);
  for (const [b, p] of [
    ["menu-btn", "sheet"],
    ["side-btn", "side-nav"],
  ]) {
    const btn = document.getElementById(b), panel = document.getElementById(p);
    if (btn && panel && btn.getAttribute("aria-expanded") === "true") setSheet(btn, panel, false);
  }
}

function setMenu(open: boolean) {
  const b = document.getElementById("dash-btn"), m = document.getElementById("dash-menu");
  if (!b || !m) return;
  if ((b.getAttribute("aria-expanded") === "true") === open) return;
  b.setAttribute("aria-expanded", String(open));
  if (open) {
    const live = document.getElementById("menu-live");
    if (live) live.innerHTML = menuLive();
  }
  m.hidden = !open;
}

function setSheet(btn: HTMLElement, panel: HTMLElement, open: boolean) {
  btn.setAttribute("aria-expanded", String(open));
  btn.querySelector("span")!.textContent = open ? "Close" : "Menu";
  panel.toggleAttribute("data-open", open);
  if (panel.id === "sheet") panel.hidden = !open;
  document.body.classList.toggle("menu-open", open);
}
