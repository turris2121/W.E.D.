"use strict";
/* Grid & energy transition tab (Industry): structure, control, reliability and transition of the 25 largest
   economies' power systems, with business opportunities. Status styles shared with Private banks.
   Data: data/grid.json (scripts/grid.py, reusing the Energy tab's power data). */

const gr = { d: null, by: {}, sel: "MEX", sort: { k: "rank", asc: true } };
const GR_ST = { ok: ["●", "OK"], watch: ["▲", "Watch"], concern: ["■", "Concern"], na: ["–", "No data"] };
const grN = (v, d = 0) => (v == null ? na : (+v).toFixed(d));
const grV = (x, d = 1) => (x == null ? na : (+x.value).toFixed(d));
const GR_OWN = { state: "State", "mostly state": "Mostly state", mixed: "Mixed", "mostly public": "Mostly public (regional)", "mostly private": "Mostly private" };
const GR_ACC = { open: "Open", limited: "Limited", restricted: "Restricted" };
const GR_COLS = [
  ["rank", "GDP rank", (c) => c.gdp_rank, (c) => "#" + c.gdp_rank],
  ["own", "Who controls supply", (c) => c.rules?.ownership, (c) => esc(GR_OWN[c.rules?.ownership] || "—")],
  ["acc", "Private builders", (c) => c.rules?.private_access, (c) => `<span class="acc acc-${esc(c.rules?.private_access || "")}">${esc(GR_ACC[c.rules?.private_access] || "—")}</span>`],
  ["clean", "Clean power %", (c) => c.clean_share, (c) => grN(c.clean_share)],
  ["coal", "Coal %", (c) => c.coal_share, (c) => grN(c.coal_share)],
  ["losses", "Grid losses %", (c) => c.losses?.value, (c) => grV(c.losses)],
  ["outages", "Firms with outages %", (c) => c.firms_outages?.value, (c) => grV(c.firms_outages, 0)],
  ["building", "GW under construction", (c) => c.construction_gw, (c) => grN(c.construction_gw)],
  ["flags", "Flags", (c) => c.light_counts.concern * 10 + c.light_counts.watch, (c) => `${c.light_counts.concern ? `<span class="st st-concern">■ ${c.light_counts.concern}</span> ` : ""}${c.light_counts.watch ? `<span class="st st-watch">▲ ${c.light_counts.watch}</span>` : ""}${!c.light_counts.concern && !c.light_counts.watch ? '<span class="st st-ok">● none</span>' : ""}`],
];

async function initGrid() {
  try { gr.d = await fetch("data/grid.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-grid").insertAdjacentHTML("afterbegin", '<div class="panel empty">Grid data not available yet.</div>'); return; }
  for (const c of gr.d.countries) gr.by[c.iso3] = c;
  const pane = document.getElementById("pane-grid");
  pane.addEventListener("click", (ev) => {
    const th = ev.target.closest("th[data-k]"), row = ev.target.closest("[data-gr]");
    if (th) { const k = th.dataset.k; gr.sort = { k, asc: gr.sort.k === k ? !gr.sort.asc : k === "rank" }; renderGrTable(); return; }
    if (row) { gr.sel = row.dataset.gr; setTabSub(gr.sel); renderGrTable(); renderGrDetail(); document.getElementById("gr-detail").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  const show = (sub) => { if (sub && gr.by[sub]) gr.sel = sub; renderGrTable(); renderGrDetail(); };
  if (tabState.active === "grid") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "grid") show(ev.detail.sub); });
}

function renderGrTable() {
  const { k, asc } = gr.sort, col = GR_COLS.find((c) => c[0] === k);
  const rows = gr.d.countries.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
    return asc ? r : -r;
  });
  document.getElementById("gr-table").innerHTML = `<table><thead><tr><th>Country</th>${GR_COLS.map(([key, l]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-gr="${esc(c.iso3)}" class="${c.iso3 === gr.sel ? "on" : ""}"><td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
      ${GR_COLS.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function renderGrDetail() {
  const c = gr.by[gr.sel], el = document.getElementById("gr-detail");
  if (!c || !el) return;
  const r = c.rules || {};
  const build = Object.entries(c.building || {}).sort((a, b) => b[1] - a[1]);
  const maxB = Math.max(...build.map((b) => b[1]), 1);
  el.innerHTML = `
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2>
      <div class="muted">${grN(c.generation_twh)} TWh generated in ${c.el_year || ""} · largest source: ${esc(c.top_source || "—")} · ${grN(c.intensity)} g CO₂ per kWh</div></div></div>
    <div class="cards">
      <div class="card wide"><h3>How the grid is built and who controls it</h3><p>${esc(r.structure || "—")}</p>${dl([
        ["Who controls supply", esc(GR_OWN[r.ownership] || "—")],
        ["Runs the system", esc(r.operator || "—")],
        ["Regulator", esc(r.regulator || "—")],
        ["Private builders", `<span class="acc acc-${esc(r.private_access || "")}">${esc(GR_ACC[r.private_access] || "—")}</span>`],
      ])}</div>
      <div class="card"><h3>Permits and new infrastructure</h3><p>${esc(r.permits || "—")}</p></div>
      <div class="card"><h3>Recent events and outages</h3><p>${esc(r.events || "—")}</p>
        ${r.sources ? `<p class="muted small">Sources: ${r.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">[${i + 1}]</a>`).join(" ")}</p>` : ""}</div>
    </div>
    <h3 style="margin-top:14px">Is the grid sustainable and reliable?</h3>
    <div class="lights">${c.lights.map((l) => `<div class="light st-b-${l.status}">
      <div class="lt-top"><span class="lt-l">${esc(l.label)}</span><span class="st st-${l.status}"><span aria-hidden="true">${GR_ST[l.status][0]}</span> ${GR_ST[l.status][1]}</span></div>
      <div class="lt-v">${l.value == null ? na : (+l.value).toFixed(l.value < 10 ? 1 : 0) + "%"} <span class="muted">${esc(l.unit)}</span></div><p>${esc(l.why)}</p></div>`).join("")}</div>
    <div class="two">
      <div><h3>What is being built now <span class="muted">(GW under construction, Global Energy Monitor)</span></h3>
        ${build.length ? `<div class="bars">${build.map(([k, v]) => `<div class="bar-row"><span class="bl">${esc(k)}</span>
          <span class="bt"><span class="bf ${/coal|oil|gas/i.test(k) ? "im" : "ex"}" style="width:${(100 * v) / maxB}%"></span></span><span class="bp">${v.toFixed(1)}</span><span class="bv">GW</span></div>`).join("")}</div>` : '<div class="empty">No large plants under construction in the tracker.</div>'}</div>
      <div><h3>Business opportunities</h3><ul class="reasons">${c.opportunities.map((o) => `<li class="r-up"><span aria-hidden="true">▲</span> ${esc(o)}</li>`).join("") || "<li>No specific gaps flagged by the rules.</li>"}</ul>
        <p class="caption">Derived from the indicators with fixed rules (e.g. high losses → grid upgrades; frequent outages → back-up and storage; lots of wind and solar → storage and interconnectors), plus the country notes. A starting point, not investment advice.</p></div>
    </div>`;
}
