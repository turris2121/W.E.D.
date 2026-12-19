"use strict";
/* Mexico > Calendar tab, and the "Coming dates" strip shown above every Mexico tab.
   Dates: MXD_ROWS / MXD_SRC in mxdates.js (kept by hand, official sources). Uses esc() from app.js and activateTab() from tabs.js. */

const MXD_CAT = {
  elec: { label: "Elections", color: "var(--p1)" },
  budget: { label: "Budget & debt reports", color: "var(--p2)" },
  auction: { label: "Bond auctions", color: "var(--p3)" },
  banxico: { label: "Banxico", color: "var(--p4)" },
  fed: { label: "US Fed", color: "var(--p5)" },
  mxdata: { label: "Mexico data (INEGI)", color: "var(--p6)" },
  usdata: { label: "US data", color: "var(--p7)" },
  remit: { label: "Remittances", color: "var(--c2)" },
  trade: { label: "Trade & USMCA", color: "var(--c4)" },
  holiday: { label: "Holidays", color: "var(--muted)" },
};
// filter buttons of the Calendar tab = the Mexico tabs (border crossings share one filter)
const MXD_TABS = [["elections", "Elections"], ["pubdebt", "Public debt"], ["mexico", "Peso"], ["pesooptions", "Peso options"], ["remittances", "Remittances"], ["border", "Border crossings"]];
const MXD_TABNAME = { pubdebt: "Public debt", mexico: "the peso", pesooptions: "peso options", remittances: "remittances", border: "the border crossings" };
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const mxdState = { month: null, on: new Set(MXD_TABS.map((t) => t[0])), cats: new Set(Object.keys(MXD_CAT)) };

const mxdToday = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; };
const mxdFmt = (d) => { const x = new Date(d + "T12:00:00"); return `${DOW3[x.getDay()]} ${MON3[x.getMonth()]} ${x.getDate()}${d.slice(0, 4) !== mxdToday().slice(0, 4) ? ", " + d.slice(0, 4) : ""}`; };
const mxdTabKey = (tab) => (tab && tab.startsWith("bx-") ? "border" : tab);
const mxdRows = () => (typeof MXD_ROWS === "undefined" ? [] : MXD_ROWS)
  .map(([d, cat, t, tabs, src, est]) => ({ d, cat, t, tabs, src, est: !!est }));
const mxdSrc = (k) => (typeof MXD_SRC !== "undefined" && MXD_SRC[k]) || ["", ""];
const mxdDot = (cat) => `<span class="mxd-dot" style="background:${MXD_CAT[cat]?.color || "var(--muted)"}" aria-hidden="true"></span>`;
const mxdItem = (e, withDate = true) => {
  const [sn, su] = mxdSrc(e.src);
  return `<li class="mxd-item">${mxdDot(e.cat)}${withDate ? `<span class="mxd-date">${esc(mxdFmt(e.d))}</span>` : ""}
    <span class="mxd-t">${esc(e.t)}${e.est ? ' <span class="muted">(expected)</span>' : ""}</span>
    ${su ? `<a class="mxd-src muted" href="${esc(su)}" target="_blank" rel="noopener">${esc(sn)}</a>` : ""}</li>`;
};

/* ---------- strip above each Mexico tab ---------- */
function mxdStrip(tab) {
  const box = document.getElementById("mx-strip");
  if (!box) return;
  const key = mxdTabKey(tab);
  const mexicoTabs = typeof BUNDLES !== "undefined" ? (BUNDLES.find((b) => b.id === "mexico")?.tabs || []) : [];
  if (!mexicoTabs.includes(tab) || tab === "mxcal" || !MXD_TABNAME[key]) { box.hidden = true; return; }
  const today = mxdToday();
  let auc = 0;  // weekly auctions: show only the next one, so they don't crowd out the rest
  const next = mxdRows().filter((e) => e.d >= today && e.tabs.includes(key) && (e.cat !== "auction" || auc++ === 0)).slice(0, 4);
  box.hidden = false;
  box.innerHTML = `<div class="mxd-strip-head"><strong>Coming dates for ${esc(MXD_TABNAME[key])}</strong>
      <button class="mxd-link" type="button" data-mxd-go="${esc(key)}">Open the Mexico calendar →</button></div>
    ${next.length ? `<ul class="mxd-list mxd-row">${next.map((e) => mxdItem(e)).join("")}</ul>` : '<p class="muted">No dates recorded yet: the list runs to ' + esc(typeof MXD_UNTIL !== "undefined" ? MXD_UNTIL : "") + ".</p>"}`;
}

/* ---------- Calendar tab ---------- */
function mxdVisible(e) {
  return mxdState.cats.has(e.cat) && e.tabs.some((t) => mxdState.on.has(t));
}
function mxdRender() {
  const pane = document.getElementById("pane-mxcal");
  if (!pane) return;
  const today = mxdToday();
  if (!mxdState.month) mxdState.month = today.slice(0, 7);
  const [y, m] = mxdState.month.split("-").map(Number);
  const rows = mxdRows(), vis = rows.filter(mxdVisible);
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate(), lead = (first.getDay() + 6) % 7;
  const byDay = {};
  for (const e of vis) if (e.d.startsWith(mxdState.month)) (byDay[+e.d.slice(8)] ||= []).push(e);
  let grid = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="dow">${d}</div>`).join("");
  for (let i = 0; i < lead; i++) grid += '<div class="day pad"></div>';
  for (let d = 1; d <= days; d++) {
    const ds = `${mxdState.month}-${String(d).padStart(2, "0")}`, evs = byDay[d] || [];
    grid += `<div class="day${ds === today ? " today" : ""}${ds < today ? " past" : ""}${evs.length ? " has" : ""}" role="gridcell" aria-label="${d} ${esc(MON3[m - 1])}: ${evs.length} date(s)">
      <div class="dn">${d}${ds === today ? ' <span class="tag">today</span>' : ""}</div>
      ${evs.map((e) => `<div class="mxd-chip" style="border-left-color:${MXD_CAT[e.cat].color}" title="${esc(e.t)} · ${esc(MXD_CAT[e.cat].label)} · source: ${esc(mxdSrc(e.src)[0])}">${esc(e.t)}</div>`).join("")}</div>`;
  }
  const minM = rows.length ? rows[0].d.slice(0, 7) : mxdState.month, maxM = rows.length ? rows[rows.length - 1].d.slice(0, 7) : mxdState.month;
  const shift = (k) => { const dt = new Date(y, m - 1 + k, 1); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`; };
  const upcoming = vis.filter((e) => e.d >= today).slice(0, 12);
  const monthName = first.toLocaleString("en", { month: "long", year: "numeric" });
  const counts = {}; for (const e of vis) if (e.d.startsWith(mxdState.month)) counts[e.cat] = (counts[e.cat] || 0) + 1;
  pane.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Mexico calendar: dates that move the peso, the debt and the border</h2>
        <span class="muted">${rows.length} dates to ${esc(typeof MXD_UNTIL !== "undefined" ? MXD_UNTIL : "")} · checked against official sources ${esc(typeof MXD_CHECKED !== "undefined" ? MXD_CHECKED : "")}</span></div>
      <p class="muted intro">Elections in Mexico and the US, Mexico's budget and debt deadlines, Banxico and the US Fed, data releases and holidays.
        Use the buttons to show the dates that matter for each tab. Each date links to its official source; dates marked "expected" follow a published rule and are not yet listed.</p>
      <div class="mx-s-btns" role="group" aria-label="Show dates for">
        ${MXD_TABS.map(([k, l]) => `<button class="mx-s-btn${mxdState.on.has(k) ? " on" : ""}" data-mxd-tab="${k}" aria-pressed="${mxdState.on.has(k)}">${esc(l)}</button>`).join("")}
      </div>
      <div class="mxd-legend">${Object.entries(MXD_CAT).map(([k, c]) => `<button type="button" class="mxd-leg${mxdState.cats.has(k) ? "" : " off"}" data-mxd-cat="${k}" aria-pressed="${mxdState.cats.has(k)}">${mxdDot(k)}${esc(c.label)}</button>`).join("")}</div>
    </section>
    <div class="mxd-cols">
      <section class="panel">
        <div class="panel-head mxd-nav">
          <button class="mx-s-btn" data-mxd-m="${shift(-1)}" ${mxdState.month <= minM ? "disabled" : ""} aria-label="Previous month">←</button>
          <h2>${esc(monthName)}</h2>
          <button class="mx-s-btn" data-mxd-m="${shift(1)}" ${mxdState.month >= maxM ? "disabled" : ""} aria-label="Next month">→</button>
          ${mxdState.month !== today.slice(0, 7) ? `<button class="mx-s-btn" data-mxd-m="${today.slice(0, 7)}">Today</button>` : ""}
          <span class="muted">${Object.entries(counts).map(([k, n]) => `${n} ${esc(MXD_CAT[k].label.toLowerCase())}`).join(" · ") || "no dates shown"}</span>
        </div>
        <div class="cal mxd-cal" role="grid">${grid}</div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Next up</h2></div>
        ${upcoming.length ? `<ul class="mxd-list">${upcoming.map((e) => mxdItem(e)).join("")}</ul>` : '<p class="muted">Nothing upcoming for this selection.</p>'}
        <p class="muted">Not covered: the exact quarterly bond-auction calendar (Hacienda publishes it just before each quarter), option expiry dates, and Guatemala's remittance release, which has no published calendar.</p>
      </section>
    </div>
    <div id="mxd-ev"></div>`;
  if (mxdEv.d) mxdEvents(); else mxdEvLoad().then(mxdEvents);
}

(function mxdInit() {
  document.addEventListener("click", (ev) => {
    const go = ev.target.closest("[data-mxd-go]");
    if (go) {
      const k = go.dataset.mxdGo;
      mxdState.on = new Set([k]); mxdState.month = null;
      if (typeof activateTab === "function") activateTab("mxcal");
      return;
    }
    if (!ev.target.closest("#pane-mxcal")) return;
    const t = ev.target.closest("[data-mxd-tab]"), c = ev.target.closest("[data-mxd-cat]"), mo = ev.target.closest("[data-mxd-m]");
    if (t) { const k = t.dataset.mxdTab; if (mxdState.on.has(k) && mxdState.on.size > 1) mxdState.on.delete(k); else mxdState.on.add(k); }
    else if (c) { const k = c.dataset.mxdCat; if (mxdState.cats.has(k) && mxdState.cats.size > 1) mxdState.cats.delete(k); else mxdState.cats.add(k); }
    else if (mo && !mo.disabled) mxdState.month = mo.dataset.mxdM;
    else return;
    mxdRender();
  });
  document.addEventListener("tabshow", (ev) => {
    mxdStrip(ev.detail.name);
    if (ev.detail.name === "mxcal") mxdRender();
  });
  const first = () => { if (typeof tabState !== "undefined" && tabState.active) { mxdStrip(tabState.active); if (tabState.active === "mxcal") mxdRender(); } };
  if (document.readyState === "complete") setTimeout(first, 0); else addEventListener("load", first);
})();

/* ---------- "Do these dates move the peso?" (Calendar tab): event study from data/mexico.json "events" (scripts/mexico.py) ---------- */
const MXD_EVCAT = { banxico: "banxico", fed: "fed", usjobs: "usdata", uscpi: "usdata", mxinfl: "mxdata", mxelec: "elec", uselec: "elec", budget: "budget" };
const mxdEv = { d: null, loading: null, sel: null };
function mxdEvLoad() {
  if (!mxdEv.loading) mxdEv.loading = fetch("data/mexico.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => { mxdEv.d = d.events || null; }).catch(() => { mxdEv.d = null; });
  return mxdEv.loading;
}
function mxdEvents() {
  const box = document.getElementById("mxd-ev");
  if (!box) return;
  const E = mxdEv.d;
  if (!E) { box.innerHTML = '<section class="panel"><p class="muted">The peso analysis is not available yet: it appears after the next daily data update.</p></section>'; return; }
  const T = E.types, order = E.order.filter((k) => T[k]);
  if (!mxdEv.sel || !T[mxdEv.sel]) mxdEv.sel = order[0];
  const col = (k) => MXD_CAT[MXD_EVCAT[k]]?.color || "var(--text-2)";
  const yr = (x) => `${x.from.slice(0, 4)}–${x.to.slice(0, 4)}`;
  // chart A: size of the peso's 2-day move around each type of date, as a multiple of a normal 2-day move
  const W = 860, L = 250, R = 210, rowH = 34, top = 26, H = top + order.length * rowH + 30;
  const maxR = Math.max(2, ...order.map((k) => T[k].ratio)) * 1.08, x = (v) => L + (W - L - R) * v / maxR;
  const ticks = []; for (let v = 0; v <= maxR; v += 0.5) ticks.push(v);
  const barsA = order.map((k, i) => {
    const t = T[k], y = top + i * rowH, sig = t.p < 0.05;
    return `<g class="mxd-ev-row" data-mxd-ev="${k}" style="cursor:pointer">
      <title>${esc(t.label)}: the peso moved ${t.abs.toFixed(2)}% on average (2 days), vs ${t.abs_normal.toFixed(2)}% on a normal day, over ${t.n} dates ${yr(t)}. ${sig ? "Clearly bigger than a normal day" : t.ratio < 1 ? "Smaller than a normal day" : "Not clearly different from a normal day"} (p ${t.p < 0.001 ? "< 0.001" : "= " + t.p}). Peso stronger after ${t.stronger}% of them.</title>
      <rect x="0" y="${y - 4}" width="${W}" height="${rowH}" fill="${k === mxdEv.sel ? "var(--surface-2)" : "transparent"}"/>
      <text x="${L - 10}" y="${y + 12}" text-anchor="end" font-size="13" fill="var(--text)" font-weight="${k === mxdEv.sel ? 700 : 400}">${esc(t.label)}${t.approx ? "*" : ""}</text>
      <text x="${L - 10}" y="${y + 25}" text-anchor="end" font-size="11" fill="var(--text-2)">${t.n} dates · ${yr(t)}</text>
      <rect x="${L}" y="${y + 2}" width="${Math.max(1, x(t.ratio) - L)}" height="${rowH - 14}" rx="3" fill="${col(k)}" opacity="${sig ? 1 : 0.35}"/>
      <text x="${x(t.ratio) + 6}" y="${y + 16}" font-size="12" fill="var(--text)" font-weight="650">${t.ratio.toFixed(2)}×</text>
      <text x="${W - R + 70}" y="${y + 16}" font-size="12" fill="var(--text-2)">${sig ? "clear" : "not clear"} · stronger ${t.stronger}%</text></g>`;
  }).join("");
  const gridA = ticks.map((v) => `<line x1="${x(v)}" x2="${x(v)}" y1="${top - 6}" y2="${H - 26}" stroke="${v === 1 ? "var(--text-2)" : "var(--border)"}" ${v === 1 ? 'stroke-width="1.5"' : 'stroke-dasharray="2 3"'}/>
    <text x="${x(v)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--text-2)">${v === 1 ? "1× normal" : v + "×"}</text>`).join("");
  // chart B: day-by-day size of the peso's move around the selected type, as a multiple of a normal day
  const s = T[mxdEv.sel], P = s.path, n = P.length, d0 = E.days;
  const W2 = 860, L2 = 48, R2 = 16, T2 = 16, B2 = 200, H2 = 226, bw = (W2 - L2 - R2) / n;
  const maxP = Math.max(1.5, ...P) * 1.1, y2 = (v) => B2 - (B2 - T2) * v / maxP;
  const gridB = [0, 0.5, 1, 1.5, 2, 2.5, 3].filter((v) => v <= maxP).map((v) => `<line x1="${L2}" x2="${W2 - R2}" y1="${y2(v)}" y2="${y2(v)}" stroke="${v === 1 ? "var(--text-2)" : "var(--border)"}" ${v === 1 ? 'stroke-width="1.5"' : 'stroke-dasharray="2 3"'}/>
    <text x="${L2 - 6}" y="${y2(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-2)">${v}×</text>`).join("");
  const barsB = P.map((v, i) => {
    const j = i - d0, bx = L2 + i * bw + bw * 0.2;
    return `<g><title>${j === 0 ? "The day of the date" : j < 0 ? `${-j} trading day(s) before` : `${j} trading day(s) after`}: the peso's daily move was ${v.toFixed(2)}× a normal day's</title>
      <rect x="${bx}" y="${y2(v)}" width="${bw * 0.6}" height="${B2 - y2(v)}" rx="2" fill="${col(mxdEv.sel)}" opacity="${j === 0 || j === 1 ? 1 : 0.45}"/>
      <text x="${bx + bw * 0.3}" y="${y2(v) - 4}" text-anchor="middle" font-size="11" fill="var(--text)">${v.toFixed(1)}</text>
      <text x="${bx + bw * 0.3}" y="${H2 - 6}" text-anchor="middle" font-size="11" fill="var(--text-2)">${j === 0 ? "day" : (j > 0 ? "+" : "−") + Math.abs(j)}</text></g>`;
  }).join("");
  const big = s.big.map(([d, v]) => `<tr><td>${esc(mxdFmt(d))}${d.slice(0, 4) === mxdToday().slice(0, 4) ? "" : ""}</td><td class="num ${v > 0 ? "pos" : "neg"}">${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%</td><td>${v > 0 ? "stronger peso" : "weaker peso"}</td></tr>`).join("");
  box.innerHTML = `<section class="panel">
    <div class="panel-head"><h2>Do these dates move the peso?</h2><span class="muted">Daily FIX rate, Banxico SIE ${esc(E.series[1])} · ${esc(E.first.slice(0, 4))}–${esc(E.last.slice(0, 4))}</span></div>
    <p class="muted intro">For each type of date: how much the peso moved from the trading day before to the trading day after (2 days, so news after the noon FIX counts),
      compared with any 2 days over the same years. <strong>1× = a normal day.</strong> Faded bars are not clearly different from a normal day (by chance in more than 5% of random draws).
      "Stronger" = share of dates after which the peso gained. Click a row to see it day by day.</p>
    <svg class="mx-s-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Size of the peso's move around each type of date, compared with a normal day">${gridA}${barsA}</svg>
    <h3>${esc(s.label)}: day by day</h3>
    <p class="muted intro">Average size of the peso's daily move (up or down) from ${d0} trading days before to ${d0} after, as a multiple of a normal day. Day = the first trading day on or after the date; Banxico and the Fed announce after the noon FIX, so their effect shows on +1.</p>
    <div class="mx-s-btns" role="group" aria-label="Type of date">${order.map((k) => `<button class="mx-s-btn${k === mxdEv.sel ? " on" : ""}" data-mxd-ev="${k}" aria-pressed="${k === mxdEv.sel}">${esc(T[k].label)}</button>`).join("")}</div>
    <svg class="mx-s-svg" viewBox="0 0 ${W2} ${H2}" role="img" aria-label="Peso's daily move around ${esc(s.label)}, day by day">${gridB}${barsB}</svg>
    <div class="mxd-cols"><div><h3>Biggest moves around this type of date</h3><div class="table-scroll"><table><thead><tr><th>Date</th><th>Peso, 2 days</th><th></th></tr></thead><tbody>${big}</tbody></table></div></div>
      <div><h3>How to read it</h3><p class="muted">A date that moves the peso a lot on average can still pass quietly most times: one big surprise (the 2016 US election, March 2020) can lift the average.
        Overlapping news is not separated (for example, Mexico's inflation on 9 Nov 2016 came the day after the US election). Source of the dates: ${esc(s.source)}.${s.approx ? " *Legal deadline used; the actual day can differ." : ""}</p></div></div>
  </section>`;
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-mxd-ev]");
  if (!b || !ev.target.closest("#mxd-ev")) return;
  mxdEv.sel = b.dataset.mxdEv; mxdEvents();
});
