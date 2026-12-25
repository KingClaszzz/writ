// Hash router and the two page frames. Every route works on any static host:
// #/ (and #/how, #/run, ... sections), #/app, #/app/messages, #/app/m/[<version>-]<lane>-<nonce>, #/app/keys, #/app/deployment, #/app/health, #/app/security.
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource/dm-mono/400.css";
import "./styles.css";
import { LANES } from "./data";
import { ago, dur } from "./format";
import { S, signature, start, subscribe } from "./store";
import { installCopy } from "./ui";
import { installAttack } from "./attack";
import { installBallot } from "./ballot";
import { mountGrids } from "./grid";
import { H } from "./health";
import { appSidebar, closeMenus, installMenus, siteFooter, siteNav, updateChrome } from "./shell";
import { LANDING_SECTIONS, installHow, landing } from "./views/landing";
import { deploymentPage, healthPage, overviewPage, securityPage } from "./views/app";
import { keysPage, keysSig } from "./views/keys";
import { messagePage, messagesPage } from "./views/record";

const main = document.getElementById("main")!;
const top = document.getElementById("top-slot")!;
const foot = document.getElementById("foot-slot")!;

type Name = "landing" | "overview" | "messages" | "message" | "keys" | "deployment" | "health" | "security" | "missing";
interface Route {
  name: Name;
  id?: string;
  query: URLSearchParams;
  section?: string;
}
const layoutOf = (n: Name) => (n === "landing" || n === "missing" ? "site" : "app");

function msgId(raw: string) {
  // Accept "parameter-0" and "1-0", each with an optional version in front: "v2-parameter-0".
  const parts = raw.toLowerCase().split("-");
  const ver = parts.length > 2 ? `${parts.shift()}-` : "";
  let [lane, nonce] = parts;
  if (nonce === undefined) return raw.toLowerCase();
  if (/^\d$/.test(lane) && LANES[Number(lane)]) lane = LANES[Number(lane)].toLowerCase();
  return `${ver}${lane}-${nonce}`;
}

/** Old addresses from the first version of this site, kept working. */
function legacy(parts: string[], qs: string): string | null {
  const q = qs ? `?${qs}` : "";
  if (parts[0] === "messages" && parts.length === 1) return `#/app/messages${q}`;
  if (parts[0] === "refusals") return "#/app/messages?status=stopped";
  if (parts[0] === "keys" && parts.length === 1) return "#/app/keys";
  if (parts[0] === "m" && parts[1]) return `#/app/m/${parts[1]}`;
  if (parts[0] === "record") return "#/proof";
  if (parts[0] === "keys-today") return "#/problem";
  return null;
}

function parse(): Route {
  const h = location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = h.split("?");
  const query = new URLSearchParams(qs);
  const parts = path.split("/").filter(Boolean);
  const old = legacy(parts, qs);
  if (old) {
    history.replaceState(null, "", old);
    return parse();
  }
  if (parts.length === 0) return { name: "landing", query };
  if (parts.length === 1 && LANDING_SECTIONS.has(parts[0])) return { name: "landing", query, section: parts[0] };
  if (parts[0] === "app") {
    const [, page, id] = parts;
    if (!page) return { name: "overview", query };
    if (page === "messages" && !id) return { name: "messages", query };
    if (page === "m" && id) return { name: "message", id: msgId(id), query };
    if (page === "keys" && !id) return { name: "keys", query };
    if (page === "deployment" && !id) return { name: "deployment", query };
    if (page === "health" && !id) return { name: "health", query };
    if (page === "security" && !id) return { name: "security", query };
  }
  return { name: "missing", query };
}

const TITLES: Record<Name, string> = {
  landing: "Writ: the DAO vote is the admin key on Stellar",
  overview: "Overview | Writ dashboard",
  messages: "Every message on testnet | Writ dashboard",
  message: "Message | Writ dashboard",
  keys: "Who can change these contracts | Writ dashboard",
  deployment: "Deployment | Writ dashboard",
  health: "Health | Writ dashboard",
  security: "Attacks without keys | Writ dashboard",
  missing: "No page here | Writ",
};

function view(r: Route, first: boolean): string {
  switch (r.name) {
    case "landing":
      return landing(first);
    case "overview":
      return overviewPage(first);
    case "messages":
      return messagesPage(r.query);
    case "message":
      return messagePage(r.id!, first);
    case "keys":
      return keysPage();
    case "deployment":
      return deploymentPage();
    case "health":
      return healthPage();
    case "security":
      return securityPage();
    case "missing":
      return `<section class="band missing" aria-labelledby="h1"><div class="wrap"><h1 id="h1" class="h2">No page at this address</h1>
        <p class="band-lead">Writ has a landing page and a dashboard with six pages: overview, messages, keys and powers, deployment, health and security.</p>
        <div class="actions"><a class="btn btn-primary" href="#/"><span>Go to the landing page</span></a><a class="btn btn-secondary" href="#/app"><span>Open the dashboard</span></a></div></div></section>`;
  }
}

let layout = "";
let current = "";
let lastSig = "";

function setLayout(l: "site" | "app") {
  if (l === layout) return;
  layout = l;
  document.body.classList.toggle("is-app", l === "app");
  document.body.classList.toggle("is-site", l === "site");
  top.innerHTML = l === "site" ? siteNav() : appSidebar();
  foot.innerHTML = l === "site" ? siteFooter() : "";
}

function scrollToSection(section: string | undefined, smooth: boolean) {
  if (!section) return window.scrollTo(0, 0);
  const el = document.getElementById(section);
  if (!el) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: smooth && !reduce ? "smooth" : "auto" });
}

function render(navigated: boolean) {
  const r = parse();
  // The landing page is one page: moving between its sections only scrolls.
  const key = `${r.name}:${r.id ?? ""}:${r.name === "landing" ? "" : r.query.toString()}`;
  const first = key !== current;
  const sameLanding = navigated && !first && r.name === "landing";
  current = key;
  setLayout(layoutOf(r.name));
  if (navigated) closeMenus();
  if (sameLanding) {
    markNav(r);
    return scrollToSection(r.section, true);
  }
  // Live refreshes re-render only when something the page shows changed, so focus, scroll and open panels stay put.
  const healthSig = `${H.registry}|${H.registryError}|${H.bPeer}|${H.bOwner}|${H.sepoliaError}|${H.instancesRead}`;
  const sig = signature(key + keysSig() + healthSig);
  if (!navigated && sig === lastSig) {
    updateChrome();
    return tick();
  }
  lastSig = sig;
  const y = window.scrollY;
  const open = [...main.querySelectorAll<HTMLDetailsElement>("details[open]")].map((d) => d.querySelector("summary")?.textContent);
  main.innerHTML = view(r, first);
  if (!navigated) main.querySelectorAll<HTMLDetailsElement>("details").forEach((d) => open.includes(d.querySelector("summary")?.textContent) && (d.open = true));
  document.title = r.name === "message" ? `Message ${r.id} | Writ dashboard` : TITLES[r.name];
  markNav(r);
  updateChrome();
  mountGrids(main);
  tick();
  if (navigated) {
    scrollToSection(r.section, false);
    main.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, y);
  }
}

function markNav(r: Route) {
  const here = r.name === "landing" ? r.section ?? "" : r.name === "message" ? "messages" : r.name;
  document.querySelectorAll<HTMLAnchorElement>("[data-nav]").forEach((a) => {
    if (a.dataset.nav === here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

/** Updates relative times, countdowns and ledger numbers in place, once a second, without re-rendering. */
function tick() {
  const now = Date.now() / 1000;
  document.querySelectorAll<HTMLElement>("[data-ago]").forEach((el) => (el.textContent = ago(Number(el.dataset.ago) / 1000, now)));
  document.querySelectorAll<HTMLElement>("[data-countdown]").forEach((el) => {
    el.textContent = dur(Math.max(0, Number(el.dataset.countdown) - now));
  });
  document.querySelectorAll<HTMLElement>("[data-since]").forEach((el) => (el.textContent = dur(now - Number(el.dataset.since))));
  document.querySelectorAll<HTMLElement>("[data-read]").forEach((el) => {
    if (S.core) el.textContent = ago(S.core.readAt / 1000, now);
  });
  document.querySelectorAll<HTMLElement>("[data-ledger]").forEach((el) => {
    const n = el.dataset.ledger === "mainnet" ? S.mainnet?.ledger : S.core?.ledger;
    if (n) el.textContent = n.toLocaleString("en-US");
  });
}

installCopy();
installMenus();
installHow(main);
installAttack(main);
installBallot(main);
// The skip link is an in-page anchor; keep it out of the hash router.
document.querySelector(".skip")!.addEventListener("click", (e) => {
  e.preventDefault();
  main.focus();
});
// A table row opens its message; the link inside stays the accessible way in.
main.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  if (t.closest("a, button, summary")) return;
  const row = t.closest<HTMLElement>("tr[data-href]");
  if (row && !getSelection()?.toString()) location.hash = row.dataset.href!;
});
window.addEventListener("hashchange", () => render(true));
// A link to the address already shown fires no hashchange, so scroll there by hand.
document.addEventListener("click", (e) => {
  const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#/"]');
  if (link && link.getAttribute("href") === location.hash) render(true);
});
subscribe(() => render(false));
setInterval(tick, 1000);
render(true);
start();
