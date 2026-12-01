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
    ${cxSignalsFor(iso)}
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
const cxe = { x: "gdp_pc", y: "happiness", income: false };
const CX_PRESETS = [
  ["internet_users", "gdp_pc", "Internet use vs income"], ["tax_total", "happiness", "Tax burden vs happiness"], ["debt", "y10", "Debt vs bond yields"],
  ["corruption", "distrust", "Corruption vs distrust"], ["clean_share", "carbon_int", "Clean power vs carbon intensity"],
  ["rate_chg_12m", "house_yoy", "Rate rises vs house prices"], ["health_spend", "life_exp", "Health spending vs life expectancy"],
  ["inflation", "fx_y1", "Inflation vs currency moves"],
];

function cxPearson(a, b) {
  const n = a.length, ma = d3.mean(a), mb = d3.mean(b);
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

async function initConnections() {
  const pane = document.getElementById("pane-connections");
  if (!pane) return;
  await cxLoad();
  if (!cx.ind) { pane.insertAdjacentHTML("afterbegin", '<div class="panel empty">Connections data not available yet.</div>'); return; }
  const opts = CX_BUNDLES.map(([b, label]) => `<optgroup label="${esc(label)}">${cx.ind.indicators.filter((i) => i.bundle === b && i.n >= 12)
    .map((i) => `<option value="${esc(i.id)}">${esc(i.label)} (${i.n})</option>`).join("")}</optgroup>`).join("");
  document.getElementById("cxe-x").innerHTML = opts;
  document.getElementById("cxe-y").innerHTML = opts;
  document.getElementById("cxe-presets").innerHTML = CX_PRESETS.filter(([a, b]) => cx.byId[a] && cx.byId[b])
    .map(([a, b, l]) => `<button type="button" class="cx-chip" data-px="${a}" data-py="${b}">${esc(l)}</button>`).join("");
  pane.addEventListener("change", (ev) => {
    if (ev.target.id === "cxe-x") cxe.x = ev.target.value;
    if (ev.target.id === "cxe-y") cxe.y = ev.target.value;
    if (ev.target.id === "cxe-income") cxe.income = ev.target.checked;
    cxeRender(true);
  });
  pane.addEventListener("click", (ev) => {
    const p = ev.target.closest("[data-px]");
    if (p) { cxe.x = p.dataset.px; cxe.y = p.dataset.py; cxeRender(true); }
    if (ev.target.closest("#cxe-swap")) { [cxe.x, cxe.y] = [cxe.y, cxe.x]; cxeRender(true); }
  });
  const show = (sub) => {
    const [a, b] = decodeURIComponent(sub || "").split("~");
    if (cx.byId[a] && cx.byId[b]) { cxe.x = a; cxe.y = b; }
    cxeRender(false);
  };
  if (tabState.active === "connections") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "connections") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "connections") cxeRender(false); }, 150); });
}

function cxeRender(push) {
  const X = cx.byId[cxe.x], Y = cx.byId[cxe.y];
  if (!X || !Y) return;
  document.getElementById("cxe-x").value = cxe.x;
  document.getElementById("cxe-y").value = cxe.y;
  document.getElementById("cxe-income").checked = cxe.income;
  if (push) setTabSub(cxe.x + "~" + cxe.y);
  const V = cx.ind.values;
  const top = (iso) => (cxCountry(iso)?.economy?.gdp_rank || 999) <= 25;
  const pts = Object.entries(V).filter(([, v]) => v[cxe.x] && v[cxe.y] && (!X.log || v[cxe.x][0] > 0) && (!Y.log || v[cxe.y][0] > 0))
    .map(([iso, v]) => ({ iso, x: v[cxe.x][0], y: v[cxe.y][0], z: v.gdp_pc?.[0], top: top(iso), name: cxCountry(iso)?.name || iso }));
  const n = pts.length;
  const box = document.getElementById("cxe-chart"), stats = document.getElementById("cxe-stats");
  if (n < 8) { box.innerHTML = `<div class="empty">Only ${n} countries have both figures; pick another pair.</div>`; stats.innerHTML = ""; return; }
  // statistics on the scales shown (log where the indicator is skewed)
  const tx = (v) => (X.log ? Math.log10(v) : v), ty = (v) => (Y.log ? Math.log10(v) : v);
  const xs = pts.map((p) => tx(p.x)), ys = pts.map((p) => ty(p.y));
  const r = cxPearson(xs, ys), rho = cxPearson(cxRanks(xs), cxRanks(ys));
  const withZ = pts.filter((p) => p.z > 0 && cxe.x !== "gdp_pc" && cxe.y !== "gdp_pc");
  const rp = cxe.income && withZ.length >= 12 ? cxPartial(withZ.map((p) => tx(p.x)), withZ.map((p) => ty(p.y)), withZ.map((p) => Math.log10(p.z))) : null;
  const slope = r * d3.deviation(ys) / d3.deviation(xs), icpt = d3.mean(ys) - slope * d3.mean(xs);
  const tval = (rr, nn) => Math.abs(rr) * Math.sqrt((nn - 2) / Math.max(1e-9, 1 - rr * rr));
  const word = (rr) => { const a = Math.abs(rr); return a < 0.2 ? "no clear link" : (a < 0.4 ? "a weak " : a < 0.6 ? "a moderate " : "a strong ") + (rr > 0 ? "positive link" : "negative link"); };
  const chance = n < 15 || tval(r, n) < 2;
  let verdict = `<strong>${word(r)[0].toUpperCase() + word(r).slice(1)}</strong> across ${n} countries: when ${esc(X.label.toLowerCase())} is higher, ${esc(Y.label.toLowerCase())} tends to be ${r > 0 ? "higher" : "lower"}${Math.abs(r) < 0.2 ? " only by chance" : ""}.`;
  if (chance && Math.abs(r) >= 0.2) verdict += " With this few countries the pattern could still be chance.";
  if (rp != null) verdict += Math.abs(rp) < Math.abs(r) / 2 ? ` <strong>Mostly explained by income:</strong> comparing countries of similar wealth, the link drops to ${rp.toFixed(2)}.` : ` It survives comparing countries of similar wealth (${rp.toFixed(2)}).`;
  stats.innerHTML = `<div class="bd-stats compact">
      <div><span class="l">Countries</span><span class="v">${n}</span></div>
      <div><span class="l">Correlation (Pearson r)</span><span class="v">${r.toFixed(2)}</span></div>
      <div><span class="l">Rank correlation (Spearman)</span><span class="v">${rho.toFixed(2)}</span></div>
      ${rp != null ? `<div><span class="l">Holding income fixed</span><span class="v">${rp.toFixed(2)}</span></div>` : ""}
    </div><p>${verdict}</p>
    <p class="caption">Correlation is not causation: a third factor (income, geography, history) can drive both. Figures come from different years. −1 = perfect opposite, 0 = none, +1 = perfect together.${X.log || Y.log ? " Skewed figures (marked log) are compared on a log scale." : ""}</p>`;
  // scatter
  if (!box.clientWidth) return;
  const W = box.clientWidth, H = Math.min(440, Math.max(300, W * 0.55)), m = { t: 14, r: 16, b: 42, l: 54 };
  const x = (X.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts, (p) => p.x)).nice().range([m.l, W - m.r]);
  const y = (Y.log ? d3.scaleLog() : d3.scaleLinear()).domain(d3.extent(pts, (p) => p.y)).nice().range([H - m.b, m.t]);
  const f = (ind) => (v) => (Math.abs(v) >= 1000 ? d3.format("~s")(v) : d3.format("~g")(+v.toPrecision(3)));
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${Y.label} against ${X.label}`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text(f(Y));
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(Math.max(3, Math.floor(W / 110)))).join("text").attr("x", x).attr("y", H - m.b + 16).attr("text-anchor", "middle").text(f(X));
  svg.append("text").attr("class", "cxe-axl").attr("x", (m.l + W - m.r) / 2).attr("y", H - 6).attr("text-anchor", "middle").text(`${X.label} (${X.unit})${X.log ? " · log" : ""}`);
  svg.append("text").attr("class", "cxe-axl").attr("transform", `translate(13,${(m.t + H - m.b) / 2}) rotate(-90)`).attr("text-anchor", "middle").text(`${Y.label} (${Y.unit})${Y.log ? " · log" : ""}`);
  const [x0, x1] = x.domain(), inv = (v) => (Y.log ? 10 ** v : v), lx = (v) => (X.log ? Math.log10(v) : v);
  if (Math.abs(r) >= 0.2) svg.append("line").attr("class", "cxe-fit").attr("x1", x(x0)).attr("x2", x(x1)).attr("y1", y(inv(icpt + slope * lx(x0)))).attr("y2", y(inv(icpt + slope * lx(x1))));
  const g = svg.append("g");
  for (const p of pts.sort((a, b) => a.top - b.top)) {
    const c = g.append("circle").attr("cx", x(p.x)).attr("cy", y(p.y)).attr("r", p.top ? 5 : 3.5).attr("class", p.top ? "cxe-dot top" : "cxe-dot").attr("data-iso", p.iso);
    c.append("title").text(`${p.name}\n${X.label}: ${+p.x.toFixed(X.decimals)}${X.unit.startsWith("%") ? "%" : " " + X.unit}\n${Y.label}: ${+p.y.toFixed(Y.decimals)}${Y.unit.startsWith("%") ? "%" : " " + Y.unit}\nClick for Country 360`);
    if (p.top || n <= 30) g.append("text").attr("class", "cxe-lab").attr("x", x(p.x) + 6).attr("y", y(p.y) + 3).text(p.iso);
  }
  box.replaceChildren(svg.node());
  document.getElementById("cxe-src").innerHTML = `${cxLink(X.tab, "", esc(X.label))} <span class="muted">${esc(X.source)}</span> · ${cxLink(Y.tab, "", esc(Y.label))} <span class="muted">${esc(Y.source)}</span>`;
}
