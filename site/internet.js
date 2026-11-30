"use strict";
/* Internet tab (Industry): how people connect (mobile vs fixed, fibre vs copper vs cable vs satellite),
   how much data they use, regional gaps (Africa), and submarine cables. Reuses dbLines() from debt.js.
   Data: data/internet.json (scripts/internet.py). */

const it = { d: null, by: {}, sel: "NGA", sort: { k: "users", asc: false } };
const itV = (x, d = 0) => (x == null ? na : (+(typeof x === "object" ? x.value : x)).toFixed(d));
const IT_TECH = [["Fibre/LAN", "Fibre optic", "var(--p1)"], ["Cable", "Cable TV (coaxial)", "var(--p2)"], ["DSL", "Copper phone line (DSL)", "var(--p4)"],
  ["Fixed wireless access", "Fixed wireless / 5G home", "var(--p3)"], ["Satellite", "Satellite", "var(--p5)"], ["Other technologies", "Other", "var(--p7)"]];
const IT_COLS = [
  ["users", "Use the internet %", (c) => c.users?.value, (c) => itV(c.users)],
  ["mobile", "Mobile lines per 100", (c) => c.mobile?.value, (c) => itV(c.mobile)],
  ["fixed", "Fixed broadband per 100", (c) => c.fixed_bb?.value, (c) => itV(c.fixed_bb, 1)],
  ["fibre", "Fibre share of fixed lines %", (c) => c.fixed_tech?.["Fibre/LAN"], (c) => itV(c.fixed_tech?.["Fibre/LAN"])],
  ["gb", "Mobile data per line (GB/month)", (c) => c.mobile_gb_month?.value, (c) => itV(c.mobile_gb_month, 1)],
  ["g5", "5G lines per 100", (c) => c.g5_per100?.value, (c) => itV(c.g5_per100)],
  ["giga", "Gigabit plans %", (c) => c.gigabit_plans?.value, (c) => itV(c.gigabit_plans)],
  ["cables", "Submarine cables", (c) => c.cables?.in_service, (c) => (c.cables ? `${c.cables.in_service}${c.cables.planned ? ` <span class="muted">+${c.cables.planned}</span>` : ""}` : '<span class="muted">0 / landlocked</span>')],
];

async function initInternet() {
  try { it.d = await fetch("data/internet.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-internet").insertAdjacentHTML("afterbegin", '<div class="panel empty">Internet data not available yet.</div>'); return; }
  for (const c of it.d.countries) it.by[c.iso3] = c;
  const pane = document.getElementById("pane-internet");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), row = ev.target.closest("[data-it]");
    if (th) { const k = th.dataset.k; it.sort = { k, asc: it.sort.k === k ? !it.sort.asc : false }; renderItTable(); return; }
    if (row) { it.sel = row.dataset.it; setTabSub(it.sel); renderItTable(); renderItDetail(); document.getElementById("it-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && it.by[sub]) it.sel = sub; renderItRegions(); renderItTable(); renderItDetail(); };
  if (tabState.active === "internet") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "internet") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "internet") renderItDetail(); }, 150); });
}

function renderItRegions() {
  const rows = it.d.regions, max = Math.max(...rows.map((r) => Math.max(r.mobile?.value || 0, 100)));
  document.getElementById("it-regions").innerHTML = `<div class="it-reg">${rows.map((r) => `
    <div class="it-reg-row"><span class="bl">${esc(r.name)}</span>
      <span class="it-bars">
        <span class="it-b" title="Mobile subscriptions per 100 people"><span class="bf" style="width:${(100 * (r.mobile?.value || 0)) / max}%;background:var(--p2)"></span><span class="it-l">${itV(r.mobile)}</span></span>
        <span class="it-b" title="Fixed broadband subscriptions per 100 people"><span class="bf" style="width:${(100 * (r.fixed_bb?.value || 0)) / max}%;background:var(--p1)"></span><span class="it-l">${itV(r.fixed_bb, 1)}</span></span>
        <span class="it-b" title="% of people using the internet"><span class="bf" style="width:${(100 * (r.users?.value || 0)) / max}%;background:var(--p3)"></span><span class="it-l">${itV(r.users)}%</span></span>
      </span></div>`).join("")}</div>`;
}

function renderItTable() {
  const { k, asc } = it.sort, col = IT_COLS.find((c) => c[0] === k);
  const groups = ["Largest economies", "Africa"];
  document.getElementById("it-table").innerHTML = `<table><thead><tr><th>Country</th>${IT_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead><tbody>${groups.map((g) => {
      const rows = it.d.countries.filter((c) => c.group === g).sort((a, b) => {
        const va = col[2](a), vb = col[2](b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return asc ? va - vb : vb - va;
      });
      return `<tr class="grp"><td colspan="${IT_COLS.length + 1}">${esc(g)}</td></tr>` + rows.map((c) => `<tr data-it="${esc(c.iso3)}" class="${c.iso3 === it.sel ? "on" : ""}">
        <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>${IT_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("");
    }).join("")}</tbody></table>`;
}

function renderItDetail() {
  const c = it.by[it.sel], el = document.getElementById("it-detail");
  if (!c || !el) return;
  const tech = IT_TECH.filter(([k]) => c.fixed_tech?.[k] > 0.4);
  const ratio = c.mobile?.value && c.fixed_bb?.value ? c.mobile.value / Math.max(c.fixed_bb.value, 0.01) : null;
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
      <div class="muted">${ratio ? `${ratio >= 100 ? "Over 100" : Math.round(ratio)} mobile lines for every fixed broadband line` : ""}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">People using the internet</span><span class="v">${itV(c.users)}% <span class="muted">${c.users?.year || ""}</span></span></div>
      <div><span class="l">Mobile subscriptions</span><span class="v">${itV(c.mobile)} <span class="muted">per 100 people</span></span></div>
      <div><span class="l">Fixed broadband lines</span><span class="v">${itV(c.fixed_bb, 1)} <span class="muted">per 100 people</span></span></div>
      <div><span class="l">Mobile data used</span><span class="v">${c.mobile_gb_month ? itV(c.mobile_gb_month, 1) + " GB" : na} <span class="muted">${c.mobile_gb_month ? "per line per month" : "OECD members only"}</span></span></div>
      <div><span class="l">5G subscriptions</span><span class="v">${c.g5_per100 ? itV(c.g5_per100) + " per 100" : na}</span></div>
      <div><span class="l">Secure web servers</span><span class="v">${c.servers ? compact.format(c.servers.value) : na} <span class="muted">per million people</span></span></div>
    </div>
    <div class="two">
      <div><h3>How fixed lines connect <span class="muted">(% of fixed broadband, OECD)</span></h3>
        ${tech.length ? `<div class="stack big">${tech.map(([k, n, col]) => `<span class="seg" style="width:${c.fixed_tech[k]}%;background:${col}" title="${esc(n)} ${c.fixed_tech[k].toFixed(0)}%"></span>`).join("")}</div>
          <div class="legend" style="margin-top:6px">${tech.map(([k, n, col]) => `<span><span class="sw" style="background:${col}"></span>${esc(n)} ${c.fixed_tech[k].toFixed(0)}%</span>`).join("")}</div>`
          : `<p class="muted">The OECD's technology split covers its member countries only.${c.fixed_bb?.value < 2 ? " With fewer than 2 fixed lines per 100 people, almost everyone who is online here connects through a mobile phone network." : ""}</p>`}
        <h3 style="margin-top:14px">Submarine cables landing here</h3>
        ${c.cables ? `<p>${c.cables.in_service} in service${c.cables.recent ? ` (${c.cables.recent} opened in the last five years)` : ""}${c.cables.planned ? `, ${c.cables.planned} planned` : ""}.</p>
          <ul class="cable-list">${c.cables.names.map(([n, y, p]) => `<li>${esc(n)} <span class="muted">${p ? "planned" : ""} ${y || ""}</span></li>`).join("")}</ul>`
          : '<p class="muted">No submarine cable lands here: international traffic travels overland through neighbouring countries.</p>'}</div>
      <div><h3>Internet users and fixed lines over time</h3>
        <div class="legend"><span><span class="sw" style="background:var(--p3)"></span>% using the internet</span><span><span class="sw" style="background:var(--p1)"></span>Fixed broadband per 100</span></div>
        <div class="chart" id="it-chart"></div></div>
    </div>`;
  if (typeof dbLines === "function") dbLines(document.getElementById("it-chart"), [
    { name: "Internet users %", color: "var(--p3)", pts: c.users_series }, { name: "Fixed per 100", color: "var(--p1)", pts: c.fixed_series },
  ], { yFmt: (v) => v.toFixed(0), zero: true });
}
