"use strict";
/* Earnings tab: reporting calendar of the 50 largest US companies, expectations, track record,
   and a rule-based lean with reasons. Not investment advice. Data: data/earnings.json (scripts/earnings.py). */

const er = { d: null, by: {}, sel: null, filter: "upcoming" };
const ER_LEAN = { up: ["▲", "Leans up", "pos"], down: ["▼", "Leans down", "neg"], neutral: ["▶", "No clear lean", ""] };
const ER_HOUR = { bmo: "before the open", amc: "after the close", dmh: "during the session" };
const erN = (v, d = 2) => (v == null ? na : (+v).toFixed(d));
const erUsdB = (v) => (v == null ? na : "$" + compact.format(v));

async function initEarnings() {
  try { er.d = await fetch("data/earnings.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-earnings").insertAdjacentHTML("afterbegin", '<div class="panel empty">Earnings data not available yet: it is fetched on the next daily update.</div>'); return; }
  for (const c of er.d.companies) er.by[c.symbol] = c;
  er.sel = er.d.upcoming[0] || er.d.companies[0]?.symbol;
  const pane = document.getElementById("pane-earnings");
  pane.addEventListener("click", (ev) => {
    const f = ev.target.closest("[data-erf]"), c = ev.target.closest("[data-er]");
    if (f) { er.filter = f.dataset.erf; renderErList(); }
    if (c) { er.sel = c.dataset.er; setTabSub(er.sel); renderErList(); renderErDetail(); document.getElementById("er-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && er.by[sub]) er.sel = sub; renderErList(); renderErDetail(); };
  if (tabState.active === "earnings") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "earnings") show(ev.detail.sub); });
  document.getElementById("er-asof").textContent = er.d.as_of ? `Updated ${fmtDate(er.d.as_of)} · price log: ${er.d.price_log_days} trading day${er.d.price_log_days === 1 ? "" : "s"}` : "";
}

function renderErList() {
  document.querySelectorAll("#er-filter button").forEach((b) => b.classList.toggle("on", b.dataset.erf === er.filter));
  let list = er.d.companies.slice();
  if (er.filter === "upcoming") list = er.d.upcoming.map((s) => er.by[s]).filter((c) => c.days_to != null && c.days_to <= 45);
  else list.sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
  const el = document.getElementById("er-list");
  if (!list.length) { el.innerHTML = '<div class="empty">No reports in the next 45 days. Switch to "All 50".</div>'; return; }
  el.innerHTML = `<table><thead><tr><th>Date</th><th>Company</th><th>Industry</th><th class="num">Expected EPS</th><th class="num">vs year ago</th>
    <th class="num">Expected revenue</th><th class="num">Beat record</th><th class="num">Chance to beat</th><th>Lean</th></tr></thead><tbody>${list.map((c) => {
      const n = c.next, l = ER_LEAN[c.lean];
      return `<tr data-er="${esc(c.symbol)}" class="${c.symbol === er.sel ? "on" : ""}">
        <td>${n ? `${esc(fmtDate(n.date))} <span class="muted">${esc(ER_HOUR[n.hour] ? (n.hour === "bmo" ? "pre" : n.hour === "amc" ? "post" : "") : "")}</span>` : na}</td>
        <td><strong>${esc(c.symbol)}</strong> <span class="muted">${esc(c.name || "")}</span></td>
        <td class="sys">${esc(c.industry || "")}</td>
        <td class="num">${n ? erN(n.epsEstimate) : na}${c.estimate_flag ? ' <span class="er-flag" title="Estimate looks out of line with recent results">⚠</span>' : ""}</td>
        <td class="num">${c.eps_growth_expected == null ? na : (c.eps_growth_expected > 0 ? "+" : "") + c.eps_growth_expected.toFixed(0) + "%"}</td>
        <td class="num">${n ? erUsdB(n.revenueEstimate) : na}</td>
        <td class="num">${c.n_reports ? `${c.n_beat}/${c.n_reports}` : na}</td>
        <td class="num">${c.p_beat}%</td>
        <td><span class="${l[2]}"><span aria-hidden="true">${l[0]}</span> ${l[1]}</span></td></tr>`;
    }).join("")}</tbody></table>`;
}

function renderErDetail() {
  const c = er.by[er.sel], el = document.getElementById("er-detail");
  if (!c || !el) return;
  const n = c.next, m = c.metric || {}, q = c.quote || {}, l = ER_LEAN[c.lean];
  const rec = c.recommendation?.[0];
  const maxS = Math.max(...c.surprises.map((s) => Math.abs(s.surprisePercent || 0)), 1);
  el.innerHTML = `
    <div class="bd-head">${c.logo ? `<img src="${esc(c.logo)}" alt="" class="er-logo">` : ""}<div><h2>${esc(c.name || c.symbol)} <span class="muted">${esc(c.symbol)}</span></h2>
      <div class="muted">${esc(c.industry || "")} · market value ${erUsdB((c.mcap || 0) * 1e6)}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Next results</span><span class="v">${n ? `${esc(fmtDate(n.date))} <span class="muted">${esc(ER_HOUR[n.hour] || "time not announced")}${c.days_to != null ? ` · in ${c.days_to} days` : ""}</span>` : na}</span></div>
      <div><span class="l">Expected earnings per share</span><span class="v">${n ? "$" + erN(n.epsEstimate) : na} <span class="muted">${c.eps_growth_expected != null ? (c.eps_growth_expected > 0 ? "+" : "") + c.eps_growth_expected.toFixed(0) + "% vs a year ago" : ""}</span></span></div>
      <div><span class="l">Expected revenue</span><span class="v">${n ? erUsdB(n.revenueEstimate) : na}</span></div>
      <div><span class="l">Chance of beating the EPS estimate</span><span class="v">${c.p_beat}% <span class="muted">beat ${c.n_beat} of last ${c.n_reports}</span></span></div>
      <div><span class="l">Share price</span><span class="v">$${erN(q.c)} <span class="${(q.dp || 0) >= 0 ? "pos" : "neg"}">${q.dp != null ? (q.dp > 0 ? "+" : "") + q.dp.toFixed(1) + "%" : ""}</span></span></div>
      <div><span class="l">Price change, 13 weeks / 52 weeks</span><span class="v">${erN(m["13WeekPriceReturnDaily"], 0)}% / ${erN(m["52WeekPriceReturnDaily"], 0)}%</span></div>
      <div><span class="l">Analysts</span><span class="v">${c.bull_now != null ? c.bull_now + "% buy" : na} <span class="muted">${rec ? `${(rec.strongBuy || 0) + (rec.buy || 0)} buy · ${rec.hold || 0} hold · ${(rec.sell || 0) + (rec.strongSell || 0)} sell` : ""}</span></span></div>
      <div><span class="l">Valuation</span><span class="v">P/E ${erN(m.peTTM, 0)} <span class="muted">beta ${erN(m.beta)}</span></span></div>
    </div>
    ${c.estimate_flag ? `<p class="warn-note-inline">⚠ ${esc(c.estimate_flag)}</p>` : ""}
    <div class="two">
      <div><h3>Which way the stock might move: <span class="${l[2]}">${l[0]} ${l[1]}</span></h3>
        <ul class="reasons">${c.reasons.map((r) => `<li class="r-${r.dir}"><span aria-hidden="true">${r.dir === "up" ? "▲" : r.dir === "down" ? "▼" : "•"}</span> ${esc(r.text)}</li>`).join("") || "<li>Not enough information yet.</li>"}</ul>
        <p class="caption">A rule-based reading of the signals above, not a forecast or investment advice. Even when companies beat estimates, the share price often falls if guidance for the next quarter disappoints, so reactions to results are close to a coin flip.</p></div>
      <div><h3>Track record: actual vs expected EPS</h3>
        ${c.surprises.length ? `<div class="bars">${c.surprises.map((s) => `<div class="bar-row"><span class="bl">${esc(s.period || "")}</span>
          <span class="bt"><span class="bf ${s.actual >= s.estimate ? "ex" : "im"}" style="width:${(100 * Math.abs(s.surprisePercent || 0)) / maxS}%"></span></span>
          <span class="bp">${s.surprisePercent != null ? (s.surprisePercent > 0 ? "+" : "") + s.surprisePercent.toFixed(1) + "%" : na}</span>
          <span class="bv">$${erN(s.actual)} vs $${erN(s.estimate)}</span></div>`).join("")}</div>` : '<div class="empty">No history.</div>'}
        ${c.reactions.length ? `<h3 style="margin-top:12px">Share-price reaction after results</h3>${dl(c.reactions.map((x) => [fmtDate(x.date), `<span class="${x.move >= 0 ? "pos" : "neg"}">${x.move > 0 ? "+" : ""}${x.move.toFixed(1)}%</span>`]))}`
          : '<p class="muted small" style="margin-top:12px">Share-price reactions appear here once the daily price log covers a report (it started with this tab).</p>'}
      </div>
    </div>`;
}
