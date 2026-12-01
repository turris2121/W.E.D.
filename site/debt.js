"use strict";
/* Debt & capital flows tab: government debt, interest burden, r − g, bond yields and
   spreads, current account, FDI and reserves, with rule-based warning lights.
   Uses esc, na, fmtDate, compact, dl from app.js; tabState / setTabSub from tabs.js.
   Status badge styles (.st, .light) are shared with the Private banks tab.
   Data: data/debt.json (scripts/debt.py). */

const db = { list: [], by: {}, sel: "USA", sort: { k: "flags", asc: false }, year: null };
const DB_ST = { ok: ["●", "OK"], watch: ["▲", "Watch"], concern: ["■", "Concern"], na: ["–", "No data"] };
const dbBadge = (s) => `<span class="st st-${s}"><span aria-hidden="true">${DB_ST[s][0]}</span> ${DB_ST[s][1]}</span>`;
const dbN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const dbPct = (v, d = 1) => (v == null ? na : (+v).toFixed(d) + "%");
const dbPP = (v, d = 1) => (v == null ? na : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(+v).toFixed(d));

function dbTip(html, ev) {
  const t = document.getElementById("tip");
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const dbTipHide = () => { document.getElementById("tip").hidden = true; };

async function initDebt() {
  let data;
  try {
    data = await fetch("data/debt.json", { cache: "no-cache" }).then((r) => r.json());
  } catch {
    document.getElementById("pane-debt").insertAdjacentHTML("afterbegin", '<div class="panel empty">Debt data not available yet.</div>');
    return;
  }
  db.list = data.countries; db.year = data.year;
  for (const c of db.list) db.by[c.iso3] = c;
  renderDbTable();
  renderDbCases();
  wireDebt();
  applyDebtSub(tabState.active === "debt" ? tabState.sub : "");
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "debt") applyDebtSub(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "debt") { renderDbScatter(); renderDbCharts(); } }, 150); });
}

function applyDebtSub(sub) {
  if (sub && db.by[sub]) db.sel = sub;
  renderDbScatter();
  renderDbDetail();
}

function wireDebt() {
  const pane = document.getElementById("pane-debt");
  pane.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-db]");
    if (!el) return;
    db.sel = el.dataset.db;
    setTabSub(db.sel);
    renderDbTable(); renderDbScatter(); renderDbDetail();
    document.getElementById("db-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.querySelectorAll("#db-tbl th[data-k]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.k;
    db.sort = { k, asc: db.sort.k === k ? !db.sort.asc : k === "name" };
    renderDbTable();
  }));
  pane.addEventListener("mouseleave", dbTipHide);
}

const DL = (c, k) => c.lights.find((l) => l.key === k) || { value: null, status: "na" };
function dbVal(c, k) {
  if (k === "name") return c.name;
  if (k === "flags") return c.light_counts.concern * 10 + c.light_counts.watch;
  if (k === "deficit") return c.headline.balance?.[1];
  if (k === "y10") return c.y10?.[1];
  return DL(c, k).value;
}

function renderDbTable() {
  const { k, asc } = db.sort;
  const rows = db.list.slice().sort((a, b) => {
    const va = dbVal(a, k), vb = dbVal(b, k);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
    return asc ? r : -r;
  });
  document.querySelectorAll("#db-tbl th[data-k]").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.k === k);
    th.classList.toggle("asc", th.dataset.k === k && asc);
  });
  const cell = (c, key, d = 1, signed = false) => {
    const l = DL(c, key);
    return `<td class="num" title="${esc(l.label || "")}: ${DB_ST[l.status][1]}">${l.value == null ? na : signed ? dbPP(l.value, d) : dbN(l.value, d)}
      <span class="st-dot st-${l.status}">${DB_ST[l.status][0]}</span></td>`;
  };
  document.querySelector("#db-tbl tbody").innerHTML = rows.map((c) => `
    <tr data-db="${esc(c.iso3)}" class="${c.iso3 === db.sel ? "on" : ""}">
      <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      <td class="flags">${c.light_counts.concern ? `<span class="st st-concern">■ ${c.light_counts.concern}</span> ` : ""}${c.light_counts.watch ? `<span class="st st-watch">▲ ${c.light_counts.watch}</span>` : ""}${!c.light_counts.concern && !c.light_counts.watch ? '<span class="st st-ok">● none</span>' : ""}</td>
      ${cell(c, "debt", 0)}
      <td class="num">${c.headline.balance ? dbPP(c.headline.balance[1]) : na}</td>
      ${cell(c, "interest")}${cell(c, "rg", 1, true)}${cell(c, "gap", 1, true)}
      <td class="num">${c.y10 ? c.y10[1].toFixed(2) : na}</td>
      ${cell(c, "spread", 2, true)}${cell(c, "ca", 1, true)}${cell(c, "reserves", 2)}
    </tr>`).join("");
}

/* ---------- scatter: does the market punish debt? ---------- */
function renderDbScatter() {
  const box = document.getElementById("db-scatter");
  if (!box || !box.clientWidth) return;
  const pts = db.list.filter((c) => c.y10 && c.headline.debt).map((c) => ({ c, x: c.headline.debt[1], y: c.y10[1] }));
  const W = box.clientWidth, H = Math.max(240, Math.min(340, W * 0.5)), m = { t: 12, r: 16, b: 34, l: 40 };
  const x = d3.scaleLinear().domain([0, d3.max(pts, (p) => p.x) * 1.05]).nice().range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, d3.max(pts, (p) => p.y) * 1.1]).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Government debt (% of GDP) against 10-year bond yield, by country");
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v + "%");
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(6)).join("text").attr("x", x).attr("y", H - 16).attr("text-anchor", "middle").text((v) => v + "%");
  svg.append("text").attr("class", "band-l").attr("x", W - m.r).attr("y", H - 2).attr("text-anchor", "end").text("Government debt, % of GDP →");
  svg.append("text").attr("class", "band-l").attr("x", m.l).attr("y", m.t + 2).attr("dx", 4).text("10-year yield");
  const g = svg.append("g");
  for (const p of pts) {
    const on = p.c.iso3 === db.sel;
    const col = p.c.advanced ? "var(--k-pres)" : "var(--k-leg)";
    g.append("circle").attr("cx", x(p.x)).attr("cy", y(p.y)).attr("r", on ? 7 : 5.5).attr("fill", col)
      .attr("class", "hdot" + (on ? " sel" : "")).attr("data-db", p.c.iso3).style("cursor", "pointer")
      .on("mousemove", (ev) => dbTip(`<strong>${esc(p.c.flag || "")} ${esc(p.c.name)}</strong><br>Debt ${p.x.toFixed(0)}% of GDP<br>10-year yield ${p.y.toFixed(2)}% (${esc(fmtDate(p.c.y10[0]))})${p.c.spread != null ? `<br>${dbPP(p.c.spread, 2)} pp vs ${esc(p.c.bench)}` : ""}`, ev))
      .on("mouseleave", dbTipHide);
    g.append("text").attr("class", "dlabel small-l").attr("x", x(p.x) + 8).attr("y", y(p.y) + 4).text(p.c.iso3);
  }
  box.replaceChildren(svg.node());
}

/* ---------- detail ---------- */
function renderDbDetail() {
  const c = db.by[db.sel], el = document.getElementById("db-detail");
  if (!c || !el) return;
  const s = c.sustain, h = c.headline, e = c.external;
  const lights = c.lights.map((l) => `
    <div class="light st-b-${l.status}">
      <div class="lt-top"><span class="lt-l">${esc(l.label)}</span>${dbBadge(l.status)}</div>
      <div class="lt-v">${l.value == null ? na : (["rg", "gap", "path", "spread", "ca"].includes(l.key) ? dbPP(l.value, l.key === "spread" ? 2 : 1) : dbN(l.value, l.key === "reserves" ? 2 : 1))}
        <span class="muted">${esc(l.unit)}${l.period ? " · " + esc(l.period) : ""}</span></div>
      <p>${esc(l.why)}</p></div>`).join("");
  const formula = s.r_eff != null && s.debt_prev != null ? `
    <div class="card wide formula"><h3>The debt arithmetic for ${esc(c.name)}, ${esc(s.year)}</h3>
      <p class="eq">change in debt/GDP ≈ <span>(r − g) ÷ (1 + g) × debt</span> − <span>primary balance</span></p>
      <p>Effective interest rate on the debt <strong>r = ${dbPct(s.r_eff, 2)}</strong>, nominal growth <strong>g = ${dbPct(s.g, 1)}</strong>
        (real ${dbPct(s.real_growth)} + inflation ${dbPct(s.inflation)}), debt at the start of the year <strong>${dbPct(s.debt_prev, 0)} of GDP</strong>.</p>
      <p>To keep debt/GDP flat, ${esc(c.name)} needs a primary balance (before interest) of <strong>${dbPP(s.pb_star)}% of GDP</strong>.
        The IMF expects <strong>${dbPP(s.primary)}%</strong>, so the ratio ${s.primary_gap > 0.3 ? `<strong>rises</strong> by about ${dbN(s.primary_gap)} points a year` : s.primary_gap < -0.3 ? `<strong>falls</strong> by about ${dbN(-s.primary_gap)} points a year` : "stays roughly flat"}.</p>
      ${s.high_inflation ? '<p class="muted small">With inflation this high the result mostly reflects inflation eroding local-currency debt; it says little about the dollar debt.</p>' : ""}
      <p class="muted small">All four numbers from the IMF Fiscal Monitor / WEO (same edition). Interest is net interest = primary balance − overall balance.</p></div>` : "";
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span>
      <div><h2>${esc(c.name)}</h2><div class="muted">${c.light_counts.concern} concern · ${c.light_counts.watch} watch · ${c.light_counts.ok} OK${c.light_counts.na ? ` · ${c.light_counts.na} not applicable / no data` : ""} · ${c.advanced ? "advanced economy thresholds" : "emerging-market thresholds"}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Government debt</span><span class="v">${h.debt ? dbPct(h.debt[1], 0) : na} <span class="muted">of GDP, ${h.debt ? esc(h.debt[0]) : ""}</span></span></div>
      <div><span class="l">Budget balance</span><span class="v">${h.balance ? dbPP(h.balance[1]) + "%" : na} <span class="muted">of GDP</span></span></div>
      <div><span class="l">10-year yield</span><span class="v">${c.y10 ? c.y10[1].toFixed(2) + "%" : na} <span class="muted">${c.y10 ? esc(fmtDate(c.y10[0])) : "no OECD series"}</span></span></div>
      <div><span class="l">Yield curve (10y − 3m)</span><span class="v">${c.term_spread != null ? dbPP(c.term_spread, 2) + " pp" : na} <span class="muted">${c.term_spread != null && c.term_spread < 0 ? "inverted: often precedes recessions" : ""}</span></span></div>
      <div><span class="l">Reserves</span><span class="v">${e.reserves_usd ? "$" + compact.format(e.reserves_usd[1]) : na} <span class="muted">${e.reserves_import_months ? dbN(e.reserves_import_months[1]) + " months of imports" : ""}</span></span></div>
      <div><span class="l">External debt</span><span class="v">${e.external_debt_gni ? dbPct(e.external_debt_gni[1], 0) + " of GNI" : na} <span class="muted">${e.short_debt_reserves ? "short-term = " + dbPct(e.short_debt_reserves[1], 0) + " of reserves" : ""}</span></span></div>
    </div>
    <p class="muted small" style="margin:-4px 0 12px">Headline debt and balance: ${esc(h.source)}.</p>
    <h3>Warning lights</h3>
    <div class="lights">${lights}</div>
    <div class="cards">
      ${formula}
      <div class="card"><h3>Debt, % of GDP <span class="muted">(dashed = IMF projection)</span></h3><div class="chart" id="db-c-debt"></div></div>
      <div class="card"><h3>Bond yields</h3>
        <div class="bd-stats compact"><div><span class="l">10-year</span><span class="v">${c.y10 ? c.y10[1].toFixed(2) + "%" : na}</span></div>
          <div><span class="l">3-month</span><span class="v">${c.y3m ? c.y3m[1].toFixed(2) + "%" : na}</span></div>
          <div><span class="l">Slope (10y − 3m)</span><span class="v">${c.term_spread != null ? dbPP(c.term_spread, 2) + " pts" : na}</span></div></div>
        <p class="muted small">Yield curves, real yields, spreads and the full history are in the Bond yields tab.</p>
        <a class="cx-chip strong" href="#bonds/${esc(c.iso3)}" data-go="bonds" data-sub="${esc(c.iso3)}">Open in Bond yields →</a></div>
      <div class="card wide"><h3>Money in and out, % of GDP</h3>
        <div class="legend"><span><span class="sw" style="background:var(--k-pres)"></span>Current account balance</span><span><span class="sw" style="background:var(--k-ref)"></span>Foreign direct investment coming in</span></div>
        <div class="chart" id="db-c-ext"></div>
        <p class="muted small">A current-account deficit has to be financed by foreign money: stable FDI (factories, companies) is safer than portfolio flows (bonds, shares) that can leave in days.</p></div>
    </div>`;
  renderDbCharts();
}

function renderDbCharts() {
  const c = db.by[db.sel];
  if (!c) return;
  dbLines(document.getElementById("db-c-debt"), [{ name: "Debt", color: "var(--k-pres)", pts: c.debt_series }],
    { proj: c.projection_from, refs: c.advanced ? [[90, "90%"]] : [[60, "60%"]], yFmt: (v) => v.toFixed(0) + "%", zero: true });
  const ym = (s) => (s || []).map(([p, v]) => [+p.slice(0, 4) + (+p.slice(5, 7) - 1) / 12, v, p]);
  dbLines(document.getElementById("db-c-ext"), [
    { name: "Current account", color: "var(--k-pres)", pts: c.current_account_series.filter(([y]) => y >= 2015) },
    { name: "FDI inflows", color: "var(--k-ref)", pts: c.external.fdi_in },
  ], { proj: c.projection_from, refs: [[0, ""]], yFmt: (v) => v.toFixed(0) + "%" });
}

// Small multi-line chart; points [[x, y, label?]]. proj = first projected year (drawn dashed).
function dbLines(box, series, { proj = null, refs = [], yFmt = (v) => v, monthly = false, zero = false } = {}) {
  if (!box) return;
  series = series.filter((s) => s.pts && s.pts.length);
  if (!series.length) { box.innerHTML = '<div class="empty">No data.</div>'; return; }
  if (!box.clientWidth) return;
  const W = box.clientWidth, H = 190, m = { t: 10, r: 46, b: 22, l: 38 };
  const all = series.flatMap((s) => s.pts);
  const x = d3.scaleLinear().domain(d3.extent(all, (p) => p[0])).range([m.l, W - m.r]);
  const lo = Math.min(zero ? 0 : Infinity, ...all.map((p) => p[1]), ...refs.map((r) => r[0]));
  const hi = Math.max(...all.map((p) => p[1]), ...refs.map((r) => r[0]));
  const y = d3.scaleLinear().domain([lo, hi]).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", series.map((s) => s.name).join(" and "));
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(4)).join("text").attr("x", m.l - 5).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text(yFmt);
  const xt = x.ticks(Math.max(2, Math.floor((W - m.l - m.r) / 70))).filter((v) => monthly || Number.isInteger(v));
  svg.append("g").attr("class", "xax").selectAll("text").data(xt).join("text").attr("x", x).attr("y", H - 5).attr("text-anchor", "middle").text((v) => Math.floor(v));
  for (const [v, lab] of refs) {
    svg.append("line").attr("class", "ref").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(v)).attr("y2", y(v));
    if (lab) svg.append("text").attr("class", "band-l").attr("x", m.l + 4).attr("y", y(v) - 4).text(lab);
  }
  if (proj != null) {
    const px = x(proj - 0.5);
    if (px > m.l && px < W - m.r) svg.append("rect").attr("class", "band").attr("x", px).attr("y", m.t).attr("width", W - m.r - px).attr("height", H - m.t - m.b).attr("opacity", 0.6);
  }
  const line = d3.line().x((p) => x(p[0])).y((p) => y(p[1]));
  for (const s of series) {
    const hist = proj != null ? s.pts.filter((p) => p[0] < proj) : s.pts;
    const fut = proj != null ? s.pts.filter((p) => p[0] >= proj - 1) : [];
    svg.append("path").datum(hist).attr("class", "series").attr("stroke", s.color).attr("d", line);
    if (fut.length > 1) svg.append("path").datum(fut).attr("class", "series").attr("stroke", s.color).attr("stroke-dasharray", "5 4").attr("d", line);
    const lp = s.pts.at(-1);
    svg.append("text").attr("class", "dlabel").attr("x", x(lp[0]) + 5).attr("y", y(lp[1]) + 4).text(yFmt(lp[1]));
  }
  const cross = svg.append("line").attr("class", "cross").attr("y1", m.t).attr("y2", H - m.b).style("display", "none");
  svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b).attr("fill", "transparent")
    .on("mousemove", (ev) => {
      const xv = x.invert(d3.pointer(ev)[0]);
      const near = (s) => s.pts.reduce((b, p) => (Math.abs(p[0] - xv) < Math.abs(b[0] - xv) ? p : b), s.pts[0]);
      const p0 = near(series[0]);
      cross.style("display", null).attr("x1", x(p0[0])).attr("x2", x(p0[0]));
      const label = p0[2] ? fmtDate(p0[2]) : String(p0[0]) + (proj != null && p0[0] >= proj ? " (projection)" : "");
      dbTip(`<strong>${esc(label)}</strong><br>${series.map((s) => { const p = near(s); return `<span class="sw" style="background:${s.color}"></span>${esc(s.name)}: ${yFmt(p[1])}`; }).join("<br>")}`, ev);
    })
    .on("mouseleave", () => { cross.style("display", "none"); dbTipHide(); });
  box.replaceChildren(svg.node());
}

const DB_CASES = [
  { flag: "🇬🇷", title: "Greece, 2010–12", tag: "Hidden deficit",
    text: "In late 2009 Greece revealed its deficit was far larger than reported (later put at over 15% of GDP), with debt near 130% of GDP. Markets stopped lending; three bailouts followed and in 2012 private bondholders took the largest sovereign debt write-down in history.",
    lesson: "Trust in the numbers matters as much as the numbers. Inside a currency union a country cannot inflate or devalue its way out." },
  { flag: "🇮🇹", title: "Italy, 2011–12", tag: "Spread spike",
    text: "Italy's 10-year spread over German Bunds rose above 5 percentage points in November 2011 as investors feared a euro break-up. It fell back only after ECB president Mario Draghi promised in July 2012 to do 'whatever it takes' to preserve the euro.",
    lesson: "High debt with low growth leaves a country exposed to sudden changes in sentiment; a lender of last resort calms it." },
  { flag: "🇬🇧", title: "United Kingdom, 2022", tag: "Unfunded tax cuts",
    text: "The 23 September 2022 'mini-budget' announced about £45 billion of unfunded tax cuts. Gilt yields jumped so fast that pension funds using leveraged 'LDI' strategies faced margin calls; the Bank of England had to buy long gilts on 28 September. The prime minister resigned weeks later.",
    lesson: "Even a reserve-currency country with moderate debt can be punished if its plans look not credible." },
  { flag: "🇦🇷", title: "Argentina, 2001 and after", tag: "Dollar debt + fixed peso",
    text: "Argentina defaulted on about $93 billion of bonds in December 2001, then the largest sovereign default ever, and broke the one-to-one peg to the dollar. It defaulted again in 2014 and 2020; in 2018 it received the IMF's largest-ever loan ($57 billion) and in 2025 a new $20 billion programme.",
    lesson: "Debt in a currency you cannot print, and low reserves, turn a recession into a default." },
  { flag: "🇹🇷", title: "Türkiye, 2018–23", tag: "Currency + external debt",
    text: "Large foreign-currency borrowing by companies and a current-account deficit left the lira exposed: it lost about 30% in 2018. Rate cuts despite high inflation in 2021 pushed inflation above 80% in 2022 before a return to orthodox policy in 2023.",
    lesson: "Watch the current account, short-term external debt and reserves, not just government debt (Türkiye's is low)." },
  { flag: "🇺🇸", title: "United States, 2025", tag: "Lost the last AAA",
    text: "In May 2025 Moody's cut the US to Aa1, so none of the three big rating agencies rates it AAA any more, citing persistent deficits and rising interest costs. The dollar's reserve role keeps US borrowing costs relatively low, but interest now takes a growing share of revenue.",
    lesson: "For the issuer of the reserve currency, the risk is slow: interest crowding out other spending rather than a sudden stop." },
];

function renderDbCases() {
  document.getElementById("db-cases").innerHTML = DB_CASES.map((k) => `
    <article class="insight case"><div class="in-ic" aria-hidden="true">${k.flag}</div>
      <div><h4>${esc(k.title)} <span class="badge">${esc(k.tag)}</span></h4><p>${esc(k.text)}</p>
      <p class="lesson"><strong>Lesson:</strong> ${esc(k.lesson)}</p></div></article>`).join("");
}
