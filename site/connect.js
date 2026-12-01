"use strict";
/* Connections layer: ties the tabs together.
   - Country 360: every tab's headline for one country, inside the country pop-up (openDetail in app.js)
   - Related bar: on any tab, links to the selected country (or currency, commodity) in the other tabs
   - Search (⌘K / Ctrl+K): countries, tabs, currencies, commodities, companies, coins, materials, indicators
   Data: data/indicators.json (scripts/connect.py). Loaded after tabs.js and app.js. */

const cx = { ind: null, byId: {}, loading: null, extra: null };
// Commodity → currencies of the big exporters (moves often go together). Shared idea with scripts/connect.py.
const CX_COMMODITY_FX = {
  "Crude oil, Brent": ["NOK", "CAD", "MXN", "SAR", "COP"], "Crude oil, WTI": ["CAD", "MXN", "NOK"], "Crude oil, Dubai": ["SAR", "NOK"],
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
  if (!me) return null;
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
