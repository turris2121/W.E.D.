"use strict";
/* Connections layer: ties the tabs together.
   - Country 360: every tab's headline for one country, inside the country pop-up (openDetail in app.js)
   - Related bar: on any tab, links to the selected country (or currency, commodity) in the other tabs
   - Search (⌘K / Ctrl+K): countries, tabs, currencies, commodities, companies, coins, materials, indicators
   Data: data/indicators.json (scripts/connect.py). Loaded after tabs.js and app.js. */

const cx = { ind: null, byId: {}, loading: null, extra: null };
// Commodity → currencies of the big exporters (moves often go together). Shared idea with scripts/connect.py.
const CX_COMMODITY_FX = {
  "Crude oil, Brent": ["NOK", "CAD", "SAR", "COP"], "Crude oil, WTI": ["CAD", "NOK"], "Crude oil, Dubai": ["SAR", "NOK"],
  "Natural gas, Europe": ["NOK"], "Liquefied natural gas, Japan": ["AUD"], "Coal, Australian": ["AUD", "IDR"], "Coal, South African": ["ZAR"],
  "Copper": ["CLP", "PEN"], "Iron ore, cfr spot": ["AUD", "BRL"], "Nickel": ["IDR"], "Tin": ["IDR"], "Gold": ["ZAR", "AUD"], "Silver": ["MXN", "PEN"],
  "Platinum": ["ZAR"], "Soybeans": ["BRL", "ARS"], "Soybean oil": ["ARS", "BRL"], "Soybean meal": ["ARS", "BRL"], "Maize": ["BRL", "ARS"],
  "Wheat, US HRW": ["AUD", "CAD", "RUB"], "Rice, Thai 5%": ["THB"], "Rice, Viet Namese 5%": ["VND"], "Coffee, Arabica": ["BRL", "COP"],
  "Coffee, Robusta": ["VND", "BRL"], "Palm oil": ["MYR", "IDR"], "Rubber, RSS3": ["THB", "MYR"], "Rubber, TSR20": ["THB", "IDR"], "Sugar, world": ["BRL", "THB"],
};
const CX_BUNDLES = [["government", "Government"], ["industry", "Industry"], ["society", "Society"], ["model", "Econometric model"]];

function cxLoad() {
  if (!cx.loading) {
    cx.loading = fetch("data/indicators.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => {
      cx.ind = d;
      cx.byId = Object.fromEntries(d.indicators.map((i) => [i.id, i]));
      cx.rev = {}; // reverse links: "tab:sub" → ISO3 (first match; e.g. currencies:MXN → MEX)
      for (const [iso, L] of Object.entries(d.links)) for (const [t, s] of Object.entries(L)) if (s) cx.rev[t + ":" + s] ??= iso;
      return d;
    }).catch(() => null);
  }
  return cx.loading;
}

const cxTabLabel = (t) => document.getElementById("tab-" + t)?.textContent.trim() || t;
const cxCountry = (iso) => (typeof state !== "undefined" ? state.countries.find((c) => c.iso3 === iso) : null);

// Open a tab (and selection) from anywhere: closes the country pop-up and the search first.
function cxGo(tab, sub = "") {
  document.getElementById("detail")?.open && document.getElementById("detail").close();
  document.getElementById("cx-search")?.open && document.getElementById("cx-search").close();
  showTab(tab, sub);
  history.replaceState(null, "", tabHash());
  const top = document.querySelector(".bundles");
  if (top) window.scrollTo({ top: Math.max(0, top.getBoundingClientRect().top + window.scrollY - 8), behavior: "smooth" });
}
const cxLink = (tab, sub, label, cls = "") => `<a class="cx-chip${cls}" href="#${esc(tab)}${sub ? "/" + esc(sub) : ""}" data-go="${esc(tab)}" data-sub="${esc(sub || "")}">${label}</a>`;

function cxFmt(ind, v) {
  if (v == null) return na;
  if (ind.kind === "cat") return esc(ind.cats?.[String(Math.round(v))] ?? String(v));
  const d = ind.decimals ?? 1;
  const n = Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en") : (+v).toFixed(d);
  if (ind.unit === "US$" || ind.unit === "US$ per person") return "$" + n + (ind.unit === "US$" ? "" : ' <span class="muted">per person</span>');
  if (ind.unit === "%") return n + "%";
  if (ind.unit.startsWith("% ")) return n + '% <span class="muted">' + esc(ind.unit.slice(2)) + "</span>";
  return n + ' <span class="muted">' + esc(ind.unit) + "</span>";
}

// Rank of a country on one indicator among peers (the 25 largest economies when the country is one of them
// and enough of them have data; otherwise every country with data). score 0–100: 100 = best (or highest if no "better").
function cxRank(id, iso) {
  const V = cx.ind.values, ind = cx.byId[id], me = V[iso]?.[id];
  if (!me || ind.kind === "cat") return null;
  const top = (c) => (cxCountry(c)?.economy?.gdp_rank || 999) <= 25;
  let peers = Object.keys(V).filter((c) => V[c][id]);
  const big = peers.filter(top);
  const g = top(iso) && big.length >= 8;
  if (g) peers = big;
  const vals = peers.map((c) => V[c][id][0]);
  const below = vals.filter((x) => x < me[0]).length, equal = vals.filter((x) => x === me[0]).length;
  const pct = vals.length > 1 ? (100 * (below + (equal - 1) / 2)) / (vals.length - 1) : 50;
  const score = ind.better === "lower" ? 100 - pct : pct;
  const pos = ind.better === "lower" ? vals.filter((x) => x < me[0]).length + 1 : vals.filter((x) => x > me[0]).length + 1;
  return { pct, score, pos, n: vals.length, peers: g ? "of the 25 largest economies" : "of " + vals.length + " countries" };
}

// ---------- Country 360 (called from openDetail in app.js) ----------
function country360For(iso) {
  cxLoad().then(() => cxFill360(iso));
  return `<div class="card wide c360" id="c360" data-c360="${esc(iso)}"><h3>Across the dashboard</h3><p class="muted">Loading every tab's figures…</p></div>`;
}

function cxFill360(iso) {
  const el = document.getElementById("c360");
  if (!el || el.dataset.c360 !== iso) return;
  if (!cx.ind) { el.innerHTML = '<h3>Across the dashboard</h3><p class="muted">Not available yet.</p>'; return; }
  const V = cx.ind.values[iso] || {}, L = cx.ind.links[iso] || {}, c = cxCountry(iso);
  const rows = cx.ind.indicators.filter((i) => V[i.id]).map((i) => ({ i, v: V[i.id], r: cxRank(i.id, iso) }));
  if (!rows.length) { el.innerHTML = '<h3>Across the dashboard</h3><p class="muted">No other tab covers this country yet.</p>'; return; }
  const ranked = rows.filter((x) => x.i.better && x.r && x.r.n >= 10);
  const strong = ranked.filter((x) => x.r.score >= 75).sort((a, b) => b.r.score - a.r.score).slice(0, 3);
  const weak = ranked.filter((x) => x.r.score <= 25).sort((a, b) => a.r.score - b.r.score).slice(0, 3);
  const line = (x) => `${cxLink(x.i.tab, L[x.i.tab] ?? "", esc(x.i.label))} <span class="muted">${cxFmt(x.i, x.v[0])}, #${x.r.pos} ${esc(x.r.peers)}</span>`;
  const extra = (x) => (x.v[2] ? ` <span class="muted">(${esc(x.v[2])})</span>` : "");
  const bar = (x) => {
    if (!x.r) return "";
    const cls = !x.i.better ? "" : x.r.score >= 67 ? " good" : x.r.score <= 33 ? " bad" : " mid";
    return `<span class="c360-bar${cls}" title="Higher than ${Math.round(x.r.pct)}% ${esc(x.r.peers)}"><span style="left:${Math.max(2, Math.min(98, x.r.pct))}%"></span></span>`;
  };
  const groups = CX_BUNDLES.map(([b, label]) => {
    const g = rows.filter((x) => x.i.bundle === b);
    return g.length ? `<div class="c360-group"><h4>${esc(label)}</h4>${g.map((x) => `<div class="c360-row">
        <span class="c360-l">${cxLink(x.i.tab, L[x.i.tab] ?? "", esc(x.i.label))}${extra(x)}</span>
        <span class="c360-v">${cxFmt(x.i, x.v[0])}${x.v[1] ? ` <span class="muted">${esc(x.v[1])}</span>` : ""}</span>${bar(x)}</div>`).join("")}</div>` : "";
  }).join("");
  const name = c?.name || iso;
  el.innerHTML = `<h3>${esc(name)} across the dashboard <span class="muted">${rows.length} figures from ${new Set(rows.map((x) => x.i.tab)).size} tabs</span></h3>
    ${strong.length || weak.length ? `<div class="c360-sum">
      ${strong.length ? `<div><span class="c360-tag good">Stands out</span>${strong.map(line).join("<br>")}</div>` : ""}
      ${weak.length ? `<div><span class="c360-tag bad">Lags</span>${weak.map(line).join("<br>")}</div>` : ""}</div>` : ""}
    <div class="c360-grid">${groups}</div>
    <p class="caption">The bar shows where ${esc(name)} sits from lowest (left) to highest (right) among the 25 largest economies when it is one of them, otherwise among all countries with data; green is the better end where there is one. Years differ between sources. Click a figure to open its tab.</p>
    ${cxSignalsFor(iso)}
    <div class="cx-chips"><a class="cx-chip strong" href="#connections/ts~${esc(iso)}" data-go="connections" data-sub="ts~${esc(iso)}">Compare ${esc(name)}'s figures over time →</a></div>
    <div class="cx-chips"><span class="muted">Open ${esc(name)} in:</span> ${Object.entries(L).filter(([t]) => document.getElementById("tab-" + t)).map(([t, s]) => cxLink(t, s, esc(cxTabLabel(t)))).join("")}</div>`;
}

// ---------- Related bar (top of the active tab) ----------
function cxRelated() {
  const pane = document.querySelector(`#pane-${tabState.active}`);
  let bar = document.getElementById("cx-related");
  if (!pane) return;
  if (!bar) { bar = document.createElement("div"); bar.id = "cx-related"; bar.className = "cx-chips cx-related"; }
  if (bar.parentNode !== pane) pane.prepend(bar);
  bar.innerHTML = cx.ind ? cxRelatedHtml(tabState.active, decodeURIComponent(tabState.sub || "")) : "";
  bar.hidden = !bar.innerHTML;
}

function cxRelatedHtml(tab, sub) {
  const fx = (code) => cxLink("currencies", code, esc(code));
  if (tab === "commodities") {
    const name = sub || (typeof cm !== "undefined" ? cm.sel : "");
    const cur = CX_COMMODITY_FX[name];
    return cur ? `<span class="muted">${esc(name)} moves the currencies of big exporters:</span> ${cur.map(fx).join("")} ${cxLink("materials", "", "Who produces it")} ${cxLink("scenario", "", "Oil shock scenario")}` : "";
  }
  if (tab === "crypto") return `<span class="muted">Crypto often moves with:</span> ${cxLink("stocks", "", "Nasdaq & S&P 500")}${cxLink("currencies", "", "the US dollar")}${cxLink("banking", "", "Banking rules")}`;
  if (tab === "earnings") return `<span class="muted">Context:</span> ${cxLink("stocks", "USA", "US stock indices")}${cxLink("banks", "US", "Federal Reserve")}${cxLink("forecast", "USA", "US growth forecast")}`;
  // country-based tabs: find the ISO3 behind the selection
  const euro = (tab === "currencies" && sub === "EUR") || (tab === "banks" && sub === "XM") || (tab === "stocks" && sub === "EA20");
  const iso = euro ? "DEU" : cx.rev[tab + ":" + sub] || (cx.ind.links[sub] ? sub : null);
  if (!iso || !cx.ind.links[iso]) return "";
  const c = cxCountry(iso), L = cx.ind.links[iso];
  const who = euro ? "Germany (largest euro economy)" : (c?.name || iso);
  let extra = "";
  if (tab === "currencies") {
    const tracks = Object.entries(CX_COMMODITY_FX).filter(([, v]) => v.includes(sub)).map(([k]) => k).slice(0, 4);
    if (tracks.length) extra = ` <span class="muted">· tracks</span> ${tracks.map((k) => cxLink("commodities", k, esc(k))).join("")}`;
  }
  return `<span class="muted">${esc(c?.flag || "")} ${esc(who)} elsewhere:</span> <a class="cx-chip strong" href="#${esc(iso)}" data-iso="${esc(iso)}">Country 360</a>${
    Object.entries(L).filter(([t]) => t !== tab && t !== "elections" && document.getElementById("tab-" + t)).map(([t, s]) => cxLink(t, s, esc(cxTabLabel(t)))).join("")}${extra}`;
}

// ---------- Search (⌘K) ----------
async function cxBuildIndex() {
  if (cx.index) return cx.index;
  const get = (f) => fetch("data/" + f + ".json", { cache: "no-cache" }).then((r) => r.json()).catch(() => null);
  const [ind, fx, cmd, er, cr, mt] = await Promise.all([cxLoad(), get("currencies"), get("commodities"), get("earnings"), get("crypto"), get("materials")]);
  const I = [];
  const add = (kind, title, detail, keys, go) => I.push({ kind, title, detail, keys: cxNorm([title, detail, ...keys].join(" ")), t: cxNorm(title), d: cxNorm(detail), go });
  for (const t of TAB_NAMES) if (document.getElementById("tab-" + t)) {
    const b = BUNDLES.find((x) => x.tabs.includes(t));
    add("Tab", cxTabLabel(t), b ? b.label : "", [t], { tab: t });
  }
  for (const c of (typeof state !== "undefined" ? state.countries : [])) {
    const curs = (c.economy?.currencies || []).map((x) => x.name + " " + x.code);
    add("Country", (c.flag ? c.flag + " " : "") + c.name, c.capital || "", [c.iso3, c.capital || "", ...curs], { iso: c.iso3 });
  }
  const curName = {};
  for (const c of (typeof state !== "undefined" ? state.countries : [])) for (const x of c.economy?.currencies || []) curName[x.code] ??= x.name;
  for (const c of fx?.currencies || []) add("Currency", `${c.flag || ""} ${c.code}`, (curName[c.code] || "") + " · " + c.country, [c.country], { tab: "currencies", sub: c.code });
  for (const g of cmd?.groups || []) for (const i of g.items) add("Commodity", i.name, g.name, [], { tab: "commodities", sub: i.name });
  for (const c of er?.companies || []) add("Company", c.name, c.symbol + " · " + (c.industry || ""), [c.symbol], { tab: "earnings", sub: c.symbol });
  for (const c of cr?.coins || []) add("Crypto", c.name, c.symbol.toUpperCase(), [c.symbol], { tab: "crypto" });
  for (const i of mt?.items || []) add("Material", i.label, i.note || "", [], { tab: "materials" });
  for (const i of ind?.indicators || []) add("Indicator", i.label, cxTabLabel(i.tab) + " · " + i.n + " countries", [i.unit], { tab: i.tab });
  cx.index = I;
  return I;
}
const cxNorm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function cxSearch(q) {
  q = cxNorm(q).trim();
  if (!q || !cx.index) return [];
  const words = q.split(/\s+/);
  const out = [];
  for (const it of cx.index) {
    if (!words.every((w) => it.keys.includes(w))) continue;
    const t = it.t.replace(/^[^a-z0-9]+\s/, ""); // drop a leading flag
    const s = t === q ? 0 : t.startsWith(q) ? 1 : t.split(/[\s,·()]+/).some((w) => w.startsWith(words[0])) || it.d.split(/[\s,·()]+/).some((w) => w.startsWith(words[0])) ? 2 : 3;
    out.push([s, it]);
  }
  const order = ["Country", "Tab", "Currency", "Commodity", "Indicator", "Company", "Crypto", "Material"];
  return out.sort((a, b) => a[0] - b[0] || order.indexOf(a[1].kind) - order.indexOf(b[1].kind)).slice(0, 40).map((x) => x[1]);
}

function cxOpenSearch() {
  const dlg = document.getElementById("cx-search");
  if (!dlg) return;
  if (!dlg.open) dlg.showModal();
  const input = document.getElementById("cx-q");
  input.value = "";
  input.focus();
  cxRenderResults([]);
  cxBuildIndex().then(() => { if (input.value) cxRenderResults(cxSearch(input.value)); });
}

function cxRenderResults(res) {
  cx.res = res;
  cx.cur = 0;
  const el = document.getElementById("cx-results");
  const q = document.getElementById("cx-q").value.trim();
  el.innerHTML = res.length ? res.map((r, k) => `<li role="option" id="cx-r${k}" data-k="${k}" aria-selected="${k === 0}">
      <span class="cx-kind">${esc(r.kind)}</span><span class="cx-t">${esc(r.title)}</span><span class="cx-d muted">${esc(r.detail)}</span></li>`).join("")
    : `<li class="muted cx-empty">${q ? (cx.index ? "No match." : "Loading…") : "Type a country, currency (peso, yen), commodity (copper), company, coin or indicator (debt, happiness)."}</li>`;
}

function cxPick(r) {
  if (!r) return;
  if (r.go.iso) { document.getElementById("cx-search").close(); openDetail(r.go.iso); return; }
  cxGo(r.go.tab, r.go.sub || "");
}

function initConnect() {
  cxLoad().then(() => cxRelated());
  cxInitSignals();
  initConnections();
  // keep the related bar in step with the selection: every tab calls setTabSub when a country is picked
  const _set = setTabSub;
  setTabSub = function (sub) { _set(sub); if (cx.ind) cxRelated(); }; // eslint-disable-line no-global-assign
  document.addEventListener("tabshow", () => { if (cx.ind) cxRelated(); });
  document.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[data-go]");
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
    ev.preventDefault();
    cxGo(a.dataset.go, a.dataset.sub || "");
  });
  const dlg = document.getElementById("cx-search"), input = document.getElementById("cx-q");
  document.getElementById("cx-open")?.addEventListener("click", cxOpenSearch);
  document.addEventListener("keydown", (ev) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
    if ((ev.key === "k" && (ev.metaKey || ev.ctrlKey)) || (ev.key === "/" && !typing && !dlg?.open)) { ev.preventDefault(); cxOpenSearch(); }
  });
  if (!dlg) return;
  input.addEventListener("input", () => cxRenderResults(cxSearch(input.value)));
  input.addEventListener("keydown", (ev) => {
    const n = cx.res?.length || 0;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!n) return;
      cx.cur = (cx.cur + (ev.key === "ArrowDown" ? 1 : -1) + n) % n;
      document.querySelectorAll("#cx-results [data-k]").forEach((li) => li.setAttribute("aria-selected", +li.dataset.k === cx.cur ? "true" : "false"));
      document.getElementById("cx-r" + cx.cur)?.scrollIntoView({ block: "nearest" });
    } else if (ev.key === "Enter") { ev.preventDefault(); cxPick(cx.res?.[cx.cur]); }
  });
  document.getElementById("cx-results").addEventListener("click", (ev) => { const li = ev.target.closest("[data-k]"); if (li) cxPick(cx.res[+li.dataset.k]); });
  dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });
}

// ---------- Signals strip (above the bundles) ----------
async function cxInitSignals() {
  const box = document.getElementById("cx-signals");
  if (!box) return;
  try { cx.sig = await fetch("data/signals.json", { cache: "no-cache" }).then((r) => r.json()); } catch { return; }
  if (!cx.sig?.signals?.length) return;
  let open = false;
  try { open = localStorage.getItem("wed-signals-open") === "1"; } catch { /* private mode */ }
  const S = cx.sig.signals;
  const dot = (s) => `<span class="cx-sev s${s.severity}" title="${["", "Worth knowing", "Important", "Major"][s.severity]}"></span>`;
  const ev = (e) => cxLink(e.tab, e.sub || "", `${esc(e.label)} <strong>${esc(e.value)}</strong>`);
  const render = () => {
    box.innerHTML = `<div class="cx-sig-head"><h2>What's moving</h2><span class="muted">${S.length} signal${S.length === 1 ? "" : "s"} combining several tabs · ${esc(fmtDate(cx.sig.as_of))}</span>
        <button type="button" class="cx-sig-toggle" aria-expanded="${open}">${open ? "Show less" : "Show all"}</button></div>
      ${open ? `<ol class="cx-sig-list">${S.map((s) => `<li>${dot(s)}<div><div class="cx-sig-t">${esc(s.title)}${s.new ? ' <span class="cx-new">new</span>' : ""}</div>
          <p>${esc(s.body)}</p><div class="cx-chips">${s.evidence.map(ev).join("")}</div></div></li>`).join("")}</ol>
        <p class="caption">Rules written in advance combine figures from different tabs (thresholds in scripts/connect.py). They point to things worth a look; they are not forecasts or advice. "New" = first seen today.</p>`
      : `<div class="cx-sig-top">${S.slice(0, 3).map((s, k) => `<button type="button" class="cx-sig-chip" data-sig="${k}">${dot(s)}<span>${esc(s.title)}</span>${s.new ? '<span class="cx-new">new</span>' : ""}</button>`).join("")}</div>`}`;
  };
  render();
  box.hidden = false;
  box.addEventListener("click", (ev2) => {
    if (ev2.target.closest(".cx-sig-toggle") || ev2.target.closest("[data-sig]")) {
      open = !open;
      try { localStorage.setItem("wed-signals-open", open ? "1" : "0"); } catch { /* ignore */ }
      render();
    }
  });
  // signals tagged with the open country also show in Country 360
  const el = document.getElementById("c360");
  if (el?.dataset.c360 && cx.ind) cxFill360(el.dataset.c360);
}

function cxSignalsFor(iso) {
  const S = (cx.sig?.signals || []).filter((s) => s.tags.includes(iso));
  return S.length ? `<div class="c360-sigs"><h4>Signals involving this country</h4>${S.map((s) => `<div><span class="cx-sev s${s.severity}"></span><strong>${esc(s.title)}</strong> <span class="muted">${esc(s.body)}</span></div>`).join("")}</div>` : "";
}

// ---------- Connections explorer (tab "connections") ----------
const cxe = { x: "gdp_pc", y: "happiness", income: false, fit: "best", z: [], by: "" };
const CX_CONTROLS = ["gdp_pc", "inflation", "corruption", "gov_right", "swings_30y"]; // confounders tried by the insight finder
const CX_PRESETS = [
  ["internet_users", "gdp_pc", "Internet use vs income"], ["gdp_pc", "life_exp", "Income vs life expectancy (curved)"], ["tax_total", "happiness", "Tax burden vs happiness"],
  ["debt", "y10", "Debt vs bond yields"], ["corruption", "distrust", "Corruption vs distrust"], ["clean_share", "carbon_int", "Clean power vs carbon intensity"],
  ["rate_chg_12m", "house_yoy", "Rate rises vs house prices"], ["health_spend", "life_exp", "Health spending vs life expectancy"], ["inflation", "fx_y1", "Inflation vs currency moves"],
  ["gov_right", "fx_y1", "Government's side vs currency"], ["gov_right", "tax_total", "Government's side vs tax burden"], ["swings_30y", "distrust", "Swings vs distrust"],
  ["streak_now", "corruption", "Years in power vs corruption"], ["swings_30y", "y10", "Swings vs bond yields"], ["gov_score", "gini_cut", "Left-right score vs redistribution"],
  ["swing_last", "unemployment", "Last vote swung vs unemployment"], ["gov_family", "fx_y1", "Party family in power vs currency"],
  ["gov_family", "tax_total", "Party family vs tax burden"], ["gov_family", "y10", "Party family vs bond yields"], ["gov_populist", "y10", "Populist government vs bond yields"],
  ["gov_populist", "corruption", "Populist government vs corruption"],
];

// ---------- statistics (plain JS so they can be tested outside the browser) ----------
const cxMean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const cxVar = (a) => { const m = cxMean(a); return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1); };
function cxPearson(a, b) {
  const n = a.length, ma = cxMean(a), mb = cxMean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}
function cxRanks(a) {
  const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function cxPartial(x, y, z) { // correlation of x and y holding z fixed
  const rxy = cxPearson(x, y), rxz = cxPearson(x, z), ryz = cxPearson(y, z);
  const d = Math.sqrt((1 - rxz * rxz) * (1 - ryz * ryz));
  return d ? (rxy - rxz * ryz) / d : NaN;
}
function cxKendall(x, y) { // tau-b and a normal-approximation p-value
  const n = x.length;
  let c = 0, d = 0, tx = 0, ty = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = Math.sign(x[i] - x[j]), b = Math.sign(y[i] - y[j]);
    if (a && b) { if (a === b) c++; else d++; } else if (!a && b) tx++; else if (a && !b) ty++;
  }
  const tau = (c - d) / Math.sqrt((c + d + tx) * (c + d + ty));
  const z = (3 * tau * Math.sqrt(n * (n - 1))) / Math.sqrt(2 * (2 * n + 5));
  return { tau, p: cxNormP(z) };
}
function cxDcorRaw(x, y) {
  const n = x.length, A = [], B = [];
  const dbl = (v) => { const D = v.map((a) => v.map((b) => Math.abs(a - b))); const rm = D.map(cxMean), gm = cxMean(rm); return D.map((row, i) => row.map((d, j) => d - rm[i] - rm[j] + gm)); };
  const a = dbl(x), b = dbl(y);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { ab += a[i][j] * b[i][j]; aa += a[i][j] ** 2; bb += b[i][j] ** 2; }
  return aa && bb ? Math.sqrt(Math.max(0, ab) / Math.sqrt(aa * bb)) : 0;
}
function cxDcor(x, y, perms = 200) { // distance correlation + permutation p-value (fixed seed, so it is reproducible)
  const d = cxDcorRaw(x, y);
  let s = 12345, ge = 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const yy = y.slice();
  for (let k = 0; k < perms; k++) {
    for (let i = yy.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [yy[i], yy[j]] = [yy[j], yy[i]]; }
    if (cxDcorRaw(x, yy) >= d) ge++;
  }
  return { d, p: (ge + 1) / (perms + 1) };
}
function cxSolve(A, b) { // small linear system by Gaussian elimination
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function cxLS(X, y) { // least squares: coefficients and residual sum of squares
  const k = X[0].length, XtX = Array.from({ length: k }, () => new Array(k).fill(0)), Xty = new Array(k).fill(0);
  X.forEach((row, i) => { for (let a = 0; a < k; a++) { Xty[a] += row[a] * y[i]; for (let b = 0; b < k; b++) XtX[a][b] += row[a] * row[b]; } });
  const b = cxSolve(XtX, Xty);
  return b ? { b, XtX } : null;
}
function cxFits(x, y) { // five curve shapes, scored on the original y scale (R², AIC)
  const n = x.length, my = cxMean(y), tss = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const posX = x.every((v) => v > 0), posY = y.every((v) => v > 0);
  const shapes = [
    ["linear", "Straight line", "y = a + b·x", 2, (v) => [1, v], (v) => v, (v) => v, true],
    ["log", "Logarithmic", "y = a + b·ln x", 2, (v) => [1, Math.log(v)], (v) => v, (v) => v, posX],
    ["exp", "Exponential", "ln y = a + b·x", 2, (v) => [1, v], Math.log, Math.exp, posY],
    ["power", "Power", "ln y = a + b·ln x", 2, (v) => [1, Math.log(v)], Math.log, Math.exp, posX && posY],
    ["quad", "Quadratic (curve with one bend)", "y = a + b·x + c·x²", 3, (v) => [1, v, v * v], (v) => v, (v) => v, true],
  ];
  const out = [];
  for (const [id, name, formula, k, row, fy, inv, ok] of shapes) {
    if (!ok) continue;
    const ls = cxLS(x.map(row), y.map(fy));
    if (!ls) continue;
    const pred = (v) => inv(row(v).reduce((s, xx, i) => s + xx * ls.b[i], 0));
    const rss = x.reduce((s, v, i) => s + (y[i] - pred(v)) ** 2, 0);
    out.push({ id, name, formula, b: ls.b, r2: 1 - rss / tss, aic: n * Math.log(rss / n) + 2 * (k + 1), pred });
  }
  const best = Math.min(...out.map((f) => f.aic));
  out.forEach((f) => (f.daic = f.aic - best));
  return out.sort((a, b) => a.aic - b.aic);
}
function cxLoess(x, y, frac = 0.6, steps = 40) { // local straight lines with tricube weights
  const n = x.length, h = Math.max(3, Math.ceil(frac * n)), lo = Math.min(...x), hi = Math.max(...x), out = [];
  for (let s = 0; s <= steps; s++) {
    const x0 = lo + ((hi - lo) * s) / steps;
    const dist = x.map((v) => Math.abs(v - x0)), md = dist.slice().sort((a, b) => a - b)[h - 1] || 1;
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const u = dist[i] / md, w = u < 1 ? (1 - u ** 3) ** 3 : 0;
      sw += w; sx += w * x[i]; sy += w * y[i]; sxx += w * x[i] * x[i]; sxy += w * x[i] * y[i];
    }
    const den = sw * sxx - sx * sx;
    const b = Math.abs(den) > 1e-12 ? (sw * sxy - sx * sy) / den : 0, a = (sy - b * sx) / (sw || 1);
    if (sw > 0) out.push([x0, a + b * x0]);
  }
  return out;
}
// p-values: Student t via the regularised incomplete beta function; normal for large samples
function cxBetacf(a, b, x) {
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - (qab * x) / qap;
  d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 3e-10) break;
  }
  return h;
}
function cxLgamma(z) {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let x = z, y = z, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (const c of g) s += c / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function cxIbeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(cxLgamma(a + b) - cxLgamma(a) - cxLgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * cxBetacf(a, b, x)) / a : 1 - (bt * cxBetacf(b, a, 1 - x)) / b;
}
const cxTP = (t, df) => (isFinite(t) && df > 0 ? cxIbeta(df / 2, 0.5, df / (df + t * t)) : NaN); // two-sided
function cxNormP(z) { // two-sided normal p-value
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return 2 * p;
}
const cxRP = (r, n) => cxTP(r * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r)), n - 2);
function cxWelch(a, b) {
  const va = cxVar(a) / a.length, vb = cxVar(b) / b.length, t = (cxMean(b) - cxMean(a)) / Math.sqrt(va + vb);
  const df = (va + vb) ** 2 / (va ** 2 / (a.length - 1) + vb ** 2 / (b.length - 1));
  const sp = Math.sqrt(((a.length - 1) * cxVar(a) + (b.length - 1) * cxVar(b)) / (a.length + b.length - 2));
  return { diff: cxMean(b) - cxMean(a), t, df, p: cxTP(t, df), d: (cxMean(b) - cxMean(a)) / sp };
}
function cxMannWhitney(a, b) { // U for group b, normal approximation with tie correction
  const all = [...a, ...b], r = cxRanks(all), n1 = a.length, n2 = b.length, N = n1 + n2;
  const R2 = r.slice(n1).reduce((s, v) => s + v, 0), U = R2 - (n2 * (n2 + 1)) / 2;
  const ties = {};
  all.forEach((v) => (ties[v] = (ties[v] || 0) + 1));
  const tc = Object.values(ties).reduce((s, t) => s + t ** 3 - t, 0);
  const sd = Math.sqrt(((n1 * n2) / 12) * (N + 1 - tc / (N * (N - 1))));
  return { U, p: sd ? cxNormP((U - (n1 * n2) / 2) / sd) : 1, auc: U / (n1 * n2) };
}
function cxFisher(t) { // two-sided Fisher exact test for [[a, b], [c, d]]
  const [[a, b], [c, d]] = t, r1 = a + b, r2 = c + d, c1 = a + c, n = r1 + r2;
  const lf = (k) => cxLgamma(k + 1);
  const pr = (x) => Math.exp(lf(r1) + lf(r2) + lf(c1) + lf(n - c1) - lf(n) - lf(x) - lf(r1 - x) - lf(c1 - x) - lf(r2 - c1 + x));
  const p0 = pr(a);
  let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) { const px = pr(x); if (px <= p0 * (1 + 1e-7)) p += px; }
  return Math.min(1, p);
}

// ---------- several groups ----------
const cxMulti = (I) => I && I.kind === "cat" && Object.keys(I.cats || {}).length > 2;
const cxFP = (F, d1, d2) => (F > 0 && d1 > 0 && d2 > 0 ? cxIbeta(d2 / 2, d1 / 2, d2 / (d2 + d1 * F)) : NaN);
function cxGammaQ(a, x) { // regularised upper incomplete gamma Q(a, x)
  if (x <= 0) return 1;
  const gln = cxLgamma(a);
  if (x < a + 1) {
    let sum = 1 / a, del = sum, ap = a;
    for (let n = 0; n < 300; n++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  let b = x + 1 - a, c = 1e30, d = 1 / b, h = d;
  for (let i = 1; i < 300; i++) {
    const an = -i * (i - a);
    b += 2; d = an * d + b; if (Math.abs(d) < 1e-30) d = 1e-30; c = b + an / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break;
  }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}
const cxChi2P = (x, df) => cxGammaQ(df / 2, x / 2);
function cxAnova(groups) { // one-way ANOVA: F and p
  const all = groups.flat(), gm = cxMean(all), k = groups.length, n = all.length;
  const ssb = groups.reduce((s, g) => s + g.length * (cxMean(g) - gm) ** 2, 0), ssw = groups.reduce((s, g) => s + g.reduce((t, v) => t + (v - cxMean(g)) ** 2, 0), 0);
  const F = ssb / (k - 1) / (ssw / (n - k));
  return { F, p: cxFP(F, k - 1, n - k), eta2: ssb / (ssb + ssw) };
}
function cxKruskal(groups) { // Kruskal-Wallis H with tie correction
  const all = groups.flat(), r = cxRanks(all), n = all.length;
  let i = 0, H = 0;
  for (const g of groups) { const R = r.slice(i, i + g.length).reduce((s, v) => s + v, 0); H += (R * R) / g.length; i += g.length; }
  H = (12 / (n * (n + 1))) * H - 3 * (n + 1);
  const t = {}; all.forEach((v) => (t[v] = (t[v] || 0) + 1));
  const c = 1 - Object.values(t).reduce((s, v) => s + v ** 3 - v, 0) / (n ** 3 - n);
  H = c > 0 ? H / c : H;
  return { H, p: cxChi2P(H, groups.length - 1) };
}
function cxChi2Table(T) { // chi-square test of independence for an r × c table of counts
  const R = T.map((r) => r.reduce((s, v) => s + v, 0)), C = T[0].map((_, j) => T.reduce((s, r) => s + r[j], 0)), N = R.reduce((s, v) => s + v, 0);
  let x = 0;
  T.forEach((r, i) => r.forEach((o, j) => { const e = (R[i] * C[j]) / N; if (e > 0) x += (o - e) ** 2 / e; }));
  const df = (T.length - 1) * (T[0].length - 1);
  return { chi2: x, df, p: cxChi2P(x, df), v: Math.sqrt(x / (N * (Math.min(T.length, T[0].length) - 1))) };
}

// ---------- multiple regression (several variables at once) ----------
function cxMReg(X, y) { // OLS with heteroskedasticity-robust (HC1) standard errors
  const n = y.length, k = X[0].length;
  if (n <= k + 1) return null;
  const ls = cxLS(X, y);
  if (!ls) return null;
  const inv = [];
  for (let j = 0; j < k; j++) { const col = cxSolve(ls.XtX, Array.from({ length: k }, (_, i) => (i === j ? 1 : 0))); if (!col) return null; inv.push(col); }
  const e = X.map((r, i) => y[i] - r.reduce((s, v, j) => s + v * ls.b[j], 0));
  const meat = Array.from({ length: k }, () => new Array(k).fill(0));
  X.forEach((r, i) => { for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) meat[a][b] += r[a] * r[b] * e[i] * e[i]; });
  const V = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { let s = 0; for (let c = 0; c < k; c++) for (let d = 0; d < k; d++) s += inv[a][c] * meat[c][d] * inv[d][b]; V[a][b] = (s * n) / (n - k); }
  const my = cxMean(y), tss = y.reduce((s, v) => s + (v - my) ** 2, 0), rss = e.reduce((s, v) => s + v * v, 0);
  const se = V.map((r, i) => Math.sqrt(Math.max(0, r[i])));
  return { b: ls.b, se, p: ls.b.map((b, i) => (se[i] > 0 ? cxTP(b / se[i], n - k) : NaN)), r2: tss ? 1 - rss / tss : 0, n, k };
}
function cxBH(ps) { // Benjamini-Hochberg adjusted p-values (false discovery rate)
  const m = ps.length, idx = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m);
  let prev = 1;
  for (let r = m; r >= 1; r--) { const [p, i] = idx[r - 1]; prev = Math.min(prev, (p * m) / r); q[i] = prev; }
  return q;
}
const cxTr = (I, v) => (I && I.log && v > 0 ? Math.log10(v) : v); // skewed figures enter on a log scale
function cxRows(ids) { // countries that have every one of the indicators
  const V = cx.ind.values;
  return Object.keys(V).filter((iso) => ids.every((id) => V[iso][id] && (!cx.byId[id]?.log || V[iso][id][0] > 0)))
    .map((iso) => ({ iso, v: Object.fromEntries(ids.map((id) => [id, cxTr(cx.byId[id], V[iso][id][0])])) }));
}
// Step-by-step: X alone, then add each extra variable; all steps on the same countries
function cxCols(id, rows) { // a variable's regression columns: itself, or one yes/no column per group of a multi-group variable
  if (!cxMulti(cx.byId[id])) return [rows.map((r) => r.v[id])];
  const counts = {};
  rows.forEach((r) => (counts[r.v[id]] = (counts[r.v[id]] || 0) + 1));
  const codes = Object.keys(counts).map(Number).sort((a, b) => counts[b] - counts[a]);
  return codes.slice(1).map((c) => rows.map((r) => (r.v[id] === c ? 1 : 0)));
}
function cxSteps(yId, xId, zIds) {
  const rows = cxRows([yId, xId, ...zIds]);
  if (rows.length < Math.max(12, zIds.length + 6)) return { n: rows.length, steps: [] };
  const y = rows.map((r) => r.v[yId]), steps = [];
  const cols = Object.fromEntries([xId, ...zIds].map((id) => [id, cxCols(id, rows)]));
  const design = (ids) => rows.map((_, i) => [1, ...ids.flatMap((id) => cols[id].map((c) => c[i]))]);
  for (let s = 0; s <= zIds.length; s++) {
    const ids = [xId, ...zIds.slice(0, s)];
    const m = cxMReg(design(ids), y);
    if (!m) break;
    steps.push({ added: s ? zIds[s - 1] : null, ids, m, b: m.b[1], se: m.se[1], p: m.p[1] });
  }
  const sdy = Math.sqrt(cxVar(y)), last = steps.at(-1);
  if (last) {
    let j = 1;
    last.importance = last.ids.map((id) => {
      const k = cols[id].length, others = last.ids.filter((o) => o !== id);
      const r2w = others.length ? cxMReg(design(others), y)?.r2 ?? 0 : 0;
      const beta = k === 1 ? (last.m.b[j] * Math.sqrt(cxVar(cols[id][0]))) / sdy : null;
      const pv = k === 1 ? last.m.p[j] : Math.min(...last.m.p.slice(j, j + k));
      j += k;
      return { id, beta, unique: Math.max(0, last.m.r2 - r2w), p: pv, groups: k > 1 ? k + 1 : null };
    });
  }
  return { n: rows.length, steps, rows };
}
function cxStepVerdict(prev, cur) {
  const sig = (s) => s.p < 0.1, ratio = Math.abs(cur.b) / Math.max(1e-12, Math.abs(prev.b));
  if (Math.sign(cur.b) !== Math.sign(prev.b) && sig(cur) && sig(prev)) return ["reverses", "Reverses"];
  if ((sig(prev) && !sig(cur)) || (ratio < 0.5 && sig(prev))) return ["explained", "Mostly explained by"];
  if ((!sig(prev) && sig(cur)) || (ratio > 1.5 && sig(cur))) return ["revealed", "Revealed by"];
  return ["survives", "Survives"];
}
// Does the link differ between two groups? y ~ x + g + x·g
function cxSplit(yId, xId, byId) {
  const B = cx.byId[byId], rows = cxRows([yId, xId, byId]);
  if (rows.length < 16) return null;
  let g, labels;
  if (B.kind === "cat") { g = rows.map((r) => (r.v[byId] >= 0.5 ? 1 : 0)); labels = [B.cats["0"], B.cats["1"]]; }
  else { const med = d3.median(rows, (r) => r.v[byId]); g = rows.map((r) => (r.v[byId] > med ? 1 : 0)); labels = [`Lower ${cxLow(B.label)}`, `Higher ${cxLow(B.label)}`]; }
  const y = rows.map((r) => r.v[yId]), x = rows.map((r) => r.v[xId]);
  const m = cxMReg(rows.map((r, i) => [1, x[i], g[i], x[i] * g[i]]), y);
  const fit = (k) => { const ii = g.map((v, i) => (v === k ? i : -1)).filter((i) => i >= 0); if (ii.length < 5) return null; const mm = cxMReg(ii.map((i) => [1, x[i]]), ii.map((i) => y[i])); return mm && { b0: mm.b[0], b1: mm.b[1], p: mm.p[1], n: ii.length }; };
  return { rows, g, labels, m, inter_p: m ? m.p[3] : NaN, fits: [fit(0), fit(1)] };
}
// Insight finder: for one Y, test every X alone and with each common confounder
function cxFind(yId) {
  const Y = cx.byId[yId], res = [];
  for (const X of cx.ind.indicators) {
    if (X.id === yId || X.n < 15 || cxMulti(X)) continue;
    const base = cxRows([yId, X.id]);
    if (base.length < 15) continue;
    const m0 = cxMReg(base.map((r) => [1, r.v[X.id]]), base.map((r) => r.v[yId]));
    if (!m0) continue;
    const ctl = [];
    for (const z of CX_CONTROLS) {
      if (z === X.id || z === yId || !cx.byId[z]) continue;
      const rows = cxRows([yId, X.id, z]);
      if (rows.length < 15) continue;
      const y = rows.map((r) => r.v[yId]);
      const a = cxMReg(rows.map((r) => [1, r.v[X.id]]), y), b = cxMReg(rows.map((r) => [1, r.v[X.id], r.v[z]]), y);
      if (a && b) ctl.push({ z, n: rows.length, b0: a.b[1], p0: a.p[1], b1: b.b[1], p1: b.p[1] });
    }
    const sx = Math.sqrt(cxVar(base.map((r) => r.v[X.id]))), sy = Math.sqrt(cxVar(base.map((r) => r.v[yId])));
    if (Math.abs((m0.b[1] * sx) / sy) > 0.9) continue; // near-duplicates (the same thing measured twice) are not insights
    res.push({ x: X.id, n: base.length, b: m0.b[1], p: m0.p[1], r: (m0.b[1] * sx) / sy, ctl });
  }
  const q0 = cxBH(res.map((r) => r.p));
  res.forEach((r, i) => (r.q = q0[i]));
  const allCtl = res.flatMap((r) => r.ctl.map((c) => [r, c]));
  const q1 = cxBH(allCtl.map(([, c]) => c.p1));
  allCtl.forEach(([, c], i) => (c.q1 = q1[i]));
  const robust = [], explained = [], hidden = [];
  for (const r of res) {
    if (r.p < 0.05 && r.ctl.length) {
      const worst = r.ctl.map((c) => ({ ...c, ratio: Math.abs(c.b1) / Math.max(1e-12, Math.abs(c.b0)) })).sort((a, b) => a.ratio - b.ratio)[0];
      if (worst.ratio >= 0.5 && Math.sign(worst.b1) === Math.sign(worst.b0)) robust.push({ ...r, worst }); // keeps at least half its size
      else explained.push({ ...r, by: worst });
    }
    if (r.p >= 0.1) {
      const rev = r.ctl.filter((c) => c.p1 < 0.01 && c.p0 >= 0.1 && Math.abs(c.b1) > Math.abs(c.b0)).sort((a, b) => a.p1 - b.p1)[0];
      if (rev) hidden.push({ ...r, by: rev });
    }
  }
  const order = (a, b) => (a.q < 0.1) - (b.q < 0.1) ? (b.q < 0.1) - (a.q < 0.1) : Math.abs(b.r) - Math.abs(a.r);
  robust.sort(order);
  explained.sort(order);
  hidden.forEach((h) => (h.q = h.by.q1));
  hidden.sort((a, b) => a.q - b.q);
  return { y: yId, tested: res.length, tests: res.length + allCtl.length, robust, explained, hidden };
}

async function initConnections() {
  const pane = document.getElementById("pane-connections");
  if (!pane) return;
  await cxLoad();
  if (!cx.ind) { pane.insertAdjacentHTML("afterbegin", '<div class="panel empty">Connections data not available yet.</div>'); return; }
  const opts = CX_BUNDLES.map(([b, label]) => `<optgroup label="${esc(label)}">${cx.ind.indicators.filter((i) => i.bundle === b && i.n >= 12)
    .map((i) => `<option value="${esc(i.id)}">${esc(i.label)}${i.kind === "cat" ? " · groups" : ""} (${i.n})</option>`).join("")}</optgroup>`).join("");
  document.getElementById("cxe-x").innerHTML = opts;
  document.getElementById("cxe-y").innerHTML = opts;
  document.getElementById("cxe-presets").innerHTML = CX_PRESETS.filter(([a, b]) => cx.byId[a] && cx.byId[b])
    .map(([a, b, l]) => `<button type="button" class="cx-chip" data-px="${a}" data-py="${b}">${esc(l)}</button>`).join("");
  const zopts = (first) => `<option value="">${first}</option>` + CX_BUNDLES.map(([b, label]) => `<optgroup label="${esc(label)}">${cx.ind.indicators.filter((i) => i.bundle === b && i.n >= 12)
    .map((i) => `<option value="${esc(i.id)}">${esc(i.label)}${i.kind === "cat" ? " · groups" : ""}</option>`).join("")}</optgroup>`).join("");
  document.getElementById("cxe-zadd").innerHTML = zopts("+ Add a variable…");
  document.getElementById("cxe-by").innerHTML = zopts("— no split —").replace(/<option value="(gov_family)">[^<]*<\/option>/g, "");
  document.getElementById("cxf-y").innerHTML = CX_BUNDLES.map(([b, label]) => `<optgroup label="${esc(label)}">${cx.ind.indicators.filter((i) => i.bundle === b && i.n >= 15 && i.kind !== "cat")
    .map((i) => `<option value="${esc(i.id)}">${esc(i.label)}</option>`).join("")}</optgroup>`).join("");
  document.getElementById("cxf-y").value = "happiness";
  const byc = Object.entries(cx.ind.links).filter(([, L]) => "elecfx" in L).map(([iso]) => [iso, cxCountry(iso)?.name || iso]).sort((a, b) => a[1].localeCompare(b[1]));
  const sel = document.getElementById("cxe-country");
  if (sel) sel.innerHTML += byc.map(([i, nm]) => `<option value="${esc(i)}">${esc(nm)}</option>`).join("");
  pane.addEventListener("change", (ev) => {
    if (ev.target.id === "cxe-country") { if (ev.target.value) cxGo("elecfx", ev.target.value); ev.target.value = ""; return; }
    if (ev.target.id === "cxe-x") cxe.x = ev.target.value;
    if (ev.target.id === "cxe-y") cxe.y = ev.target.value;
    if (ev.target.id === "cxe-income") cxe.income = ev.target.checked;
    if (ev.target.id === "cxe-zadd") { const v = ev.target.value; ev.target.value = ""; if (!v || cxe.z.includes(v) || v === cxe.x || v === cxe.y || cxe.z.length >= 4) return; cxe.z.push(v); }
    if (ev.target.id === "cxe-by") cxe.by = ev.target.value;
    if (ev.target.id === "cxf-y") return;
    if (ev.target.id.startsWith("cxt-")) {
      const id = ev.target.id, v = ev.target.value;
      if (id === "cxt-iso") cxt.iso = v;
      if (id === "cxt-x") cxt.x = v;
      if (id === "cxt-y") cxt.y = v;
      if (id === "cxt-lag") cxt.lag = +v;
      if (id === "cxt-zadd" && v && !cxt.z.includes(v) && cxt.z.length < 4) cxt.z.push(v);
      cxtRender(true);
      return;
    }
    cxeRender(true);
  });
  pane.addEventListener("click", (ev) => {
    const p = ev.target.closest("[data-px]"), f = ev.target.closest("[data-fit]");
    if (p) { cxe.x = p.dataset.px; cxe.y = p.dataset.py; cxeRender(true); }
    if (f) { cxe.fit = f.dataset.fit; cxeRender(true); }
    if (ev.target.closest("#cxe-swap")) { [cxe.x, cxe.y] = [cxe.y, cxe.x]; cxeRender(true); }
    const md = ev.target.closest("[data-mode]"), tr = ev.target.closest("[data-tr]"), fq = ev.target.closest("[data-freq]"), tp = ev.target.closest("[data-tpx]"), tz = ev.target.closest("[data-tzrm]");
    if (md) { cxSetMode(md.dataset.mode, true); return; }
    if (tr) { cxt.tr = tr.dataset.tr; cxtRender(true); return; }
    if (fq) { cxt.freq = fq.dataset.freq; cxtRender(true); return; }
    if (tp) { cxt.x = tp.dataset.tpx; cxt.y = tp.dataset.tpy; cxt.z = []; cxt.lag = 0; cxtRender(true); return; }
    if (tz) { cxt.z = cxt.z.filter((z) => z !== tz.dataset.tzrm); cxtRender(true); return; }
    if (ev.target.closest("#cxt-swap")) { [cxt.x, cxt.y] = [cxt.y, cxt.x]; cxtRender(true); return; }
    const rm = ev.target.closest("[data-zrm]");
    if (rm) { cxe.z = cxe.z.filter((z) => z !== rm.dataset.zrm); cxeRender(true); }
    if (ev.target.closest("#cxf-go")) cxfRun();
    const fx = ev.target.closest("[data-fx]");
    if (fx) {
      const [x, y, z] = fx.dataset.fx.split("|");
      Object.assign(cxe, { x, y, z: z ? [z] : [], by: "" });
      cxeRender(true);
      document.getElementById("cxe-chart").scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
  const show = (sub) => {
    const parts = decodeURIComponent(sub || "").split("~");
    if (parts[0] === "ts") { // one country over time: ts~ISO~x~y~transform~freq~z1,z2~lag
      const [, iso, x, y, tr, fq, zs, lag] = parts;
      Object.assign(cxt, { iso: iso || cxt.iso, x: x || cxt.x, y: y || cxt.y, tr: ["yoy", "pop", "level"].includes(tr) ? tr : cxt.tr,
        freq: fq === "M" ? "M" : "Q", z: zs ? zs.split(",").filter(Boolean) : [], lag: +lag || 0 });
      cxSetMode("time", false);
      return;
    }
    if (cxe.mode === "time") cxSetMode("cross", false);
    const [a, b, f, zs, by] = parts;
    if (cx.byId[a] && cx.byId[b]) { cxe.x = a; cxe.y = b; }
    if (["linear", "best", "loess", "none"].includes(f)) cxe.fit = f;
    if (zs !== undefined) cxe.z = zs.split(",").filter((z) => cx.byId[z]).slice(0, 4);
    if (by !== undefined) cxe.by = cx.byId[by] ? by : "";
    cxeRender(false);
  };
  if (tabState.active === "connections") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "connections") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "connections") (cxe.mode === "time" ? cxtRender(false) : cxeRender(false)); }, 150); });
}

async function cxSetMode(mode, push) {
  cxe.mode = mode;
  document.querySelectorAll("#cxe-mode button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  document.getElementById("cxe-cross").hidden = mode === "time";
  document.getElementById("cxt").hidden = mode !== "time";
  const finder = document.getElementById("cxf");
  if (finder) finder.hidden = mode === "time";
  if (mode === "time") { if (!cxt.inited) { await cxtInit(); cxt.inited = true; } cxtRender(push); }
  else cxeRender(push);
}

const cxPf = (p) => (p == null || isNaN(p) ? "—" : p < 0.001 ? "p &lt; 0.001" : "p = " + p.toFixed(p < 0.01 ? 3 : 2));
const cxLow = (s) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s); // "GDP" stays "GDP"
const cxStr = (r) => { const a = Math.abs(r); return a < 0.2 ? "no clear" : a < 0.4 ? "a weak" : a < 0.6 ? "a moderate" : "a strong"; };
const cxUnit = (I, v) => `${+(+v).toFixed(I.decimals)}${I.unit.startsWith("%") ? "%" : " " + I.unit}`;

function cxeRender(push) {
  const X = cx.byId[cxe.x], Y = cx.byId[cxe.y];
  if (!X || !Y) return;
  document.getElementById("cxe-x").value = cxe.x;
  document.getElementById("cxe-y").value = cxe.y;
  document.getElementById("cxe-income").checked = cxe.income;
  document.querySelectorAll("#cxe-fit button").forEach((b) => b.classList.toggle("on", b.dataset.fit === cxe.fit));
  const fitBar = document.getElementById("cxe-fit");
  if (fitBar) fitBar.hidden = X.kind === "cat" || Y.kind === "cat";
  if (push) setTabSub(cxe.x + "~" + cxe.y + (cxe.fit !== "best" || cxe.z.length || cxe.by ? "~" + cxe.fit : "") + (cxe.z.length || cxe.by ? "~" + cxe.z.join(",") + "~" + cxe.by : ""));
  document.getElementById("cxe-by").value = cxe.by;
  document.getElementById("cxe-zchips").innerHTML = cxe.z.map((z) => `<span class="cx-chip cxe-zchip">${esc(cx.byId[z]?.label || z)} <button type="button" data-zrm="${esc(z)}" aria-label="Remove">×</button></span>`).join("");
  const V = cx.ind.values;
  const top = (iso) => (cxCountry(iso)?.economy?.gdp_rank || 999) <= 25;
  const pts = Object.entries(V).filter(([, v]) => v[cxe.x] && v[cxe.y] && (X.kind === "cat" || !X.log || v[cxe.x][0] > 0) && (Y.kind === "cat" || !Y.log || v[cxe.y][0] > 0))
    .map(([iso, v]) => ({ iso, x: v[cxe.x][0], y: v[cxe.y][0], z: v.gdp_pc?.[0], top: top(iso), name: cxCountry(iso)?.name || iso }));
  const box = document.getElementById("cxe-chart"), stats = document.getElementById("cxe-stats");
  document.getElementById("cxe-src").innerHTML = `${cxLink(X.tab, "", esc(X.label))} <span class="muted">${esc(X.source)}</span> · ${cxLink(Y.tab, "", esc(Y.label))} <span class="muted">${esc(Y.source)}</span>`;
  if (pts.length < 8) { box.innerHTML = `<div class="empty">Only ${pts.length} countries have both figures; pick another pair.</div>`; stats.innerHTML = ""; }
  else if (X.kind === "cat" && Y.kind === "cat") (cxMulti(X) || cxMulti(Y) ? cxeCatTable(X, Y, pts, box, stats) : cxeTwoCats(X, Y, pts, box, stats));
  else if (cxMulti(X) || cxMulti(Y)) cxeManyGroups(cxMulti(X) ? X : Y, cxMulti(X) ? Y : X, pts.map((p) => (cxMulti(X) ? p : { ...p, x: p.y, y: p.x })), box, stats);
  else if (X.kind === "cat" || Y.kind === "cat") cxeGroups(X.kind === "cat" ? X : Y, X.kind === "cat" ? Y : X, pts.map((p) => (X.kind === "cat" ? p : { ...p, x: p.y, y: p.x })), box, stats);
  else cxeNumeric(X, Y, pts, box, stats);
  cxeRenderSteps();
}

// ---------- "Add variables": step-by-step table, who explains what, does it depend on…? ----------
function cxeRenderSteps() {
  const el = document.getElementById("cxe-steps");
  if (!el) return;
  const X = cx.byId[cxe.x], Y = cx.byId[cxe.y];
  if (!cxe.z.length && !cxe.by) { el.innerHTML = '<p class="muted">Add variables above to test whether the link holds once other things are taken into account, or split the countries to see whether it depends on something.</p>'; return; }
  if (Y.kind === "cat") { el.innerHTML = '<p class="muted">Pick a numeric variable as the one going up (Y) to add variables.</p>'; return; }
  if (cxMulti(X)) { el.innerHTML = `<p class="muted">${esc(X.label)} has several groups, so it has no single “effect”. Put it in “+ Add a variable” instead (it enters as one yes/no per group) with a numeric figure across, or read the group comparison above.</p>`; return; }
  const unit = X.kind === "cat" ? `being “${esc(X.cats["1"])}”` : X.log ? `10× more ${esc(cxLow(X.label))}` : `1 ${esc(X.unit)} more ${esc(cxLow(X.label))}`;
  const yu = (v) => `${v > 0 ? "+" : ""}${Y.log ? (100 * (10 ** v - 1)).toFixed(Math.abs(v) < 0.005 ? 2 : 0) + "%" : (Math.abs(v) < 0.1 && v !== 0 ? (+v).toPrecision(2) : (+v).toFixed(Math.max(1, Y.decimals))) + (Y.unit.startsWith("%") ? " pts" : " " + esc(Y.unit))}`;
  let html = "";
  if (cxe.z.length) {
    const R = cxSteps(cxe.y, cxe.x, cxe.z);
    if (!R.steps.length) html += `<p class="muted">Only ${R.n} countries have all ${cxe.z.length + 2} figures; remove a variable to get a usable sample.</p>`;
    else {
      const st = R.steps, first = st[0], last = st.at(-1);
      const rows = st.map((s, i) => {
        const v = i ? cxStepVerdict(st[i - 1], s) : null;
        return `<tr><td>${i ? `+ ${esc(cx.byId[s.added].label)}` : `${esc(X.label)} alone`}</td><td class="num">${yu(s.b)} <span class="muted">(${yu(s.b - 1.645 * s.se)} to ${yu(s.b + 1.645 * s.se)})</span></td>
          <td class="muted">${cxPf(s.p)}</td><td class="num">${(100 * s.m.r2).toFixed(0)}%</td><td>${v ? `<span class="cxe-v ${v[0]}">${v[1]}${v[0] === "explained" || v[0] === "revealed" ? " " + esc(cxLow(cx.byId[s.added].label)) : ""}</span>` : ""}</td></tr>`;
      }).join("");
      const ch = last.b / first.b;
      const sum = Math.sign(last.b) !== Math.sign(first.b) && last.p < 0.1 ? "<strong>reverses direction</strong>"
        : first.p < 0.1 && last.p >= 0.1 ? `<strong>is no longer clear</strong> (${cxPf(last.p)})`
        : first.p >= 0.1 && last.p < 0.1 ? `<strong>only shows up once the others are included</strong>: it was hidden`
        : ch < 0.5 ? `<strong>shrinks by ${(100 * (1 - ch)).toFixed(0)}%</strong>: much of it came from the other variables`
        : ch > 1.5 ? `<strong>gets ${ch.toFixed(1)}× stronger</strong>: the others were masking part of it` : "<strong>survives</strong> about unchanged";
      const coll = cxe.z.filter((z) => Math.abs(cxPearson(R.rows.map((r) => r.v[cxe.x]), R.rows.map((r) => r.v[z]))) > 0.8);
      html += `<h4>Step by step <span class="muted">(same ${R.n} countries in every step)</span></h4>
        <div class="table-scroll"><table class="cxe-st"><thead><tr><th>Model</th><th class="num">Effect of ${unit} on ${esc(cxLow(Y.label))} <span class="muted">90% range</span></th><th></th><th class="num">Explains</th><th>What happened</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p>Once ${cxe.z.map((z) => esc(cxLow(cx.byId[z].label))).join(", ")} ${cxe.z.length > 1 ? "are" : "is"} taken into account, the link between ${esc(cxLow(X.label))} and ${esc(cxLow(Y.label))} ${sum}.</p>
        ${coll.length ? `<p class="muted">⚠ ${coll.map((z) => esc(cx.byId[z].label)).join(", ")} move${coll.length > 1 ? "" : "s"} almost in step with ${esc(cxLow(X.label))} (|r| > 0.8): the data cannot fully separate their effects.</p>` : ""}
        <h4>Who explains what <span class="muted">(final model, ${(100 * last.m.r2).toFixed(0)}% of the differences explained)</span></h4>
        <div class="cxe-imp">${last.importance.slice().sort((a, b) => b.unique - a.unique).map((v) => `<div class="cxe-imp-row"><span>${esc(cx.byId[v.id].label)}</span>
          <span class="cxe-imp-bar"><span style="width:${Math.min(100, (100 * v.unique) / Math.max(0.01, last.m.r2))}%"></span></span>
          <span class="num">${(100 * v.unique).toFixed(0)} pts</span><span class="muted">${v.beta == null ? `${v.groups} groups · lowest ${cxPf(v.p)}` : `${v.beta >= 0 ? "↑" : "↓"} ${Math.abs(v.beta).toFixed(2)} SD · ${cxPf(v.p)}`}</span></div>`).join("")}</div>
        <p class="caption">“Pts” = how much of the explained share is lost if that variable is dropped (its own contribution; the rest is shared). ↑/↓ = direction and size of the effect in standard deviations. Adding a variable that is itself a result of ${esc(cxLow(X.label))} can hide a real effect; adding variables never proves cause.</p>`;
    }
  }
  if (cxe.by) {
    const S = cxSplit(cxe.y, cxe.x, cxe.by);
    if (!S || !S.m) html += `<p class="muted">Not enough countries to split by ${esc(cx.byId[cxe.by].label)}.</p>`;
    else {
      const f = S.fits;
      html += `<h4>Does it depend on ${esc(cxLow(cx.byId[cxe.by].label))}?</h4><table class="cxe-st"><thead><tr><th>Group</th><th class="num">Countries</th><th class="num">Effect of ${unit}</th><th></th></tr></thead><tbody>
        ${[0, 1].map((k) => `<tr><td><span class="cxe-gdot g${k}"></span>${esc(S.labels[k])}</td><td class="num">${f[k]?.n ?? 0}</td><td class="num">${f[k] ? yu(f[k].b1) : na}</td><td class="muted">${f[k] ? cxPf(f[k].p) : ""}</td></tr>`).join("")}</tbody></table>
        <p>${S.inter_p < 0.1 ? `<strong>Yes</strong>: the link is clearly different between the two groups (interaction ${cxPf(S.inter_p)}).` : `<strong>Not clearly</strong>: the difference between the groups could be chance (interaction ${cxPf(S.inter_p)}).`} The chart colours the two groups and draws a line for each.</p>`;
    }
  }
  el.innerHTML = html;
}

function cxfRun() {
  const yId = document.getElementById("cxf-y").value, out = document.getElementById("cxf-out"), Y = cx.byId[yId];
  if (!Y) return;
  const t0 = Date.now(), F = cxFind(yId), lab = (id) => esc(cx.byId[id]?.label || id);
  const item = (r, extra, z) => `<li><button type="button" class="cxf-item" data-fx="${esc(r.x)}|${esc(yId)}|${esc(z || "")}"><strong>${lab(r.x)}</strong>
    <span class="muted">${r.r >= 0 ? "↑" : "↓"} ${Math.abs(r.r).toFixed(2)} · ${r.n} countries</span>
    ${r.q < 0.1 ? '<span class="cxf-ok">passes the false-discovery check</span>' : `<span class="cxf-luck">could be luck (q = ${r.q.toFixed(2)})</span>`}<br><span class="small">${extra}</span></button></li>`;
  const list = (h, d, arr, f) => `<div><h4>${h} <span class="muted">(${arr.length})</span></h4><p class="caption">${d}</p><ul class="cxf-list">${arr.slice(0, 8).map(f).join("") || '<li class="muted">None.</li>'}</ul></div>`;
  const listed = F.robust.length + F.explained.length + F.hidden.length, passed = [...F.robust, ...F.explained, ...F.hidden].filter((r) => r.q < 0.1).length;
  out.innerHTML = `<p>Tested ${F.tested} figures against <strong>${esc(cxLow(Y.label))}</strong> (${F.tests} regressions in ${Date.now() - t0} ms). Listed: links with p &lt; 0.05. With ${F.tested} figures, about ${Math.round(F.tested * 0.05)} would reach that by luck alone, so each finding also gets a <strong>false-discovery check</strong> (Benjamini-Hochberg, 10%): ${passed} of ${listed} pass it${passed < listed ? "; the others are leads, not results" : ""}.</p>
    <div class="cxf-grid">
      ${list("Robust links", "Keeps at least half its size when each usual suspect is held fixed.", F.robust, (r) => item(r, `still there holding ${lab(r.worst.z)} fixed (weakest case: ${(100 * r.worst.ratio).toFixed(0)}% of the effect left${r.worst.p1 >= 0.1 ? `, but less certain: ${cxPf(r.worst.p1)}, because the two move together` : ""})`, r.worst.z))}
      ${list("Explained away", "Shrinks by more than half (or flips) once something else is held fixed: both mostly go with that.", F.explained, (r) => item(r, `mostly explained by <strong>${lab(r.by.z)}</strong> (${(100 * Math.abs(r.by.b1) / Math.max(1e-9, Math.abs(r.by.b0))).toFixed(0)}% of the effect left, ${cxPf(r.by.p1)})`, r.by.z))}
      ${list("Hidden links", "No clear link alone, but one appears once something is held fixed.", F.hidden, (r) => item(r, `appears holding <strong>${lab(r.by.z)}</strong> fixed (${cxPf(r.by.p1)})`, r.by.z))}
    </div><p class="caption">Usual suspects: ${CX_CONTROLS.map(lab).join(", ")}. Click a finding to open it step by step above. A finding is a lead to look into, not proof of cause.</p>`;
}

function cxeNumeric(X, Y, pts, box, stats) {
  const n = pts.length;
  // correlations on the scales shown (log where the indicator is skewed); curve fits on the raw values
  const tx = (v) => (X.log ? Math.log10(v) : v), ty = (v) => (Y.log ? Math.log10(v) : v);
  const xs = pts.map((p) => tx(p.x)), ys = pts.map((p) => ty(p.y));
  const r = cxPearson(xs, ys), rho = cxPearson(cxRanks(xs), cxRanks(ys)), kd = cxKendall(xs, ys), dc = cxDcor(xs, ys);
  const withZ = pts.filter((p) => p.z > 0 && cxe.x !== "gdp_pc" && cxe.y !== "gdp_pc");
  const rp = cxe.income && withZ.length >= 12 ? cxPartial(withZ.map((p) => tx(p.x)), withZ.map((p) => ty(p.y)), withZ.map((p) => Math.log10(p.z))) : null;
  const fits = cxFits(pts.map((p) => p.x), pts.map((p) => p.y)), lin = fits.find((f) => f.id === "linear"), best = fits[0];
  const curved = best.id !== "linear" && lin.daic >= 2;
  const shape = (f) => {
    if (f.id === "log") return f.b[1] > 0 ? "rises quickly at first, then flattens out" : "falls quickly at first, then flattens out";
    if (f.id === "exp") return f.b[1] > 0 ? "grows faster and faster" : "drops off fast, then levels out";
    if (f.id === "power") return f.b[1] > 1 ? "grows more than proportionally" : f.b[1] > 0 ? "grows less than proportionally" : "falls with diminishing effect";
    if (f.id === "quad") {
      const xv = -f.b[1] / (2 * f.b[2]), [lo, hi] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))];
      if (xv > lo && xv < hi) return f.b[2] > 0 ? `is U-shaped (lowest around ${cxUnit(X, xv)})` : `peaks in the middle (highest around ${cxUnit(X, xv)})`;
      return f.b[2] > 0 ? "curves upward" : "curves downward";
    }
    return "follows a straight line";
  };
  const xl = esc(cxLow(X.label)), yl = esc(cxLow(Y.label));
  let verdict;
  if (Math.abs(r) < 0.2 && dc.p < 0.05) verdict = `<strong>No straight-line link (r = ${r.toFixed(2)}), but a real non-linear pattern</strong>: distance correlation ${dc.d.toFixed(2)} (${cxPf(dc.p)}). ${curved ? `The relationship ${shape(best)}.` : "The shape is irregular; look at the smoothed line."}`;
  else if (Math.abs(r) < 0.2 && Math.abs(rho) < 0.2) verdict = `<strong>No clear link</strong> across ${n} countries (r = ${r.toFixed(2)}, Spearman ${rho.toFixed(2)}; distance correlation ${dc.d.toFixed(2)}, ${cxPf(dc.p)}).`;
  else {
    verdict = `<strong>${cxStr(r)[0].toUpperCase() + cxStr(r).slice(1)} ${r > 0 ? "positive" : "negative"} link</strong> across ${n} countries: when ${xl} is higher, ${yl} tends to be ${r > 0 ? "higher" : "lower"} (r = ${r.toFixed(2)}, ${cxPf(cxRP(r, n))}).`;
    if (Math.abs(rho) - Math.abs(r) >= 0.12) verdict += ` The rank correlation is stronger (${rho.toFixed(2)}): the link is consistent but not straight.`;
    if (curved) verdict += ` <strong>Best described as ${best.name.toLowerCase()}</strong> (explains ${(100 * best.r2).toFixed(0)}% of the differences vs ${(100 * lin.r2).toFixed(0)}% for a straight line): ${yl} ${shape(best)}.`;
  }
  if (n < 15) verdict += " With this few countries any pattern could still be chance.";
  if (rp != null) verdict += Math.abs(rp) < Math.abs(r) / 2 ? ` <strong>Mostly explained by income:</strong> comparing countries of similar wealth, the link drops to ${rp.toFixed(2)}.` : ` It survives comparing countries of similar wealth (${rp.toFixed(2)}).`;
  stats.innerHTML = `<div class="cxe-two"><div><h4>How they move together</h4><table class="cxe-st"><tbody>
      <tr><td>Straight line <span class="muted">Pearson r</span></td><td class="num">${r.toFixed(2)}</td><td class="muted">${cxPf(cxRP(r, n))}</td></tr>
      <tr><td>Rising or falling, any shape <span class="muted">Spearman ρ</span></td><td class="num">${rho.toFixed(2)}</td><td class="muted">${cxPf(cxRP(rho, n))}</td></tr>
      <tr><td>Pairs in the same order <span class="muted">Kendall τ</span></td><td class="num">${kd.tau.toFixed(2)}</td><td class="muted">${cxPf(kd.p)}</td></tr>
      <tr><td>Any dependence, incl. U-shapes <span class="muted">distance correlation</span></td><td class="num">${dc.d.toFixed(2)}</td><td class="muted">${cxPf(dc.p)} <span title="200 random shuffles">(perm.)</span></td></tr>
      ${rp != null ? `<tr><td>Straight line, holding income fixed <span class="muted">partial r</span></td><td class="num">${rp.toFixed(2)}</td><td class="muted">${cxPf(cxRP(rp, withZ.length - 1))}</td></tr>` : ""}
      <tr><td>Countries</td><td class="num">${n}</td><td></td></tr></tbody></table></div>
    <div><h4>Which curve fits best</h4><table class="cxe-st"><thead><tr><th>Shape</th><th class="num">Explains</th><th class="num">ΔAIC</th></tr></thead><tbody>
      ${fits.map((f) => `<tr class="${f === best ? "on" : ""}"><td>${esc(f.name)} <span class="muted">${esc(f.formula)}</span></td><td class="num">${(100 * f.r2).toFixed(0)}%</td><td class="num">${f.daic.toFixed(1)}</td></tr>`).join("")}</tbody></table>
      <p class="caption">“Explains” = R², the share of the differences in ${yl} the curve accounts for. ΔAIC compares shapes with a penalty for extra parameters: 0 = best; above 2 = clearly worse.</p></div></div>
    <p>${verdict}</p>
    <p class="caption">Correlation is not causation: a third factor (income, geography, history) can drive both. Figures come from different years.${X.log || Y.log ? " Skewed figures (marked log) are correlated on a log scale." : ""}</p>`;
  if (!box.clientWidth) return;
  const W = box.clientWidth, H = Math.min(440, Math.max(300, W * 0.55)), m = { t: 14, r: 16, b: 42, l: 54 };
  const x = (X.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts, (p) => p.x)).nice().range([m.l, W - m.r]);
  const y = (Y.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts, (p) => p.y)).nice().range([H - m.b, m.t]);
  const f = () => (v) => (Math.abs(v) >= 1000 ? d3.format("~s")(v) : d3.format("~g")(+v.toPrecision(3)));
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${Y.label} against ${X.label}`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text(f());
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(Math.max(3, Math.floor(W / 110)))).join("text").attr("x", x).attr("y", H - m.b + 16).attr("text-anchor", "middle").text(f());
  svg.append("text").attr("class", "cxe-axl").attr("x", (m.l + W - m.r) / 2).attr("y", H - 6).attr("text-anchor", "middle").text(`${X.label} (${X.unit})${X.log ? " · log" : ""}`);
  svg.append("text").attr("class", "cxe-axl").attr("transform", `translate(13,${(m.t + H - m.b) / 2}) rotate(-90)`).attr("text-anchor", "middle").text(`${Y.label} (${Y.unit})${Y.log ? " · log" : ""}`);
  const [x0, x1] = x.domain(), [y0, y1] = y.domain();
  const clip = (v) => Math.max(Math.min(y0, y1), Math.min(Math.max(y0, y1), v));
  let curve = null, cls = "cxe-fit";
  if (cxe.fit === "linear" && !cxe.by) curve = lin;
  if (cxe.fit === "best" && !cxe.by) curve = best;
  if (curve) {
    const xsPlot = d3.range(0, 61).map((i) => (X.log ? x0 * (x1 / x0) ** (i / 60) : x0 + ((x1 - x0) * i) / 60)).filter((v) => curve.id === "linear" || curve.id === "quad" || curve.id === "exp" || v > 0);
    const line = xsPlot.map((v) => [v, curve.pred(v)]).filter(([, v]) => isFinite(v) && (!Y.log || v > 0));
    svg.append("path").attr("class", cls).attr("fill", "none").attr("d", d3.line().x((p) => x(p[0])).y((p) => y(clip(p[1])))(line));
  } else if (cxe.fit === "loess" && !cxe.by) {
    const lo = cxLoess(xs, ys).map(([a, b]) => [X.log ? 10 ** a : a, Y.log ? 10 ** b : b]);
    svg.append("path").attr("class", "cxe-fit loess").attr("fill", "none").attr("d", d3.line().x((p) => x(p[0])).y((p) => y(clip(p[1])))(lo));
  }
  const g = svg.append("g");
  const S = cxe.by ? cxSplit(cxe.y, cxe.x, cxe.by) : null, grp = {};
  if (S) {
    S.rows.forEach((r, i) => (grp[r.iso] = S.g[i]));
    S.fits.forEach((ft, k) => {
      if (!ft) return;
      const line = d3.range(0, 41).map((i) => { const xv = X.log ? x0 * (x1 / x0) ** (i / 40) : x0 + ((x1 - x0) * i) / 40; const yv = ft.b0 + ft.b1 * (X.log ? Math.log10(xv) : xv); return [xv, Y.log ? 10 ** yv : yv]; })
        .filter(([, v]) => isFinite(v) && (!Y.log || v > 0));
      svg.append("path").attr("class", `cxe-gline g${k}`).attr("fill", "none").attr("d", d3.line().x((q) => x(q[0])).y((q) => y(clip(q[1])))(line));
    });
  }
  for (const p of pts.sort((a, b) => a.top - b.top)) {
    const gk = S ? grp[p.iso] : undefined;
    const c = g.append("circle").attr("cx", x(p.x)).attr("cy", y(p.y)).attr("r", p.top ? 5 : 3.5).attr("class", (p.top ? "cxe-dot top" : "cxe-dot") + (gk !== undefined ? ` grp g${gk}` : S ? " grp out" : "")).attr("data-iso", p.iso);
    c.append("title").text(`${p.name}\n${X.label}: ${cxUnit(X, p.x)}\n${Y.label}: ${cxUnit(Y, p.y)}\nClick for Country 360`);
    if (p.top || n <= 30) g.append("text").attr("class", "cxe-lab").attr("x", x(p.x) + 6).attr("y", y(p.y) + 3).text(p.iso);
  }
  box.replaceChildren(svg.node());
}

// One variable is a group (e.g. government's side): compare the groups
function cxeGroups(G, N, pts, box, stats) {
  const lab = (k) => G.cats[String(k)] || String(k);
  const a = pts.filter((p) => p.x === 0), b = pts.filter((p) => p.x === 1);
  if (a.length < 3 || b.length < 3) { box.innerHTML = `<div class="empty">One group has fewer than 3 countries; pick another pair.</div>`; stats.innerHTML = ""; return; }
  const va = a.map((p) => p.y), vb = b.map((p) => p.y), w = cxWelch(va, vb), mw = cxMannWhitney(va, vb);
  let adj = null;
  const wz = pts.filter((p) => p.z > 0);
  if (cxe.income && wz.length >= 12 && N.id !== "gdp_pc") {
    const ls = cxLS(wz.map((p) => [1, p.x, Math.log10(p.z)]), wz.map((p) => p.y));
    if (ls) {
      const res = wz.map((p) => p.y - (ls.b[0] + ls.b[1] * p.x + ls.b[2] * Math.log10(p.z)));
      const s2 = res.reduce((s, e) => s + e * e, 0) / (wz.length - 3);
      const inv = [0, 1, 2].map((j) => cxSolve(ls.XtX, [0, 1, 2].map((i) => (i === j ? 1 : 0))));
      const se = Math.sqrt(s2 * inv[1][1]);
      adj = { b: ls.b[1], p: cxTP(ls.b[1] / se, wz.length - 3) };
    }
  }
  const sig = Math.min(w.p, mw.p) < 0.05 ? "clear" : Math.min(w.p, mw.p) < 0.1 ? "weak" : null;
  let verdict = `Countries in “${esc(lab(1))}” have ${esc(cxLow(N.label))} ${w.diff >= 0 ? "higher" : "lower"} by <strong>${cxUnit(N, Math.abs(w.diff))}</strong> on average than “${esc(lab(0))}” (${b.length} vs ${a.length} countries). `;
  verdict += sig ? `This is ${sig} evidence of a difference (Welch ${cxPf(w.p)}; rank test ${cxPf(mw.p)}).` : `The difference could easily be chance (Welch ${cxPf(w.p)}; rank test ${cxPf(mw.p)}).`;
  if (adj) verdict += ` Comparing countries of similar income, the gap is ${cxUnit(N, adj.b)} (${cxPf(adj.p)}).`;
  stats.innerHTML = `<table class="cxe-st"><thead><tr><th>Group</th><th class="num">Countries</th><th class="num">Average</th><th class="num">Median</th></tr></thead><tbody>
      ${[[0, a], [1, b]].map(([k, g]) => `<tr><td>${esc(lab(k))}</td><td class="num">${g.length}</td><td class="num">${cxUnit(N, cxMean(g.map((p) => p.y)))}</td><td class="num">${cxUnit(N, d3.median(g, (p) => p.y))}</td></tr>`).join("")}
      <tr><td>Difference <span class="muted">Welch t-test</span></td><td></td><td class="num">${w.diff >= 0 ? "+" : ""}${cxUnit(N, w.diff)}</td><td class="muted">${cxPf(w.p)}</td></tr>
      <tr><td>Rank test <span class="muted">Mann-Whitney: chance a “${esc(lab(1))}” country is higher</span></td><td></td><td class="num">${(100 * mw.auc).toFixed(0)}%</td><td class="muted">${cxPf(mw.p)}</td></tr>
      <tr><td>Effect size <span class="muted">Cohen's d (0.2 small, 0.5 medium, 0.8 large)</span></td><td></td><td class="num">${w.d.toFixed(2)}</td><td></td></tr>
      ${adj ? `<tr><td>Gap holding income fixed <span class="muted">regression with log GDP per person</span></td><td></td><td class="num">${cxUnit(N, adj.b)}</td><td class="muted">${cxPf(adj.p)}</td></tr>` : ""}</tbody></table>
    <p>${verdict}</p><p class="caption">Groups are compared directly instead of drawing a line. Correlation is not causation: which side governs is itself shaped by the economy.</p>`;
  if (!box.clientWidth) return;
  const W = box.clientWidth, H = Math.min(420, Math.max(300, W * 0.5)), m = { t: 14, r: 16, b: 42, l: 54 };
  const x = d3.scaleBand().domain([0, 1]).range([m.l, W - m.r]).padding(0.3);
  const y = (N.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts, (p) => p.y)).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${N.label} by ${G.label}`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => d3.format("~g")(+v.toPrecision(3)));
  svg.append("text").attr("class", "cxe-axl").attr("transform", `translate(13,${(m.t + H - m.b) / 2}) rotate(-90)`).attr("text-anchor", "middle").text(`${N.label} (${N.unit})${N.log ? " · log" : ""}`);
  for (const [k, g] of [[0, a], [1, b]]) {
    const cx0 = x(k) + x.bandwidth() / 2, mu = cxMean(g.map((p) => p.y)), se = Math.sqrt(cxVar(g.map((p) => p.y)) / g.length);
    svg.append("text").attr("class", "cxe-glab").attr("x", cx0).attr("y", H - m.b + 18).attr("text-anchor", "middle").text(`${lab(k)} (${g.length})`);
    const [d0, d1] = y.domain(), lo = Math.max(Math.min(d0, d1), mu - 1.645 * se), hi = Math.min(Math.max(d0, d1), mu + 1.645 * se);
    svg.append("rect").attr("class", "cxe-ci").attr("x", cx0 - x.bandwidth() * 0.3).attr("width", x.bandwidth() * 0.6)
      .attr("y", y(hi)).attr("height", Math.max(0, y(lo) - y(hi)));
    svg.append("line").attr("class", "cxe-mean").attr("x1", cx0 - x.bandwidth() * 0.35).attr("x2", cx0 + x.bandwidth() * 0.35).attr("y1", y(mu)).attr("y2", y(mu));
    for (const p of g) {
      const j = ((p.iso.charCodeAt(0) * 31 + p.iso.charCodeAt(1) * 7 + p.iso.charCodeAt(2)) % 100) / 100 - 0.5;
      const c = svg.append("circle").attr("cx", cx0 + j * x.bandwidth() * 0.55).attr("cy", y(p.y)).attr("r", p.top ? 5 : 3.5).attr("class", p.top ? "cxe-dot top" : "cxe-dot").attr("data-iso", p.iso);
      c.append("title").text(`${p.name}\n${G.label}: ${lab(k)}\n${N.label}: ${cxUnit(N, p.y)}\nClick for Country 360`);
      if (p.top) svg.append("text").attr("class", "cxe-lab").attr("x", cx0 + j * x.bandwidth() * 0.55 + 6).attr("y", y(p.y) + 3).text(p.iso);
    }
  }
  box.replaceChildren(svg.node());
}

// Both variables are groups: a 2×2 table and Fisher's exact test
function cxeTwoCats(X, Y, pts, box, stats) {
  const t = [[0, 0], [0, 0]];
  pts.forEach((p) => { if ((p.x === 0 || p.x === 1) && (p.y === 0 || p.y === 1)) t[p.x][p.y]++; });
  const p = cxFisher(t), lx = (k) => X.cats[String(k)], ly = (k) => Y.cats[String(k)];
  const sh = (k) => (t[k][0] + t[k][1] ? (100 * t[k][1]) / (t[k][0] + t[k][1]) : 0);
  box.innerHTML = `<table class="cxe-st cxe-2x2"><thead><tr><th></th><th class="num">${esc(ly(0))}</th><th class="num">${esc(ly(1))}</th><th class="num">Share “${esc(ly(1))}”</th></tr></thead><tbody>
    ${[0, 1].map((k) => `<tr><td>${esc(lx(k))}</td><td class="num">${t[k][0]}</td><td class="num">${t[k][1]}</td><td class="num">${sh(k).toFixed(0)}%</td></tr>`).join("")}</tbody></table>`;
  stats.innerHTML = `<p>“${esc(ly(1))}” is found in ${sh(1).toFixed(0)}% of “${esc(lx(1))}” countries vs ${sh(0).toFixed(0)}% of “${esc(lx(0))}” countries. ${p < 0.05 ? "<strong>Clear evidence</strong> of an association" : p < 0.1 ? "Weak evidence of an association" : "No clear association"} (Fisher's exact test, ${cxPf(p)}).</p>`;
}

// Several groups (e.g. governing party family): averages per group, ANOVA, Kruskal-Wallis, strip plot
function cxeManyGroups(G, N, pts, box, stats) {
  const counts = {};
  pts.forEach((p) => (counts[p.x] = (counts[p.x] || 0) + 1));
  const codes = Object.keys(counts).map(Number).filter((c) => counts[c] >= 2).sort((a, b) => a - b);
  const groups = codes.map((c) => pts.filter((p) => p.x === c));
  if (groups.length < 2) { box.innerHTML = '<div class="empty">Fewer than two groups with data; pick another figure.</div>'; stats.innerHTML = ""; return; }
  const lab = (c) => G.cats[String(c)] || String(c), vals = groups.map((g) => g.map((p) => p.y));
  const an = cxAnova(vals), kw = cxKruskal(vals), all = vals.flat(), gm = cxMean(all);
  const party = (iso) => cx.ind.values[iso]?.[G.id]?.[2];
  const rows = codes.map((c, i) => {
    const v = vals[i];
    const others = pts.filter((p) => p.x !== c).map((p) => p.y);
    const w = v.length >= 2 && others.length >= 2 ? cxWelch(others, v) : null;
    return { c, n: v.length, mean: cxMean(v), median: d3.median(v.map((x) => ({ x })), (o) => o.x), w, se: v.length > 1 ? Math.sqrt(cxVar(v) / v.length) : null };
  });
  let adj = null;
  if (cxe.income) {
    const wz = pts.filter((p) => p.z > 0 && codes.includes(p.x));
    const base = codes.slice().sort((a, b) => counts[b] - counts[a])[0], others = codes.filter((c) => c !== base);
    const full = cxMReg(wz.map((p) => [1, ...others.map((c) => (p.x === c ? 1 : 0)), Math.log10(p.z)]), wz.map((p) => p.y));
    const red = cxMReg(wz.map((p) => [1, Math.log10(p.z)]), wz.map((p) => p.y));
    if (full && red && wz.length > others.length + 3) {
      const F = ((full.r2 - red.r2) / others.length) / ((1 - full.r2) / (wz.length - others.length - 2));
      adj = { p: cxFP(F, others.length, wz.length - others.length - 2), n: wz.length };
    }
  }
  const sig = Math.min(an.p, kw.p);
  const hi = rows.slice().sort((a, b) => b.mean - a.mean)[0], lo = rows.slice().sort((a, b) => a.mean - b.mean)[0];
  stats.innerHTML = `<table class="cxe-st"><thead><tr><th>${esc(G.label)}</th><th class="num">Countries</th><th class="num">Average</th><th class="num">Median</th><th class="num">vs all others</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(lab(r.c))}${r.n < 4 ? ' <span class="muted small">(few)</span>' : ""}</td><td class="num">${r.n}</td><td class="num">${cxUnit(N, r.mean)}</td><td class="num">${cxUnit(N, r.median)}</td>
        <td class="num">${r.w ? `${r.w.diff >= 0 ? "+" : ""}${cxUnit(N, r.w.diff)} <span class="muted">${cxPf(r.w.p)}</span>` : na}</td></tr>`).join("")}</tbody></table>
    <p>${sig < 0.05 ? "<strong>The groups clearly differ</strong>" : sig < 0.1 ? "<strong>Weak evidence</strong> that the groups differ" : "<strong>No clear difference</strong> between the groups"} in ${esc(cxLow(N.label))} (ANOVA ${cxPf(an.p)}; rank test ${cxPf(kw.p)}; the groups account for ${(100 * an.eta2).toFixed(0)}% of the differences).
      Highest: ${esc(lab(hi.c))} (${cxUnit(N, hi.mean)}); lowest: ${esc(lab(lo.c))} (${cxUnit(N, lo.mean)}).${adj ? ` Comparing countries of similar income, the groups ${adj.p < 0.1 ? "still differ" : "no longer differ clearly"} (${cxPf(adj.p)}).` : ""}</p>
    <p class="caption">“vs all others” compares one group with every other country (Welch t-test). Groups with one country are left out. The family describes who governs now, so it is a snapshot: most figures reflect years of earlier governments too.</p>`;
  if (!box.clientWidth) return;
  const W = box.clientWidth, H = Math.min(440, Math.max(320, W * 0.5)), m = { t: 14, r: 12, b: 62, l: 54 };
  const x = d3.scaleBand().domain(codes).range([m.l, W - m.r]).padding(0.25);
  const y = (N.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts.filter((p) => codes.includes(p.x)), (p) => p.y)).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${N.label} by ${G.label}`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => d3.format("~g")(+v.toPrecision(3)));
  svg.append("line").attr("class", "ref").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(gm)).attr("y2", y(gm));
  rows.forEach((r, i) => {
    const cx0 = x(r.c) + x.bandwidth() / 2;
    const words = lab(r.c).split(" "), half = Math.ceil(words.length / 2);
    [words.slice(0, half).join(" "), words.slice(half).join(" ")].filter(Boolean).forEach((t, k) => svg.append("text").attr("class", "cxe-glab").attr("x", cx0).attr("y", H - m.b + 16 + 13 * k).attr("text-anchor", "middle").text(t));
    if (r.se) {
      const [d0, d1] = y.domain(), lo2 = Math.max(Math.min(d0, d1), r.mean - 1.645 * r.se), hi2 = Math.min(Math.max(d0, d1), r.mean + 1.645 * r.se);
      svg.append("rect").attr("class", "cxe-ci").attr("x", cx0 - x.bandwidth() * 0.32).attr("width", x.bandwidth() * 0.64).attr("y", y(hi2)).attr("height", Math.max(0, y(lo2) - y(hi2)));
    }
    svg.append("line").attr("class", "cxe-mean").attr("x1", cx0 - x.bandwidth() * 0.36).attr("x2", cx0 + x.bandwidth() * 0.36).attr("y1", y(r.mean)).attr("y2", y(r.mean));
    for (const p of groups[i]) {
      const j = ((p.iso.charCodeAt(0) * 31 + p.iso.charCodeAt(1) * 7 + p.iso.charCodeAt(2)) % 100) / 100 - 0.5;
      const c = svg.append("circle").attr("cx", cx0 + j * x.bandwidth() * 0.6).attr("cy", y(p.y)).attr("r", p.top ? 5 : 3.5).attr("class", p.top ? "cxe-dot top" : "cxe-dot").attr("data-iso", p.iso);
      c.append("title").text(`${p.name}${party(p.iso) ? ` (${party(p.iso)})` : ""}\n${G.label}: ${lab(r.c)}\n${N.label}: ${cxUnit(N, p.y)}\nClick for Country 360`);
      if (p.top) svg.append("text").attr("class", "cxe-lab").attr("x", cx0 + j * x.bandwidth() * 0.6 + 6).attr("y", y(p.y) + 3).text(p.iso);
    }
  });
  box.replaceChildren(svg.node());
}

// Two group variables where at least one has several groups: counts table and chi-square test
function cxeCatTable(X, Y, pts, box, stats) {
  const cx_ = [...new Set(pts.map((p) => p.x))].sort((a, b) => a - b), cy = [...new Set(pts.map((p) => p.y))].sort((a, b) => a - b);
  const T = cx_.map((a) => cy.map((b) => pts.filter((p) => p.x === a && p.y === b).length));
  const t = cxChi2Table(T);
  box.innerHTML = `<div class="table-scroll"><table class="cxe-st"><thead><tr><th></th>${cy.map((b) => `<th class="num">${esc(Y.cats[String(b)])}</th>`).join("")}</tr></thead><tbody>
    ${cx_.map((a, i) => `<tr><td>${esc(X.cats[String(a)])}</td>${T[i].map((v) => `<td class="num">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  stats.innerHTML = `<p>${t.p < 0.05 ? "<strong>Clear association</strong>" : t.p < 0.1 ? "Weak evidence of an association" : "No clear association"} between ${esc(cxLow(X.label))} and ${esc(cxLow(Y.label))} (chi-square ${cxPf(t.p)}, strength ${t.v.toFixed(2)} on a 0–1 scale). With few countries per cell this test is rough.</p>`;
}

// =====================================================================================================
// One country over time: two series of the same country, their changes, who leads whom, how the link
// changed, and "+ Add a variable" with time-series (Newey-West) standard errors. Data: data/ts/<ISO>.json
// =====================================================================================================
const cxt = { iso: "MEX", x: "neer", y: "infl", tr: "yoy", freq: "Q", z: [], lag: 0, cache: {}, idx: null };
const CXT_PRESETS = [["neer", "infl", "Currency → inflation"], ["policy", "infl", "Central bank rate → inflation"], ["policy", "house", "Rates → house prices"],
  ["infl", "y10", "Inflation vs 10-year yield"], ["brent", "infl", "Oil → inflation"], ["unemp", "infl", "Unemployment vs inflation (Phillips curve)"],
  ["gdp", "stocks", "Growth vs stock market"], ["us_policy", "neer", "Fed rate → currency"], ["policy", "neer", "Central bank rate → currency"]];
const cxtQ = (m) => `${m.slice(0, 4)}-Q${Math.floor((+m.slice(5, 7) - 1) / 3) + 1}`;
const cxtPrev = (p, n) => {
  if (p.includes("Q")) { const t = +p.slice(0, 4) * 4 + (+p.slice(6) - 1) - n; return `${Math.floor(t / 4)}-Q${(((t % 4) + 4) % 4) + 1}`; }
  const t = +p.slice(0, 4) * 12 + (+p.slice(5, 7) - 1) - n; return `${Math.floor(t / 12)}-${String((((t % 12) + 12) % 12) + 1).padStart(2, "0")}`;
};
const cxtX = (p) => (p.includes("Q") ? +p.slice(0, 4) + (+p.slice(6) - 1) / 4 + 0.125 : +p.slice(0, 4) + (+p.slice(5, 7) - 1) / 12 + 1 / 24);
function cxtToFreq(pts, freq) { // monthly → quarterly averages (at least 2 months), or as is
  if (freq === "M" || pts[0][0].includes("Q")) return new Map(pts);
  const acc = new Map();
  for (const [k, v] of pts) { const q = cxtQ(k), a = acc.get(q) || [0, 0]; a[0] += v; a[1]++; acc.set(q, a); }
  return new Map([...acc].filter(([, a]) => a[1] >= 2).map(([q, a]) => [q, a[0] / a[1]]));
}
function cxtTransform(map, kind, tr, freq) {
  const L = tr === "yoy" ? (freq === "Q" ? 4 : 12) : tr === "pop" ? 1 : 0, out = new Map();
  for (const [p, v] of map) {
    if (!L || kind === "growth") { out.set(p, kind === "fxusd" ? 1 / v : v); continue; } // growth rates are already changes
    const o = map.get(cxtPrev(p, L));
    if (o == null || !o) continue;
    out.set(p, kind === "rate" ? v - o : kind === "fxusd" ? 100 * (o / v - 1) : 100 * (v / o - 1));
  }
  return out;
}
const cxtUnit = (m, tr) => (m.kind === "growth" ? "% over a year (already a change)" : tr === "level" ? (m.kind === "fxusd" ? "US$ per unit" : m.unit) : m.kind === "rate" ? `points, change over ${tr === "yoy" ? "a year" : "the period"}` : `%, change over ${tr === "yoy" ? "a year" : "the period"}${m.kind === "fxusd" ? " (+ = stronger currency)" : ""}`);
function cxtAR1(keys, map) {
  const a = [], b = [];
  for (let i = 1; i < keys.length; i++) { a.push(map.get(keys[i - 1])); b.push(map.get(keys[i])); }
  const r = a.length > 3 ? cxPearson(a, b) : 0;
  return isFinite(r) ? r : 0;
}
function cxtNeff(n, ra, rb) { const f = Math.max(-0.95, Math.min(0.95, ra * rb)); return Math.max(4, (n * (1 - f)) / (1 + f)); }
const cxtP = (r, neff) => cxTP(r * Math.sqrt((neff - 2) / Math.max(1e-12, 1 - r * r)), neff - 2);
function cxMRegHAC(X, y, L) { // OLS with Newey-West (Bartlett) standard errors
  const n = y.length, k = X[0].length;
  if (n <= k + 2) return null;
  const ls = cxLS(X, y);
  if (!ls) return null;
  const inv = [];
  for (let j = 0; j < k; j++) { const col = cxSolve(ls.XtX, Array.from({ length: k }, (_, i) => (i === j ? 1 : 0))); if (!col) return null; inv.push(col); }
  const e = X.map((r, i) => y[i] - r.reduce((s, v, j) => s + v * ls.b[j], 0));
  const g = X.map((r, i) => r.map((v) => v * e[i]));
  const S = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let l = 0; l <= L; l++) {
    const w = l === 0 ? 1 : 1 - l / (L + 1);
    for (let t = l; t < n; t++) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
      const v = g[t][a] * g[t - l][b];
      S[a][b] += l === 0 ? v : w * (v + g[t - l][a] * g[t][b]);
    }
  }
  const V = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { let s = 0; for (let c = 0; c < k; c++) for (let d = 0; d < k; d++) s += inv[a][c] * S[c][d] * inv[d][b]; V[a][b] = (s * n) / (n - k); }
  const my = cxMean(y), tss = y.reduce((s, v) => s + (v - my) ** 2, 0), rss = e.reduce((s, v) => s + v * v, 0);
  const se = V.map((r, i) => Math.sqrt(Math.max(0, r[i])));
  return { b: ls.b, se, p: ls.b.map((b, i) => (se[i] > 0 ? cxTP(b / se[i], n - k) : NaN)), r2: tss ? 1 - rss / tss : 0, n, k };
}

async function cxtIndex() {
  if (!cxt.idx) cxt.idx = await fetch("data/ts/index.json", { cache: "no-cache" }).then((r) => r.json()).catch(() => ({}));
  return cxt.idx;
}
async function cxtData(iso) {
  if (!cxt.cache[iso]) cxt.cache[iso] = await fetch(`data/ts/${iso}.json`, { cache: "no-cache" }).then((r) => r.json()).catch(() => null);
  return cxt.cache[iso];
}
function cxtMeta(id) { return (cxt.idx?.[cxt.iso]?.series || []).find((m) => m.id === id); }

async function cxtInit() {
  const idx = await cxtIndex(), sel = document.getElementById("cxt-iso");
  if (!sel) return;
  sel.innerHTML = Object.entries(idx).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([iso, v]) => `<option value="${esc(iso)}">${esc(v.name)} (${v.series.length} series)</option>`).join("");
}

function cxtFillSelects() {
  const ser = cxt.idx?.[cxt.iso]?.series || [];
  const opt = (sel) => ser.map((m) => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.label)} · ${m.freq === "M" ? "monthly" : "quarterly"} from ${esc(m.first.slice(0, 4))}</option>`).join("");
  document.getElementById("cxt-iso").value = cxt.iso;
  document.getElementById("cxt-x").innerHTML = opt(cxt.x);
  document.getElementById("cxt-y").innerHTML = opt(cxt.y);
  document.getElementById("cxt-zadd").innerHTML = '<option value="">+ Add a variable…</option>' + ser.filter((m) => m.id !== cxt.x && m.id !== cxt.y && !cxt.z.includes(m.id)).map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join("");
  document.getElementById("cxt-zchips").innerHTML = cxt.z.map((z) => `<span class="cx-chip cxe-zchip">${esc(cxtMeta(z)?.label || z)} <button type="button" data-tzrm="${esc(z)}" aria-label="Remove">×</button></span>`).join("");
  document.getElementById("cxt-presets").innerHTML = CXT_PRESETS.filter(([a, b]) => cxtMeta(a) && cxtMeta(b)).map(([a, b, l]) => `<button type="button" class="cx-chip" data-tpx="${a}" data-tpy="${b}">${esc(l)}</button>`).join("");
  document.querySelectorAll("#cxt-tr button").forEach((b) => b.classList.toggle("on", b.dataset.tr === cxt.tr));
  document.querySelectorAll("#cxt-freq button").forEach((b) => b.classList.toggle("on", b.dataset.freq === cxt.freq));
  document.getElementById("cxt-lag").value = String(cxt.lag);
}

async function cxtRender(push) {
  await cxtIndex();
  if (!cxt.idx[cxt.iso]) cxt.iso = cxt.idx.MEX ? "MEX" : Object.keys(cxt.idx)[0];
  const ids = (cxt.idx[cxt.iso]?.series || []).map((m) => m.id);
  if (!ids.includes(cxt.x)) cxt.x = ids.includes("neer") ? "neer" : ids[0];
  if (!ids.includes(cxt.y) || cxt.y === cxt.x) cxt.y = ids.find((i) => i === "infl" && i !== cxt.x) || ids.find((i) => i !== cxt.x);
  cxt.z = cxt.z.filter((z) => ids.includes(z) && z !== cxt.x && z !== cxt.y);
  cxtFillSelects();
  if (push) setTabSub(["ts", cxt.iso, cxt.x, cxt.y, cxt.tr, cxt.freq, cxt.z.join(","), cxt.lag].join("~"));
  const D = await cxtData(cxt.iso), X = cxtMeta(cxt.x), Y = cxtMeta(cxt.y);
  const out = (id, h) => (document.getElementById(id).innerHTML = h);
  if (!D || !X || !Y) { out("cxt-stats", '<p class="muted">No data for this country.</p>'); return; }
  let freq = cxt.freq;
  const allM = [X, Y, ...cxt.z.map(cxtMeta)].every((m) => m.freq === "M");
  if (freq === "M" && !allM) freq = "Q";
  const ser = (id) => cxtTransform(cxtToFreq(D.series[id], freq), cxtMeta(id).kind, cxt.tr, freq);
  const xs = ser(cxt.x), ys = ser(cxt.y);
  const keys = [...xs.keys()].filter((k) => ys.has(k)).sort();
  const n = keys.length, per = freq === "Q" ? "quarter" : "month";
  if (n < 16) { out("cxt-stats", `<p class="muted">Only ${n} ${per}s with both series; pick another pair.</p>`); out("cxt-chart", ""); out("cxt-lagbox", ""); out("cxt-roll", ""); out("cxt-steps", ""); return; }
  const xv = keys.map((k) => xs.get(k)), yv = keys.map((k) => ys.get(k));
  const r = cxPearson(xv, yv), rho = cxPearson(cxRanks(xv), cxRanks(yv));
  const ra = cxtAR1(keys, xs), rb = cxtAR1(keys, ys), neff = cxtNeff(n, ra, rb), p = cxtP(r, neff);
  // lead / lag
  const K = freq === "Q" ? 8 : 12, lags = [];
  for (let k = -K; k <= K; k++) {
    const a = [], b = [];
    for (const key of keys) { const yk = ys.get(cxtPrev(key, -k)); if (yk != null) { a.push(xs.get(key)); b.push(yk); } }
    if (a.length >= 12) lags.push({ k, r: cxPearson(a, b), n: a.length });
  }
  const band = 1.96 / Math.sqrt(neff);
  const best = lags.reduce((m, l) => (Math.abs(l.r) > Math.abs(m.r) ? l : m), lags.find((l) => l.k === 0) || lags[0]);
  // rolling
  const W = freq === "Q" ? 20 : 60, roll = [];
  for (let i = W - 1; i < n; i++) { const rr = cxPearson(xv.slice(i - W + 1, i + 1), yv.slice(i - W + 1, i + 1)); if (isFinite(rr)) roll.push([cxtX(keys[i]), rr, keys[i]]); }
  const xl = esc(cxLow(X.label)), yl = esc(cxLow(Y.label)), unitWord = freq === "Q" ? "quarter" : "month";
  const word = (rr) => { const a = Math.abs(rr); return a < 0.2 ? "no clear" : a < 0.4 ? "a weak" : a < 0.6 ? "a moderate" : "a strong"; };
  let verdict = `<strong>${word(r)[0].toUpperCase() + word(r).slice(1)} ${Math.abs(r) < 0.2 ? "" : r > 0 ? "positive " : "negative "}link</strong> in ${esc(cxt.idx[cxt.iso].name)} over ${n} ${per}s (${keys[0]} to ${keys.at(-1)}): `;
  verdict += Math.abs(r) < 0.2 ? `when ${xl} changes, ${yl} does not move in step (r = ${r.toFixed(2)}).` : `when ${xl} ${cxt.tr === "level" ? "is higher" : "rises"}, ${yl} tends to ${cxt.tr === "level" ? "be" : ""} ${r > 0 ? (cxt.tr === "level" ? "higher" : "rise") : (cxt.tr === "level" ? "lower" : "fall")} at the same time (r = ${r.toFixed(2)}, ${cxPf(p)}).`;
  if (best && best.k !== 0 && Math.abs(best.r) > band && Math.abs(best.r) > Math.abs(lags.find((l) => l.k === 0)?.r ?? 0) + 0.05)
    verdict += best.k > 0 ? ` <strong>${esc(X.label)} moves first</strong>: the link is strongest when ${yl} is measured ${best.k} ${unitWord}${best.k > 1 ? "s" : ""} later (r = ${best.r.toFixed(2)}).`
      : ` <strong>${esc(Y.label)} moves first</strong>: the link is strongest when ${xl} is measured ${-best.k} ${unitWord}${best.k < -1 ? "s" : ""} later (r = ${best.r.toFixed(2)}).`;
  const rv = roll.map((x) => x[1]);
  if (rv.length > 8) {
    const lo = Math.min(...rv), hi = Math.max(...rv);
    if (hi - lo > 0.8) verdict += ` The link is <strong>unstable</strong>: over 5-year windows it ranged from ${lo.toFixed(2)} to ${hi.toFixed(2)}.`;
  }
  if (cxt.tr === "level") verdict += " ⚠ Levels that both trend over time can look linked without being related; changes are safer.";
  out("cxt-stats", `<div class="bd-stats compact">
      <div><span class="l">Correlation (Pearson r)</span><span class="v">${r.toFixed(2)} <span class="muted">${cxPf(p)}</span></span></div>
      <div><span class="l">Rank correlation (Spearman)</span><span class="v">${rho.toFixed(2)}</span></div>
      <div><span class="l">${per[0].toUpperCase() + per.slice(1)}s · effective sample</span><span class="v">${n} · ~${Math.round(neff)}</span></div>
      <div><span class="l">Strongest at lag</span><span class="v">${best ? (best.k === 0 ? "same time" : best.k > 0 ? `${esc(X.label.split(" (")[0])} leads by ${best.k}` : `${esc(Y.label.split(" (")[0])} leads by ${-best.k}`) : "—"}</span></div></div>
    <p>${verdict}</p>
    <p class="caption">${freq !== cxt.freq ? "One series is quarterly, so both are compared quarterly (monthly values averaged). " : ""}Changes over a year overlap from one ${per} to the next, so ${n} ${per}s hold only about ${Math.round(neff)} independent observations; p-values use that effective sample. A lead is a timing pattern, not proof of cause.</p>`);
  cxtLines(document.getElementById("cxt-chart"), keys, xv, yv, X, Y, D.recessions || []);
  cxtLagBars(document.getElementById("cxt-lagbox"), lags, band, X, Y, unitWord);
  if (typeof dbLines === "function") {
    if (roll.length > 4) dbLines(document.getElementById("cxt-roll"), [{ name: "5-year rolling correlation", color: "var(--k-pres)", pts: roll }], { yFmt: (v) => v.toFixed(1), monthly: true, refs: [[0, ""]] });
    else document.getElementById("cxt-roll").innerHTML = '<p class="muted">Not enough history for 5-year windows.</p>';
  }
  cxtSteps(D, freq, ser);
}

function cxtSteps(D, freq, ser) {
  const el = document.getElementById("cxt-steps"), X = cxtMeta(cxt.x), Y = cxtMeta(cxt.y);
  if (!cxt.z.length && !cxt.lag) { el.innerHTML = '<p class="muted">Add variables above to test whether the link holds once other things are taken into account, or measure the first variable with a lag.</p>'; return; }
  const xs = ser(cxt.x), ys = ser(cxt.y), zs = cxt.z.map((z) => ser(z));
  const keys = [...ys.keys()].filter((k) => xs.has(cxtPrev(k, cxt.lag)) && zs.every((m) => m.has(k))).sort();
  if (keys.length < 20) { el.innerHTML = `<p class="muted">Only ${keys.length} periods have every series; remove a variable.</p>`; return; }
  const y = keys.map((k) => ys.get(k)), cols = [keys.map((k) => xs.get(cxtPrev(k, cxt.lag))), ...zs.map((m) => keys.map((k) => m.get(k)))];
  const L = Math.max(cxt.tr === "yoy" ? (freq === "Q" ? 4 : 12) : 1, Math.floor(4 * (keys.length / 100) ** (2 / 9)));
  const names = [cxt.x, ...cxt.z], steps = [];
  for (let s = 0; s <= cxt.z.length; s++) {
    const m = cxMRegHAC(keys.map((_, i) => [1, ...cols.slice(0, s + 1).map((c) => c[i])]), y, L);
    if (!m) break;
    steps.push({ added: s ? cxt.z[s - 1] : null, m, b: m.b[1], se: m.se[1], p: m.p[1] });
  }
  const last = steps.at(-1), sdy = Math.sqrt(cxVar(y));
  const imp = names.slice(0, last.m.k - 1).map((id, j) => {
    const others = cols.filter((_, q) => q !== j && q < last.m.k - 1);
    const r2w = others.length ? cxMRegHAC(keys.map((_, i) => [1, ...others.map((c) => c[i])]), y, L)?.r2 ?? 0 : 0;
    return { id, beta: (last.m.b[j + 1] * Math.sqrt(cxVar(cols[j]))) / sdy, unique: Math.max(0, last.m.r2 - r2w), p: last.m.p[j + 1] };
  });
  const u = (v) => `${v > 0 ? "+" : ""}${Math.abs(v) < 0.1 && v !== 0 ? (+v).toPrecision(2) : v.toFixed(2)}`;
  el.innerHTML = `<h4>Step by step <span class="muted">(same ${keys.length} ${freq === "Q" ? "quarters" : "months"}; ${esc(X.label)}${cxt.lag ? ` measured ${cxt.lag} ${freq === "Q" ? "quarter" : "month"}${cxt.lag > 1 ? "s" : ""} earlier` : ""}; Newey-West standard errors)</span></h4>
    <div class="table-scroll"><table class="cxe-st"><thead><tr><th>Model</th><th class="num">Effect of 1 unit of ${esc(cxLow(X.label))} on ${esc(cxLow(Y.label))} <span class="muted">90% range</span></th><th></th><th class="num">Explains</th><th>What happened</th></tr></thead><tbody>
    ${steps.map((s, i) => { const v = i ? cxStepVerdict(steps[i - 1], s) : null;
      return `<tr><td>${i ? `+ ${esc(cxtMeta(s.added).label)}` : `${esc(X.label)} alone`}</td><td class="num">${u(s.b)} <span class="muted">(${u(s.b - 1.645 * s.se)} to ${u(s.b + 1.645 * s.se)})</span></td><td class="muted">${cxPf(s.p)}</td><td class="num">${(100 * s.m.r2).toFixed(0)}%</td>
        <td>${v ? `<span class="cxe-v ${v[0]}">${v[1]}${v[0] === "explained" || v[0] === "revealed" ? " " + esc(cxLow(cxtMeta(s.added).label)) : ""}</span>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
    <h4>Who explains what</h4><div class="cxe-imp">${imp.sort((a, b) => b.unique - a.unique).map((v) => `<div class="cxe-imp-row"><span>${esc(cxtMeta(v.id).label)}</span>
      <span class="cxe-imp-bar"><span style="width:${Math.min(100, (100 * v.unique) / Math.max(0.01, last.m.r2))}%"></span></span><span class="num">${(100 * v.unique).toFixed(0)} pts</span>
      <span class="muted">${v.beta >= 0 ? "↑" : "↓"} ${Math.abs(v.beta).toFixed(2)} SD · ${cxPf(v.p)}</span></div>`).join("")}</div>
    <p class="caption">Effects are per unit of each series as transformed above (points or %). Newey-West standard errors allow for the overlap and persistence of time series (lag ${L}).</p>`;
}

function cxtLines(box, keys, xv, yv, X, Y, rec) {
  if (!box || !box.clientWidth || typeof d3 === "undefined") return;
  const W = box.clientWidth, H = 280, m = { t: 12, r: 54, b: 24, l: 54 };
  const xs = keys.map(cxtX);
  const x = d3.scaleLinear().domain(d3.extent(xs)).range([m.l, W - m.r]);
  const yl = d3.scaleLinear().domain(d3.extent(xv)).nice().range([H - m.b, m.t]), yr = d3.scaleLinear().domain(d3.extent(yv)).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${X.label} and ${Y.label} over time`);
  for (const q of rec) { const a = cxtX(q) - 0.125; if (a >= x.domain()[0] && a <= x.domain()[1]) svg.append("rect").attr("class", "cxt-rec").attr("x", x(a)).attr("width", Math.max(2, x(a + 0.25) - x(a))).attr("y", m.t).attr("height", H - m.t - m.b); }
  svg.append("g").attr("class", "grid").selectAll("line").data(yl.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", yl).attr("y2", yl);
  svg.append("g").attr("class", "yax").selectAll("text").data(yl.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => yl(v) + 4).attr("text-anchor", "end").attr("fill", "var(--k-pres)").text((v) => d3.format("~g")(v));
  svg.append("g").attr("class", "yax").selectAll("text").data(yr.ticks(5)).join("text").attr("x", W - m.r + 6).attr("y", (v) => yr(v) + 4).attr("fill", "var(--k-leg)").text((v) => d3.format("~g")(v));
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(Math.max(3, Math.floor(W / 80))).filter(Number.isInteger)).join("text").attr("x", x).attr("y", H - 6).attr("text-anchor", "middle").text((v) => v);
  svg.append("path").attr("class", "series").attr("stroke", "var(--k-pres)").attr("d", d3.line().x((_, i) => x(xs[i])).y((v) => yl(v))(xv));
  svg.append("path").attr("class", "series").attr("stroke", "var(--k-leg)").attr("d", d3.line().x((_, i) => x(xs[i])).y((v) => yr(v))(yv));
  box.replaceChildren(svg.node());
  document.getElementById("cxt-legend").innerHTML = `<span><span class="sw" style="background:var(--k-pres)"></span>${esc(X.label)} (left axis; ${esc(cxtUnit(X, cxt.tr))})</span><span><span class="sw" style="background:var(--k-leg)"></span>${esc(Y.label)} (right axis; ${esc(cxtUnit(Y, cxt.tr))})</span>${rec.length ? '<span><span class="sw" style="background:var(--muted);opacity:.3"></span>recession</span>' : ""}`;
}

function cxtLagBars(box, lags, band, X, Y, unit) {
  if (!box || !box.clientWidth || typeof d3 === "undefined" || !lags.length) return;
  const W = box.clientWidth, H = 200, m = { t: 12, r: 10, b: 34, l: 40 };
  const x = d3.scaleBand().domain(lags.map((l) => l.k)).range([m.l, W - m.r]).padding(0.15), y = d3.scaleLinear().domain([-1, 1]).range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Correlation at different lags");
  svg.append("rect").attr("class", "cxt-band").attr("x", m.l).attr("width", W - m.l - m.r).attr("y", y(band)).attr("height", y(-band) - y(band));
  svg.append("g").attr("class", "yax").selectAll("text").data([-1, -0.5, 0, 0.5, 1]).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v);
  for (const l of lags) {
    svg.append("rect").attr("class", "cxt-bar" + (Math.abs(l.r) > band ? " sig" : "")).attr("x", x(l.k)).attr("width", x.bandwidth()).attr("y", y(Math.max(0, l.r))).attr("height", Math.abs(y(l.r) - y(0)))
      .append("title").text(`${l.k > 0 ? `${X.label} leads by ${l.k}` : l.k < 0 ? `${Y.label} leads by ${-l.k}` : "same time"}: r = ${l.r.toFixed(2)} (${l.n} pairs)`);
  }
  svg.append("g").attr("class", "xax").selectAll("text").data(lags.filter((l) => l.k % (lags.length > 17 ? 3 : 2) === 0)).join("text").attr("x", (l) => x(l.k) + x.bandwidth() / 2).attr("y", H - m.b + 14).attr("text-anchor", "middle").text((l) => l.k);
  svg.append("text").attr("class", "cxe-axl").attr("x", (m.l + W - m.r) / 2).attr("y", H - 4).attr("text-anchor", "middle").text(`← ${Y.label.split(" (")[0]} first · ${unit}s · ${X.label.split(" (")[0]} first →`);
  box.replaceChildren(svg.node());
}
