"use strict";
/* Private banks tab: market structure, deposit insurance, licensing, resolution and
   rule-based bank-run warning lights. Uses esc, na, fmtDate, compact from app.js and
   tabState / setTabSub from tabs.js. Data: data/banking.json (scripts/banking.py). */

const bk = { list: [], by: {}, sel: "USA", sort: { k: "flags", asc: false } };
const BK_STATUS = {
  ok: { icon: "●", label: "OK" },
  watch: { icon: "▲", label: "Watch" },
  concern: { icon: "■", label: "Concern" },
  na: { icon: "–", label: "No data" },
};
const bkBadge = (s) => `<span class="st st-${s}"><span aria-hidden="true">${BK_STATUS[s].icon}</span> ${BK_STATUS[s].label}</span>`;
const bkNum = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const bkUsd = (v) => (v == null ? na : "$" + compact.format(v));

function bkTip(html, ev) {
  const t = document.getElementById("tip");
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const bkTipHide = () => { document.getElementById("tip").hidden = true; };

async function initBanking() {
  try {
    bk.list = await fetch("data/banking.json", { cache: "no-cache" }).then((r) => r.json());
  } catch {
    document.getElementById("pane-banking").insertAdjacentHTML("afterbegin", '<div class="panel empty">Banking data not available yet.</div>');
    return;
  }
  for (const c of bk.list) bk.by[c.iso3] = c;
  renderBkTable();
  renderBkConcentration();
  renderBkCases();
  wireBanking();
  applyBankingSub(tabState.active === "banking" ? tabState.sub : "");
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "banking") applyBankingSub(ev.detail.sub); });
}

function applyBankingSub(sub) {
  if (sub && bk.by[sub]) bk.sel = sub;
  renderBkDetail();
}

function wireBanking() {
  const pane = document.getElementById("pane-banking");
  pane.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-bk]");
    if (!el) return;
    bk.sel = el.dataset.bk;
    setTabSub(bk.sel);
    renderBkDetail();
    renderBkTable();
    document.getElementById("bk-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.querySelectorAll("#bk-tbl th[data-k]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.k;
    bk.sort = { k, asc: bk.sort.k === k ? !bk.sort.asc : k === "name" };
    renderBkTable();
  }));
  pane.addEventListener("mouseleave", bkTipHide);
}

const L = (c, key) => c.lights.find((l) => l.key === key) || { value: null, status: "na" };
function bkSortVal(c, k) {
  switch (k) {
    case "name": return c.name;
    case "flags": return c.light_counts.concern * 10 + c.light_counts.watch;
    case "cover": return c.coverage_vs_income;
    default: return L(c, k).value;
  }
}

function renderBkTable() {
  const { k, asc } = bk.sort;
  const rows = bk.list.slice().sort((a, b) => {
    const va = bkSortVal(a, k), vb = bkSortVal(b, k);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
    return asc ? r : -r;
  });
  document.querySelectorAll("#bk-tbl th[data-k]").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.k === k);
    th.classList.toggle("asc", th.dataset.k === k && asc);
  });
  const cell = (c, key, d = 1) => {
    const l = L(c, key);
    return `<td class="num" title="${esc(l.label || "")}: ${esc(BK_STATUS[l.status].label)}">${l.value == null ? na : bkNum(l.value, d)}
      <span class="st-dot st-${l.status}" aria-label="${BK_STATUS[l.status].label}">${BK_STATUS[l.status].icon}</span></td>`;
  };
  document.querySelector("#bk-tbl tbody").innerHTML = rows.map((c) => `
    <tr data-bk="${esc(c.iso3)}" class="${c.iso3 === bk.sel ? "on" : ""}">
      <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      <td class="flags">${c.light_counts.concern ? `<span class="st st-concern">■ ${c.light_counts.concern}</span>` : ""}
        ${c.light_counts.watch ? `<span class="st st-watch">▲ ${c.light_counts.watch}</span>` : ""}
        ${!c.light_counts.concern && !c.light_counts.watch ? `<span class="st st-ok">● none</span>` : ""}</td>
      <td class="num">${bkUsd(c.deposit_limit_usd)} <span class="muted">${c.coverage_vs_income != null ? c.coverage_vs_income + "×" : ""}</span>
        <span class="st-dot st-${L(c, "insurance").status}">${BK_STATUS[L(c, "insurance").status].icon}</span></td>
      ${cell(c, "concentration", 0)}${cell(c, "capital")}${cell(c, "npl")}${cell(c, "liquidity", 0)}
      ${cell(c, "funding", 0)}${cell(c, "dollar", 0)}${cell(c, "rates", 2)}
    </tr>`).join("");
}

function renderBkConcentration() {
  const rows = bk.list.filter((c) => c.structure.top5_share).sort((a, b) => b.structure.top5_share.value - a.structure.top5_share.value);
  const yr = rows[0]?.structure.top5_share.year;
  document.getElementById("bk-conc").innerHTML = `<div class="bars">${rows.map((c) => {
    const t5 = c.structure.top5_share.value, t3 = c.structure.top3_share?.value;
    return `<button class="bar-row usp" data-bk="${esc(c.iso3)}" data-tip="${esc(c.name)}|${t5}|${t3 ?? ""}|${c.structure.foreign_banks_share?.value ?? ""}">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span> ${esc(c.name)}</span>
      <span class="bt"><span class="bf conc5" style="width:${t5}%"></span>${t3 != null ? `<span class="bf conc3" style="width:${t3}%"></span>` : ""}</span>
      <span class="bp">${t5.toFixed(0)}%</span><span class="bv">${t3 != null ? "top 3: " + t3.toFixed(0) + "%" : ""}</span></button>`;
  }).join("")}</div><p class="caption">Share of commercial-bank assets held by the 5 largest banks (darker inner bar: top 3). World Bank, ${yr}.</p>`;
  document.querySelectorAll("#bk-conc [data-tip]").forEach((el) => {
    el.addEventListener("mousemove", (ev) => {
      const [n, t5, t3, fb] = el.dataset.tip.split("|");
      bkTip(`<strong>${esc(n)}</strong><br>Top 5 banks: ${(+t5).toFixed(0)}% of assets${t3 ? `<br>Top 3: ${(+t3).toFixed(0)}%` : ""}${fb ? `<br>Foreign banks: ${(+fb).toFixed(0)}% of all banks (2013)` : ""}`, ev);
    });
    el.addEventListener("mouseleave", bkTipHide);
  });
}

function renderBkDetail() {
  const c = bk.by[bk.sel];
  const el = document.getElementById("bk-detail");
  if (!c || !el) return;
  const r = c.rules, s = c.structure;
  const yr = (x) => (x ? ` <span class="muted">(${x.year})</span>` : "");
  const lightCards = c.lights.map((l) => `
    <div class="light st-b-${l.status}">
      <div class="lt-top"><span class="lt-l">${esc(l.label)}</span>${bkBadge(l.status)}</div>
      <div class="lt-v">${l.value == null ? na : bkNum(l.value, l.key === "rates" ? 2 : 1) + (l.key === "insurance" ? "×" : l.key === "rates" ? " pp" : "%")}
        <span class="muted">${esc(l.unit)}${l.period ? " · " + esc(l.period) : ""}</span></div>
      <p>${esc(l.why)}</p></div>`).join("");
  const crises = (r.crises || []).length ? r.crises.map((y) => `<span class="badge">${y}</span>`).join(" ") : '<span class="muted">No systemic banking crisis since 1970 in the IMF database</span>';
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span>
      <div><h2>${esc(c.name)}</h2><div class="muted">${c.light_counts.concern} concern · ${c.light_counts.watch} watch · ${c.light_counts.ok} OK${c.light_counts.na ? ` · ${c.light_counts.na} no data` : ""}${c.central_bank ? ` · central bank: ${esc(c.central_bank)}` : ""}</div></div></div>
    <h3>Bank-run warning lights (system-wide)</h3>
    <div class="lights">${lightCards}</div>
    <div class="cards">
      <div class="card"><h3>If a bank fails: deposit insurance</h3>${dl([
        ["Who pays", esc(r.agency || "—")],
        ["Covered", esc(r.limit_text || "—")],
        ["In US dollars", c.deposit_limit_usd ? bkUsd(c.deposit_limit_usd) + (c.coverage_vs_income != null ? ` <span class="muted">= ${c.coverage_vs_income}× income per person</span>` : "") : na],
        ["Paid out", r.payout ? esc(r.payout) : na],
      ])}${r.eu_rule ? `<p class="muted small">${esc(r.eu_rule)}</p>` : ""}
        <p class="muted small">Source: <a href="${esc(r.source)}" target="_blank" rel="noopener">${esc(r.agency || "official site")}</a></p></div>
      <div class="card"><h3>How to open a bank</h3><p>${esc(r.license || "—")}</p></div>
      <div class="card"><h3>When a bank fails: resolution</h3><p>${esc(r.resolution || "—")}</p></div>
      <div class="card"><h3>Market structure</h3>${dl([
        ["Top 5 banks' share of assets", s.top5_share ? bkNum(s.top5_share.value, 0) + "%" + yr(s.top5_share) : na],
        ["Top 3", s.top3_share ? bkNum(s.top3_share.value, 0) + "%" + yr(s.top3_share) : na],
        ["Foreign banks, % of banks", s.foreign_banks_share ? bkNum(s.foreign_banks_share.value, 0) + "%" + yr(s.foreign_banks_share) : na],
        ["Bank credit to companies & households", s.private_credit_gdp ? bkNum(s.private_credit_gdp.value, 0) + "% of GDP" + yr(s.private_credit_gdp) : na],
        ["Adults with an account", s.account_ownership ? bkNum(s.account_ownership.value, 0) + "%" + yr(s.account_ownership) : na],
        ["Bank branches", s.branches_per_100k ? bkNum(s.branches_per_100k.value, 1) + " per 100k adults" + yr(s.branches_per_100k) : na],
        ["Distance to default (Z-score)", s.z_score ? bkNum(s.z_score.value, 1) + yr(s.z_score) + ' <span class="muted">higher = safer</span>' : na],
      ])}</div>
      <div class="card wide"><h3>Capital and bad loans over time <span class="muted">(IMF, quarterly, % )</span></h3>
        <div class="legend"><span><span class="sw" style="background:var(--k-pres)"></span>Capital, % of risk-weighted assets</span><span><span class="sw" style="background:var(--k-leg)"></span>Bad loans, % of loans</span></div>
        <div class="chart" id="bk-chart"></div></div>
      <div class="card wide"><h3>History</h3><p>Systemic banking crises: ${crises}</p>${r.recent ? `<p>${esc(r.recent)}</p>` : ""}</div>
    </div>`;
  drawBkChart(c);
}

function drawBkChart(c) {
  const box = document.getElementById("bk-chart");
  const h = c.fsi_history || {};
  const series = [["capital_rwa", "Capital", "var(--k-pres)"], ["npl", "Bad loans", "var(--k-leg)"]]
    .filter(([k]) => h[k]?.length).map(([k, n, col]) => ({ n, col, pts: h[k] }));
  if (!box || !box.clientWidth || !series.length) { if (box) box.innerHTML = '<div class="empty">No quarterly data.</div>'; return; }
  const W = box.clientWidth, H = 200, m = { t: 10, r: 60, b: 24, l: 34 };
  const qs = [...new Set(series.flatMap((s) => s.pts.map((p) => p[0])))].sort();
  const x = d3.scalePoint().domain(qs).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, d3.max(series.flatMap((s) => s.pts.map((p) => p[1])))]).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${c.name}: bank capital and bad loans by quarter`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(4)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v + "%");
  const step = Math.ceil(qs.length / Math.max(2, Math.floor((W - m.l - m.r) / 60)));
  svg.append("g").attr("class", "xax").selectAll("text").data(qs.filter((_, i) => i % step === 0)).join("text").attr("x", x).attr("y", H - 6).attr("text-anchor", "middle").text((q) => q.replace("-", " "));
  for (const s of series) {
    svg.append("path").datum(s.pts).attr("class", "series").attr("stroke", s.col).attr("d", d3.line().x((p) => x(p[0])).y((p) => y(p[1])));
    const lp = s.pts.at(-1);
    svg.append("circle").attr("cx", x(lp[0])).attr("cy", y(lp[1])).attr("r", 3.5).attr("class", "hdot").attr("fill", s.col);
    svg.append("text").attr("class", "dlabel").attr("x", x(lp[0]) + 7).attr("y", y(lp[1]) + 4).text(lp[1].toFixed(1) + "%");
  }
  const cross = svg.append("line").attr("class", "cross").attr("y1", m.t).attr("y2", H - m.b).style("display", "none");
  svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b).attr("fill", "transparent")
    .on("mousemove", (ev) => {
      const px = d3.pointer(ev)[0];
      const q = qs.reduce((b, v) => (Math.abs(x(v) - px) < Math.abs(x(b) - px) ? v : b), qs[0]);
      cross.style("display", null).attr("x1", x(q)).attr("x2", x(q));
      bkTip(`<strong>${esc(q)}</strong><br>${series.map((s) => { const p = s.pts.find((p) => p[0] === q); return `<span class="sw" style="background:${s.col}"></span>${s.n}: ${p ? p[1].toFixed(1) + "%" : "—"}`; }).join("<br>")}`, ev);
    })
    .on("mouseleave", () => { cross.style("display", "none"); bkTipHide(); });
  box.replaceChildren(svg.node());
}

const BK_CASES = [
  { flag: "🇺🇾", title: "Uruguay, 2002", tag: "Dollar deposits + contagion",
    text: "Argentina froze its deposits in late 2001 (the 'corralito'). Argentines who had parked dollars in Uruguayan banks pulled them out, and Uruguayan savers followed. Uruguay's central bank could not print dollars, and the system lost close to half its deposits. A bank holiday from 30 July, a US$1.5 billion US bridge loan and IMF support stopped the run. Time deposits at the state banks were extended by law, and new banking rules followed.",
    lesson: "Check how much of the system is in a currency the central bank cannot create, and who the depositors are." },
  { flag: "🇺🇸", title: "Silicon Valley Bank, 2023", tag: "Uninsured deposits + rate shock",
    text: "Over 90% of SVB's deposits were above the $250,000 insurance limit, mostly from start-ups that all used the same investors and group chats. SVB had put deposits into long-term bonds, which lost value when the Fed raised rates fast in 2022. When it announced a loss on selling some, $42 billion left in one day. Signature Bank and First Republic followed.",
    lesson: "Uninsured share, unrealised bond losses vs capital, and how similar (and connected) the depositors are." },
  { flag: "🇨🇭", title: "Credit Suisse, 2023", tag: "Loss of confidence",
    text: "After years of scandals and losses, over CHF 100 billion of client money left in the last quarter of 2022. In March 2023 Swiss authorities arranged an emergency takeover by UBS in one weekend, and CHF 16 billion of AT1 bonds were written to zero.",
    lesson: "Capital ratios can look fine while trust drains away. Watch deposit outflows, share price and CDS spreads." },
  { flag: "🇬🇧", title: "Northern Rock, 2007", tag: "Market funding dried up",
    text: "Northern Rock funded mortgages by selling bonds to investors rather than from deposits. When markets froze in August 2007 it needed emergency Bank of England support. News of that sparked the first UK bank run in about 150 years; queues only stopped when the government guaranteed all its deposits.",
    lesson: "A low deposits-to-loans ratio means the bank depends on money that can vanish overnight." },
  { flag: "🇲🇽", title: "Mexico, 1994–95", tag: "Currency crisis → bad loans",
    text: "The peso devaluation (the 'Tequila' crisis) and soaring rates left borrowers unable to pay. The state's FOBAPROA fund absorbed the bad loans under a blanket guarantee, which became public debt. In 1999 Mexico created IPAB and replaced the blanket guarantee with limited insurance, today 400,000 UDIs (about MXN 3.4 million) per person per bank.",
    lesson: "Fast credit growth plus a currency shock tends to show up as bad loans a year or two later." },
  { flag: "🇺🇸", title: "United Fidelity Bank, Nov 2026", tag: "Commercial real estate",
    text: "Regulators closed this Indiana bank ($5.9 billion in assets) on 27 November 2026, the largest US failure since 2024 and the seventh of the year. Bad apartment and commercial-property loans jumped within one quarter. First Citizens took over the deposits. Reports differ on whether depositors were actually running.",
    lesson: "Loan concentration in one sector (here commercial property) can wipe out capital quickly." },
];

function renderBkCases() {
  document.getElementById("bk-cases").innerHTML = BK_CASES.map((k) => `
    <article class="insight case"><div class="in-ic" aria-hidden="true">${k.flag}</div>
      <div><h4>${esc(k.title)} <span class="badge">${esc(k.tag)}</span></h4><p>${esc(k.text)}</p>
      <p class="lesson"><strong>What to check:</strong> ${esc(k.lesson)}</p></div></article>`).join("");
}
