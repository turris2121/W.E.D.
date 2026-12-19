"use strict";
/* Tab bar, grouped in bundles (Government / Industry / Society / Econometric model / Mexico / Indicators).
   The active tab lives in the URL hash so links work: #trade, #trade/CHN, #trade/USA-CHN, #banks/JP.
   Country detail links (#FRA, upper case) are handled by app.js and keep working on any tab.
   Load order: banks.js, then this file. banks.js has its own 3-tab versions of initTabs/tabHash;
   these later declarations replace them, and activateTab() below keeps banks.js's calls working. */

const TAB_NAMES = ["elections", "countries", "trade", "labour", "food", "energy", "health", "banks", "banking", "debt", "costs", "mood", "education", "happiness", "unhappiness", "fiscal", "production", "supply", "materials", "earnings", "taxes", "crypto", "housing", "grid", "internet", "forecast", "recession", "scenario", "modeldata", "stocks", "commodities", "currencies", "connections", "purchasing", "elecfx", "bonds", "inflation", "mxcal", "mexico", "pesooptions", "remittances", "pubdebt", "imports", "base", "confidence", "ix-usa", "ix-eur", "ix-chn", "ix-jpn", "ix-gbr", "ix-ind", "ix-rus", "ix-can", "ix-bra", "ix-kor", "ix-aus", "ix-tur", "ix-idn", "ix-che", "ix-pol", "ix-arg", "ix-swe", "bx-all", "bx-2304", "bx-2506", "bx-2305", "bx-2401", "bx-2507", "bx-2604", "bx-2301", "bx-2303", "bx-2408", "bx-2402", "bx-2302", "bx-2505", "bx-2309", "bx-2608", "bx-2310", "bx-2307", "bx-2601", "bx-2406", "bx-2404", "bx-2403", "bx-2603", "bx-2602"];
const tabState = { active: "elections", sub: "" };

// Two-level navigation: bundles (top row) group the tabs (second row). Tab ids and #hash links are unchanged;
// opening a tab from any link selects its bundle. A tab not listed in a bundle goes to the last bundle.
// A bundle may split its tabs into labelled sub-groups ("groups"), each on its own row with a label.
const BUNDLES = [
  { id: "government", label: "Government", hint: "Politics, money and the state", tabs: ["countries", "elections", "trade", "debt", "bonds", "currencies", "banks", "inflation", "banking", "fiscal", "taxes"] },
  { id: "industry", label: "Industry", hint: "Infrastructure, production and markets", tabs: ["energy", "grid", "internet", "production", "supply", "materials", "earnings", "stocks", "commodities", "crypto"],
    groups: [{ label: "Infrastructure & production", tabs: ["energy", "grid", "internet", "production", "supply", "materials"] },
             { label: "Markets", tabs: ["earnings", "stocks", "commodities", "crypto"] }] },
  { id: "society", label: "Society", hint: "How people live", tabs: ["food", "health", "labour", "costs", "purchasing", "housing", "education", "mood", "happiness", "unhappiness"] },
  { id: "model", label: "Econometric model", hint: "Projections, recession risk and scenarios", tabs: ["forecast", "recession", "scenario", "modeldata", "connections", "elecfx"] },
  { id: "mexico", label: "Mexico", hint: "The peso, what moves it, and the border crossings", tabs: ["mxcal", "mexico", "pesooptions", "bx-all", "pubdebt", "imports", "base", "confidence", "remittances", "bx-2304", "bx-2506", "bx-2305", "bx-2401", "bx-2507", "bx-2604", "bx-2301", "bx-2303", "bx-2408", "bx-2402", "bx-2302", "bx-2505", "bx-2309", "bx-2608", "bx-2310", "bx-2307", "bx-2601", "bx-2406", "bx-2404", "bx-2403", "bx-2603", "bx-2602"],
    groups: [{ label: "Start", tabs: ["mxcal", "mexico", "pesooptions"] },
             { label: "By importance", tabs: ["bx-all", "pubdebt", "imports", "base", "confidence", "remittances"] },
             // Shown only while #1 Exports (bx-all) or one of the crossings is open.
             { label: "Exports by crossing", only: ["bx-all", "bx-2304", "bx-2506", "bx-2305", "bx-2401", "bx-2507", "bx-2604", "bx-2301", "bx-2303", "bx-2408", "bx-2402", "bx-2302", "bx-2505", "bx-2309", "bx-2608", "bx-2310", "bx-2307", "bx-2601", "bx-2406", "bx-2404", "bx-2403", "bx-2603", "bx-2602"], tabs: ["bx-2304", "bx-2506", "bx-2305", "bx-2401", "bx-2507", "bx-2604", "bx-2301", "bx-2303", "bx-2408", "bx-2402", "bx-2302", "bx-2505", "bx-2309", "bx-2608", "bx-2310", "bx-2307", "bx-2601", "bx-2406", "bx-2404", "bx-2403", "bx-2603", "bx-2602"] }] },
  { id: "indicators", label: "Indicators", hint: "What moves each currency", tabs: ["ix-usa", "ix-eur", "ix-chn", "ix-jpn", "ix-gbr", "ix-ind", "ix-rus", "ix-can", "ix-bra", "ix-kor", "ix-aus", "ix-tur", "ix-idn", "ix-che", "ix-pol", "ix-arg", "ix-swe"] },
];
const DEFAULT_TAB = "elections"; // landing page; Countries stays first in the Government row
const bundleState = { active: "government", last: {} };
const bundleOf = (tab) => (BUNDLES.find((b) => b.tabs.includes(tab)) || BUNDLES[BUNDLES.length - 1]).id;

const hasBanks = () => typeof bankState !== "undefined";

function tabHash() {
  // The banks view keeps its selected bank in bankState.sel (banks.js).
  if (tabState.active === "banks" && hasBanks()) return "#banks" + (bankState.sel ? "/" + bankState.sel : "");
  return "#" + tabState.active + (tabState.sub ? "/" + tabState.sub : "");
}

// Same signature as banks.js's activateTab, so its calls (e.g. "see this country's central bank") still work.
function activateTab(tab, { push = true } = {}) {
  showTab(tab, tab === "banks" && hasBanks() ? bankState.sel || "" : "");
  if (push && !document.getElementById("detail").open) history.replaceState(null, "", tabHash());
}

// Update the sub-path of the active tab (e.g. the selected country) without adding history entries.
function setTabSub(sub) {
  tabState.sub = sub || "";
  history.replaceState(null, "", tabHash());
}

function showTab(name, sub = "") {
  if (!TAB_NAMES.includes(name)) name = DEFAULT_TAB;
  const btn = document.getElementById("tab-" + name);
  if (!btn || btn.hidden) name = DEFAULT_TAB;
  showBundle(bundleOf(name));
  // Groups with "only" (the crossings under #1 Exports) show just while one of their listed tabs is open.
  document.querySelectorAll(".tabs [data-only]").forEach((e) => {
    if (e.dataset.only.split(" ").includes(name)) return;
    e.classList.add("off");
    if (e.matches('[role="tab"]')) e.setAttribute("aria-hidden", "true");
  });
  bundleState.last[bundleOf(name)] = name;
  tabState.active = name;
  tabState.sub = sub;
  if (hasBanks()) {
    bankState.tab = name;
    if (name === "banks" && sub) bankState.sel = sub;
  }
  for (const t of TAB_NAMES) {
    const b = document.getElementById("tab-" + t);
    const p = document.getElementById("pane-" + t);
    if (!b || !p) continue;
    const on = t === name;
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
    p.hidden = !on;
  }
  document.dispatchEvent(new CustomEvent("tabshow", { detail: { name, sub } }));
}

function showBundle(id) {
  bundleState.active = id;
  document.querySelectorAll(".bundles [data-bundle]").forEach((b) => b.setAttribute("aria-selected", b.dataset.bundle === id ? "true" : "false"));
  document.querySelectorAll(".tabs .tab-group, .tabs .tab-break").forEach((g) => g.classList.toggle("off", g.dataset.bundle !== id));
  document.querySelector(".tabs")?.classList.toggle("grouped", !!BUNDLES.find((b) => b.id === id)?.groups);
  document.querySelectorAll('.tabs [role="tab"]').forEach((b) => {
    const inB = bundleOf(b.dataset.tab) === id;
    b.classList.toggle("off", !inB);
    b.setAttribute("aria-hidden", inB ? "false" : "true");
  });
  const nav = document.querySelector(".tabs");
  if (nav) nav.setAttribute("aria-label", (BUNDLES.find((b) => b.id === id)?.label || "") + " sections");
}

function buildBundles() {
  const nav = document.querySelector(".tabs");
  if (!nav || document.querySelector(".bundles")) return;
  // Put the tab buttons in bundle order (any tab not listed keeps its place at the end).
  const order = BUNDLES.flatMap((b) => b.tabs);
  [...nav.querySelectorAll('[role="tab"]')]
    .sort((a, b) => (order.indexOf(a.dataset.tab) + 1 || 999) - (order.indexOf(b.dataset.tab) + 1 || 999))
    .forEach((b) => nav.appendChild(b));
  // Sub-group labels: one before the first tab of each group.
  for (const B of BUNDLES) for (const [i, g] of (B.groups || []).entries()) {
    const first = g.tabs.map((t) => document.getElementById("tab-" + t)).find(Boolean);
    if (!first) continue;
    const lab = document.createElement("span");
    lab.className = "tab-group" + (i ? "" : " first");
    lab.dataset.bundle = B.id;
    lab.setAttribute("aria-hidden", "true");
    lab.textContent = g.label;
    if (g.only) lab.dataset.only = g.only.join(" ");
    if (i) { // each later group starts on its own row
      const br = document.createElement("span");
      br.className = "tab-break";
      br.dataset.bundle = B.id;
      br.setAttribute("aria-hidden", "true");
      if (g.only) br.dataset.only = g.only.join(" ");
      nav.insertBefore(br, first);
    }
    nav.insertBefore(lab, first);
    g.tabs.forEach((t) => { const b = document.getElementById("tab-" + t); if (b) b.title = g.label; if (b && g.only) b.dataset.only = g.only.join(" "); });
  }
  const bar = document.createElement("nav");
  bar.className = "bundles";
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "Dashboard areas");
  bar.innerHTML = BUNDLES.map((b) => {
    const n = b.tabs.filter((t) => document.getElementById("tab-" + t)).length;
    return `<button role="tab" data-bundle="${b.id}" aria-selected="false"><span class="b-l">${b.label}</span><span class="b-h">${b.hint} · ${n} tab${n === 1 ? "" : "s"}</span></button>`;
  }).join("");
  nav.parentNode.insertBefore(bar, nav);
  bar.querySelectorAll("[data-bundle]").forEach((b) => b.addEventListener("click", () => {
    const B = BUNDLES.find((x) => x.id === b.dataset.bundle);
    const target = bundleState.last[B.id] || B.tabs.find((t) => document.getElementById("tab-" + t) && !document.getElementById("tab-" + t).hidden);
    if (target) { showTab(target); history.replaceState(null, "", tabHash()); }
  }));
}

function initTabs() {
  buildBundles();
  // The Central banks view (banks.js) is optional: hide its tab until that script is present.
  if (typeof initBanks !== "function") {
    const b = document.getElementById("tab-banks");
    if (b) b.hidden = true;
  }
  const buttons = [...document.querySelectorAll('.tabs [role="tab"]')];
  buttons.forEach((b) => {
    b.addEventListener("click", () => { showTab(b.dataset.tab); history.replaceState(null, "", tabHash()); });
    b.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
      const vis = buttons.filter((x) => !x.hidden && !x.classList.contains("off"));
      const i = vis.indexOf(b) + (ev.key === "ArrowRight" ? 1 : -1);
      const next = vis[(i + vis.length) % vis.length];
      next.focus();
      next.click();
    });
  });
  const [name, ...rest] = location.hash.slice(1).split("/");
  if (TAB_NAMES.includes(name)) showTab(name, rest.join("/"));
  else showTab(DEFAULT_TAB);
}
