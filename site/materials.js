"use strict";
/* Key materials tab: concentration of world production of critical minerals and farm products,
   small economies with giant shares, and a per-country lookup.
   Data: data/materials.json (scripts/materials.py). */

const mt = { d: null, filter: "all", sel: null, country: "" };
const MT_NAMES = { "People's Republic of China": "China", "Democratic Republic of the Congo": "DR Congo", "Ivory Coast": "Côte d'Ivoire" };
const mtName = (n) => MT_NAMES[n] || n;
const mtT = (v) => (v >= 1e6 ? (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + "M t" : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e5 ? 0 : 1) + "k t" : Math.round(v) + " t");

async function initMaterials() {
  try { mt.d = await fetch("data/materials.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-materials").insertAdjacentHTML("afterbegin", '<div class="panel empty">Materials data not available yet.</div>'); return; }
  mt.sel = mt.d.items.slice().sort((a, b) => b.top_share - a.top_share)[0]?.id;
  const pane = document.getElementById("pane-materials");
  pane.addEventListener("click", (ev) => {
    const f = ev.target.closest("[data-mtf]"), it = ev.target.closest("[data-mt]"), cc = ev.target.closest("[data-mtc]");
    if (f) { mt.filter = f.dataset.mtf; renderMtGrid(); }
    if (it) { mt.sel = it.dataset.mt; renderMtGrid(); renderMtDetail(); document.getElementById("mt-detail").scrollIntoView({ behavior: "smooth", block: "nearest" }); }
    if (cc) { mt.country = cc.dataset.mtc; document.getElementById("mt-country-sel").value = mt.country; renderMtCountry(); setTabSub(mt.country); }
  });
  const sel = document.getElementById("mt-country-sel");
  const names = Object.keys(mt.d.by_country).map((iso) => [iso, mtName((typeof state !== "undefined" && state.countries.find((c) => c.iso3 === iso)?.name) || iso)]).sort((a, b) => a[1].localeCompare(b[1]));
  sel.innerHTML = '<option value="">Choose a country…</option>' + names.map(([iso, n]) => `<option value="${esc(iso)}">${esc(n)}</option>`).join("");
  sel.addEventListener("change", () => { mt.country = sel.value; setTabSub(mt.country); renderMtCountry(); });
  const show = (sub) => { if (sub && mt.d.by_country[sub]) { mt.country = sub; sel.value = sub; } renderMtSmall(); renderMtGrid(); renderMtDetail(); renderMtCountry(); };
  if (tabState.active === "materials") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "materials") show(ev.detail.sub); });
}

function renderMtSmall() {
  document.getElementById("mt-small").innerHTML = mt.d.small_giants.slice(0, 12).map((s) => `
    <button class="giant" data-mtc="${esc(s.iso3)}">
      <span class="g-flag">${esc(s.flag || "")}</span>
      <span class="g-body"><span class="g-share">${s.share.toFixed(0)}%</span> of the world's <strong>${esc(s.item.toLowerCase())}</strong>
        <span class="g-who">${esc(mtName(s.name))} · ${s.gdp_share < 0.01 ? "<0.01" : s.gdp_share.toFixed(2)}% of world GDP</span></span>
    </button>`).join("");
}

function renderMtGrid() {
  document.querySelectorAll("#mt-filter button").forEach((b) => b.classList.toggle("on", b.dataset.mtf === mt.filter));
  const items = mt.d.items.filter((i) => mt.filter === "all" || i.kind === mt.filter).sort((a, b) => b.top_share - a.top_share);
  document.getElementById("mt-grid").innerHTML = items.map((i) => {
    const segs = i.top.slice(0, 3);
    const other = Math.max(0, 100 - segs.reduce((a, t) => a + t.share, 0));
    return `<button class="mt-card${i.id === mt.sel ? " on" : ""}" data-mt="${esc(i.id)}">
      <span class="mt-top"><span class="mt-l">${esc(i.label)}</span><span class="badge">${i.kind === "crop" ? "farm" : esc(i.stage)}</span></span>
      <span class="mt-lead">${esc(segs[0].flag || "")} ${esc(mtName(segs[0].name))} <strong>${segs[0].share.toFixed(0)}%</strong></span>
      <span class="stack">${segs.map((t, k) => `<span class="seg" style="width:${t.share}%;background:var(--p${k + 1})"></span>`).join("")}<span class="seg" style="width:${other}%;background:var(--p7)"></span></span>
      <span class="mt-use">${esc(i.note || "")}</span></button>`;
  }).join("");
}

function renderMtDetail() {
  const i = mt.d.items.find((x) => x.id === mt.sel), el = document.getElementById("mt-detail");
  if (!i || !el) return;
  const conc = i.hhi >= 5000 ? "Extremely concentrated" : i.hhi >= 2500 ? "Highly concentrated" : i.hhi >= 1500 ? "Moderately concentrated" : "Spread out";
  el.innerHTML = `<div class="panel-head"><h2>${esc(i.label)} <span class="muted">(${i.kind === "crop" ? "farm production" : esc(i.stage) + " production"}, ${i.year})</span></h2>
      <span class="muted">${esc(i.note || "")}</span></div>
    <div class="bd-stats">
      <div><span class="l">World production</span><span class="v">${mtT(i.world_tonnes)}</span></div>
      <div><span class="l">Producing countries</span><span class="v">${i.producers}</span></div>
      <div><span class="l">Top 3 share</span><span class="v">${i.top3_share.toFixed(0)}%</span></div>
      <div><span class="l">Concentration (HHI)</span><span class="v">${i.hhi.toLocaleString("en")} <span class="muted">${conc}</span></span></div>
    </div>
    <div class="bars">${i.top.map((t, k) => `<button class="bar-row usp" data-mtc="${esc(t.iso3)}">
      <span class="bl"><span class="flag">${esc(t.flag || "")}</span> ${esc(mtName(t.name))}</span>
      <span class="bt"><span class="bf" style="width:${t.share}%;background:var(--p${Math.min(k + 1, 6)})"></span></span>
      <span class="bp">${t.share.toFixed(1)}%</span><span class="bv">${mtT(t.tonnes)}</span></button>`).join("")}</div>
    <p class="caption">HHI = sum of squared market shares (0–10,000). Above 2,500 competition authorities call a market highly concentrated; a single supplier's strike, export ban or war then moves world prices.</p>`;
}

function renderMtCountry() {
  const el = document.getElementById("mt-country");
  const rows = (mt.d.by_country[mt.country] || []).slice().sort((a, b) => a.rank - b.rank || b.share - a.share);
  if (!mt.country) { el.innerHTML = '<p class="muted">Pick a country to see the materials where it is among the world\'s top five producers.</p>'; return; }
  el.innerHTML = rows.length ? `<div class="bars">${rows.map((r) => `<div class="bar-row">
      <span class="bl">#${r.rank} ${esc(r.item)} <span class="badge">${r.kind === "crop" ? "farm" : "mineral"}</span></span>
      <span class="bt"><span class="bf ex" style="width:${r.share}%"></span></span>
      <span class="bp">${r.share.toFixed(1)}%</span><span class="bv">${r.year}</span></div>`).join("")}</div>`
    : '<p class="muted">Not among the top five producers of any material tracked here.</p>';
}
