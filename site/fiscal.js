"use strict";
/* Fiscal policy tab: the 25 largest economies' budgets (IMF Fiscal Monitor), fiscal stance
   (impulse = minus the change in the cyclically adjusted primary balance), what taxes are made of
   and what the money is spent on. Reuses dbLines() from debt.js for the time-series chart.
   Data: data/fiscal.json (scripts/fiscal.py). */

const fi = { list: [], by: {}, sel: "USA", sort: { k: "rank", asc: true }, year: null };
const fiN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const fiS = (v, d = 1) => (v == null ? na : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(+v).toFixed(d));
const fiR = (x) => (x == null ? null : typeof x === "object" ? x.value : x);
const FI_ST = { expansionary: ["▲", "Expansionary", "fi-up"], consolidating: ["▼", "Consolidating", "fi-down"], neutral: ["▶", "Neutral", "fi-flat"] };
const fiBadge = (s) => (s ? `<span class="st ${FI_ST[s][2]}"><span aria-hidden="true">${FI_ST[s][0]}</span> ${FI_ST[s][1]}</span>` : na);

function fiTip(html, ev) {
  const t = document.getElementById("tip");
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const fiTipHide = () => { document.getElementById("tip").hidden = true; };

const FI_COLS = [
  ["rank", "GDP rank", (c) => c.gdp_rank, (c) => "#" + c.gdp_rank],
  ["revenue", "Revenue % GDP", (c) => c.revenue, (c) => fiN(c.revenue)],
  ["spending", "Spending % GDP", (c) => c.spending, (c) => fiN(c.spending)],
  ["balance", "Balance % GDP", (c) => c.balance, (c) => `<span class="${c.balance >= 0 ? "pos" : c.balance < -3 ? "neg" : ""}">${fiS(c.balance)}</span>`],
  ["interest", "Net interest % GDP", (c) => c.interest, (c) => fiN(c.interest)],
  ["impulse", "Fiscal impulse (pp)", (c) => c.impulse, (c) => fiS(c.impulse)],
  ["stance", "Stance this year", (c) => c.impulse, (c) => fiBadge(c.stance)],
  ["next", "Next year", (c) => c.impulse_next, (c) => fiBadge(c.stance_next)],
  ["debt", "Debt % GDP", (c) => c.debt, (c) => fiN(c.debt, 0)],
  ["inc", "Income & profit taxes, % of revenue", (c) => fiR(c.tax_mix.tax_income), (c) => fiN(fiR(c.tax_mix.tax_income), 0)],
  ["cit", "Corporate tax rate %", (c) => fiR(c.corporate_tax), (c) => fiN(fiR(c.corporate_tax))],
  ["mil", "Military % GDP", (c) => fiR(c.military), (c) => fiN(fiR(c.military))],
];

async function initFiscal() {
  let d;
  try { d = await fetch("data/fiscal.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-fiscal").insertAdjacentHTML("afterbegin", '<div class="panel empty">Fiscal data not available yet.</div>'); return; }
  fi.list = d.countries; fi.year = d.year;
  for (const c of fi.list) fi.by[c.iso3] = c;
  const pane = document.getElementById("pane-fiscal");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]");
    if (th) { const k = th.dataset.k; fi.sort = { k, asc: fi.sort.k === k ? !fi.sort.asc : k === "rank" }; renderFiTable(); return; }
    const el = ev.target.closest("[data-fi]");
    if (!el) return;
    fi.sel = el.dataset.fi; setTabSub(fi.sel);
    renderFiTable(); renderFiImpulse(); renderFiDetail();
    document.getElementById("fi-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  pane.addEventListener("mouseleave", fiTipHide);
  document.querySelectorAll(".fi-year").forEach((el) => (el.textContent = fi.year));
  const show = (sub) => { if (sub && fi.by[sub]) fi.sel = sub; renderFiTable(); renderFiImpulse(); renderFiDetail(); };
  if (tabState.active === "fiscal") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "fiscal") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "fiscal") renderFiDetail(); }, 150); });
}

function renderFiTable() {
  const { k, asc } = fi.sort, col = FI_COLS.find((c) => c[0] === k);
  const rows = fi.list.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return asc ? va - vb : vb - va;
  });
  document.getElementById("fi-table").innerHTML = `<table><thead><tr><th>Country</th>${FI_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-fi="${esc(c.iso3)}" class="${c.iso3 === fi.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      ${FI_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

// Diverging bars: impulse this year, sorted. Orange = expansionary (adds demand), blue = consolidating.
function renderFiImpulse() {
  const rows = fi.list.filter((c) => c.impulse != null).sort((a, b) => b.impulse - a.impulse);
  const max = Math.max(...rows.map((c) => Math.abs(c.impulse)), 1);
  document.getElementById("fi-impulse").innerHTML = rows.map((c) => {
    const w = (50 * Math.abs(c.impulse)) / max;
    return `<button class="div-row${c.iso3 === fi.sel ? " on" : ""}" data-fi="${esc(c.iso3)}" data-tip="${esc(c.name)}|${c.impulse}|${c.impulse_next ?? ""}">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span> ${esc(c.name)}</span>
      <span class="div-track"><span class="div-mid"></span><span class="div-bar ${c.impulse >= 0 ? "up" : "down"}" style="${c.impulse >= 0 ? `left:50%;width:${w}%` : `left:${50 - w}%;width:${w}%`}"></span></span>
      <span class="bp">${fiS(c.impulse)}</span></button>`;
  }).join("");
  document.querySelectorAll("#fi-impulse [data-tip]").forEach((el) => {
    el.addEventListener("mousemove", (ev) => { const [n, a, b] = el.dataset.tip.split("|"); fiTip(`<strong>${esc(n)}</strong><br>Impulse ${fi.year}: ${fiS(+a, 2)} pp of GDP${b ? `<br>${fi.year + 1}: ${fiS(+b, 2)} pp` : ""}`, ev); });
    el.addEventListener("mouseleave", fiTipHide);
  });
}

function renderFiDetail() {
  const c = fi.by[fi.sel], el = document.getElementById("fi-detail");
  if (!c || !el) return;
  const t = c.tax_mix, x = c.spend_mix;
  const parts = [["Income & profits", fiR(t.tax_income), "var(--p1)"], ["Goods & services (VAT, excise)", fiR(t.tax_goods), "var(--p2)"],
    ["Social contributions", fiR(t.social_contrib), "var(--p3)"], ["Trade (tariffs)", fiR(t.tax_trade), "var(--p4)"], ["Other (grants, property, fees…)", c.tax_other, "var(--p7)"]];
  const yr = Object.values(t).find(Boolean)?.year;
  const stanceText = c.impulse == null ? "No cyclically adjusted balance is published for this country."
    : `The cyclically adjusted primary balance (the budget before interest, with the effect of the business cycle removed) ${c.impulse > 0 ? "worsens" : "improves"} by ${fiN(Math.abs(c.impulse), 2)} points of GDP in ${c.year}, so the budget is <strong>${FI_ST[c.stance][1].toLowerCase()}</strong>: it ${c.impulse >= 0.3 ? "adds demand to the economy (tax cuts or higher spending)" : c.impulse <= -0.3 ? "takes demand out of the economy (tax rises or spending cuts)" : "neither adds nor removes much demand"}.` +
      (c.impulse_next != null ? ` For ${c.year + 1} the IMF expects it to be ${FI_ST[c.stance_next][1].toLowerCase()} (${fiS(c.impulse_next, 2)} pp).` : "");
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
      <div class="muted">#${c.gdp_rank} economy · general government, ${c.year} (IMF Fiscal Monitor)</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Revenue</span><span class="v">${fiN(c.revenue)}% <span class="muted">of GDP</span></span></div>
      <div><span class="l">Spending</span><span class="v">${fiN(c.spending)}% <span class="muted">of GDP</span></span></div>
      <div><span class="l">Budget balance</span><span class="v">${fiS(c.balance)}% <span class="muted">primary ${fiS(c.primary)}%</span></span></div>
      <div><span class="l">Net interest paid</span><span class="v">${fiN(c.interest)}% <span class="muted">of GDP</span></span></div>
      <div><span class="l">Stance ${c.year}</span><span class="v">${fiBadge(c.stance)} <span class="muted">${fiS(c.impulse, 2)} pp</span></span></div>
      <div><span class="l">Gross debt</span><span class="v">${fiN(c.debt, 0)}% <span class="muted">of GDP</span></span></div>
    </div>
    <p>${stanceText}</p>
    <div class="two">
      <div><h3>Revenue and spending, % of GDP <span class="muted">(shaded = IMF projection)</span></h3>
        <div class="legend"><span><span class="sw" style="background:var(--k-ref)"></span>Revenue</span><span><span class="sw" style="background:var(--k-leg)"></span>Spending</span></div>
        <div class="chart" id="fi-chart"></div></div>
      <div><h3>Where central-government revenue comes from <span class="muted">(${yr || "latest"})</span></h3>
        ${parts.some((p) => p[1]) ? `<div class="stack big">${parts.filter((p) => p[1]).map(([n, v, col]) => `<span class="seg" style="width:${v}%;background:${col}" title="${esc(n)}: ${fiN(v, 0)}%"></span>`).join("")}</div>
        <div class="legend" style="margin-top:6px">${parts.filter((p) => p[1] != null).map(([n, v, col]) => `<span><span class="sw" style="background:${col}"></span>${esc(n)} ${fiN(v, 0)}%</span>`).join("")}</div>` : '<div class="empty">Not reported.</div>'}
        <h3 style="margin-top:12px">What central government spends on <span class="muted">(% of expense)</span></h3>${dl([
          ["Public-sector wages", fiR(x.x_wages) != null ? fiN(fiR(x.x_wages), 0) + "%" : na],
          ["Goods and services", fiR(x.x_goods) != null ? fiN(fiR(x.x_goods), 0) + "%" : na],
          ["Transfers & subsidies (pensions, benefits)", fiR(x.x_transfers) != null ? fiN(fiR(x.x_transfers), 0) + "%" : na],
          ["Interest", fiR(x.x_interest) != null ? fiN(fiR(x.x_interest), 0) + "%" : na],
          ["Military (all government, % of GDP)", fiR(c.military) != null ? fiN(fiR(c.military)) + "%" : na],
          ["Central-government tax revenue", fiR(c.tax_gdp) != null ? fiN(fiR(c.tax_gdp)) + "% of GDP" : na],
          ["Corporate income tax rate", fiR(c.corporate_tax) != null ? fiN(fiR(c.corporate_tax)) + "% (OECD, " + c.corporate_tax.year + ")" : na],
        ])}</div>
    </div>`;
  if (typeof dbLines === "function") {
    dbLines(document.getElementById("fi-chart"), [
      { name: "Revenue", color: "var(--k-ref)", pts: c.series.revenue.filter((p) => p[0] >= c.year - 10) },
      { name: "Spending", color: "var(--k-leg)", pts: c.series.spending.filter((p) => p[0] >= c.year - 10) },
    ], { proj: c.year, yFmt: (v) => v.toFixed(0) + "%" });
  }
}
