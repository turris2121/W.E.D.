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
    </div>`;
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
  if (document.readyState === "complete") first(); else addEventListener("load", first);
})();
