"use strict";
/* Energy tab: raw-material prices, electricity mix and capacity, power-plant pipeline,
   primary-energy mix and fossil-fuel self-sufficiency. Data: site/data/power.json + power/<ISO3>.json.
   Uses esc, fmtDate, state, cssVar, legend, lineChart (banks.js), setTabSub (tabs.js). */

const pwState = { data: null, cache: {}, sel: null, sort: { k: "rank", asc: true } };

// One colour per source, used in every chart and table of this tab.
const PW_COLORS = {
  Coal: "var(--en-coal)", Gas: "var(--en-gas)", Oil: "var(--en-oil)", "Other fossil": "var(--en-ofossil)", Nuclear: "var(--en-nuclear)",
  Hydro: "var(--en-hydro)", Wind: "var(--en-wind)", Solar: "var(--en-solar)", Bioenergy: "var(--en-bio)",
  "Other renewables": "var(--en-other)",
  // GEM technology names / primary-energy keys
  "Oil and gas": "var(--en-gas)", "Utility-scale solar": "var(--en-solar)", Hydropower: "var(--en-hydro)",
  Geothermal: "var(--en-other)", oil: "var(--en-oil)", gas: "var(--en-gas)", coal: "var(--en-coal)",
  nuclear: "var(--en-nuclear)", hydro: "var(--en-hydro)", wind: "var(--en-wind)", solar: "var(--en-solar)",
  biofuel: "var(--en-bio)", other_renewables: "var(--en-other)",
};
const PW_LABEL = { oil: "Oil", gas: "Gas", coal: "Coal", nuclear: "Nuclear", hydro: "Hydro", wind: "Wind", solar: "Solar",
  biofuel: "Biofuels", other_renewables: "Other renewables" };
// Ember source -> GEM technology (for "under construction" next to today's capacity)
const PW_GEM = { Coal: "Coal", Gas: "Oil and gas", Oil: null, "Other fossil": null, Nuclear: "Nuclear", Hydro: "Hydropower",
  Wind: "Wind", Solar: "Utility-scale solar", Bioenergy: "Bioenergy", "Other renewables": "Geothermal" };
const PW_TECH_LABEL = { "Oil and gas": "Gas & oil plants (mostly gas)" };
const pwTech = (t) => PW_TECH_LABEL[t] || t;
const pwPct = (v, d = 0) => (v == null ? "—" : `${(+v).toFixed(d)}%`);
const pwNum = (v, d = 1) => (v == null ? "—" : (+v).toLocaleString("en", { maximumFractionDigits: d }));
const pwChg = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(0)}%`);

async function initPower() {
  try {
    pwState.data = await fetch("data/power.json", { cache: "no-cache" }).then((r) => r.json());
  } catch {
    document.getElementById("pw-detail").innerHTML = `<div class="panel empty">Energy data not available yet.</div>`;
    return;
  }
  const d = pwState.data, C = d.countries;
  C.forEach((c, i) => { c._rank = c.gdp_rank || 900 + i; });
  renderPowerPrices();
  document.getElementById("pw-asof").textContent =
    `Electricity ${Math.max(...C.map((c) => c.el_year || 0))} (Ember) · pipeline ${d.gem_compiled || ""} (Global Energy Monitor)`;
  const sel = document.getElementById("pw-country");
  sel.innerHTML = C.slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `<option value="${esc(c.iso3)}">${esc((c.flag || "") + " " + c.name)}</option>`).join("");
  sel.addEventListener("change", () => selectPower(sel.value, false));
  const regions = [...new Set(C.map((c) => c.region).filter(Boolean))].sort();
  document.getElementById("pw-region").insertAdjacentHTML("beforeend", regions.map((r) => `<option>${esc(r)}</option>`).join(""));
  ["pw-q", "pw-region"].forEach((id) => document.getElementById(id).addEventListener("input", renderPowerTable));
  document.querySelectorAll("#pw-tbl th").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.k;
    pwState.sort = { k, asc: pwState.sort.k === k ? !pwState.sort.asc : ["name", "top_source", "top_construction"].includes(k) };
    renderPowerTable();
  }));
  document.querySelector("#pw-tbl tbody").addEventListener("click", (ev) => {
    const tr = ev.target.closest("tr[data-iso]");
    if (tr) selectPower(tr.dataset.iso, true);
  });
  renderPowerTable();
  const [tab, sub] = location.hash.slice(1).split("/");
  selectPower(tab === "energy" && C.some((c) => c.iso3 === sub) ? sub : C[0].iso3, false);
  document.addEventListener("tabshow", (ev) => {
    if (ev.detail.name !== "energy") return;
    if (ev.detail.sub && ev.detail.sub !== pwState.sel && C.some((c) => c.iso3 === ev.detail.sub)) selectPower(ev.detail.sub, false);
    renderPowerCharts(); // charts measure nothing, but redraw keeps theme colours current
  });
}

// ------------------------------------------------------------------ prices
function renderPowerPrices() {
  const P = pwState.data.prices;
  if (!P.length) { document.getElementById("pw-price-cards").innerHTML = `<p class="muted">Price data not available.</p>`; return; }
  const last = P.map((p) => p.period).sort().pop();
  document.getElementById("pw-prices-asof").textContent = `Monthly averages to ${fmtDate(last)} · World Bank Pink Sheet`;
  document.getElementById("pw-price-cards").innerHTML = P.map((p) => `
    <div class="pw-pc">
      <span class="pw-pc-l">${esc(p.label)}</span>
      <span class="pw-pc-v">$${pwNum(p.value, p.value < 10 ? 2 : 1)} <span class="muted">${esc(p.unit.replace("$/", "per "))}</span></span>
      <span class="pw-pc-c"><span class="${p.change_12m > 15 ? "up" : p.change_12m < -15 ? "down" : ""}">${pwChg(p.change_12m)}</span> in 12 mo · ${pwChg(p.change_1m)} in 1 mo</span>
      ${p.eia_projection_12m != null ? `<span class="pw-pc-c muted">EIA projects ${pwChg(p.eia_projection_12m)} by ${fmtDate(p.eia_projection_until)}</span>` : ""}
    </div>`).join("");
  const brent = P.find((p) => p.key === "brent"), wti = P.find((p) => p.key === "wti");
  const note = document.getElementById("pw-price-note");
  if (brent && wti && brent.period === wti.period && brent.value - wti.value > 10) {
    note.innerHTML = `<p class="pw-note">⚠ Brent is <strong>$${(brent.value - wti.value).toFixed(0)}</strong> above WTI (usually $3–6): a sign of a supply problem
      hitting seaborne oil for Europe, Africa and Asia more than the US market. Figures are the World Bank's monthly averages as published (${esc(pwState.data.prices_updated || "")}).</p>`;
  }
  renderPowerCharts();
}

function renderPowerCharts() {
  const P = pwState.data?.prices || [];
  const c = [cssVar("--fd1"), cssVar("--fd2"), cssVar("--fd3")];
  const groups = [["Oil", "ch-pw-oil", "lg-pw-oil", (v) => "$" + v.toFixed(0)],
                  ["Gas", "ch-pw-gas", "lg-pw-gas", (v) => "$" + v.toFixed(v < 10 ? 1 : 0)],
                  ["Coal", "ch-pw-coal", "lg-pw-coal", (v) => "$" + v.toFixed(0)]];
  for (const [g, chart, lg, fmt] of groups) {
    const ser = P.filter((p) => p.group === g).map((p, i) => ({ name: p.label, color: c[i % 3], points: p.history.slice(-36) }));
    if (!ser.length || !document.getElementById(chart)) continue;
    legend(lg, ser.map((s) => [s.name, s.color]));
    lineChart(chart, ser, { yFmt: fmt });
  }
}

// ------------------------------------------------------------------ country
async function selectPower(iso3, scroll) {
  pwState.sel = iso3;
  document.getElementById("pw-country").value = iso3;
  if (typeof setTabSub === "function" && !document.getElementById("pane-energy").hidden) setTabSub(iso3);
  const box = document.getElementById("pw-detail");
  if (!pwState.cache[iso3]) {
    box.innerHTML = `<div class="panel empty">Loading…</div>`;
    try {
      pwState.cache[iso3] = await fetch(`data/power/${iso3}.json`, { cache: "no-cache" }).then((r) => r.json());
    } catch {
      box.innerHTML = `<div class="panel empty">No energy data for this country.</div>`;
      return;
    }
  }
  if (pwState.sel !== iso3) return;
  renderPowerDetail(pwState.cache[iso3]);
  if (scroll) box.scrollIntoView({ behavior: "smooth", block: "start" });
}

function stackBar(parts, label) {
  const shown = parts.filter((p) => p.share > 0.2);
  return `<div class="pw-stack-row"><span class="pw-stack-l">${esc(label)}</span>
    <div class="fd-stack pw-stack" role="img" aria-label="${esc(label)}: ${esc(shown.map((p) => `${p.name} ${p.share.toFixed(0)}%`).join(", "))}">
      ${shown.map((p) => `<span class="fd-seg" style="flex:${p.share};background:${p.color}" title="${esc(p.name)}: ${p.share.toFixed(1)}%">${p.share >= 8 ? p.share.toFixed(0) + "%" : ""}</span>`).join("")}
    </div></div>`;
}

function renderPowerDetail(c) {
  const el = c.electricity, pr = c.primary, pp = c.pipeline;
  const box = document.getElementById("pw-detail");
  let html = `<section class="panel">
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">${esc(c.region || "")}</div></div></div>
    <div class="bd-stats">
      <div><span class="l">Electricity generated${el ? ` (${el.year})` : ""}</span><span class="v">${el ? pwNum(el.generation_twh, 0) + " TWh" : "—"}
        ${el && el.net_imports_twh ? `<span class="muted">${el.net_imports_twh > 0 ? "imports" : "exports"} ${pwNum(Math.abs(el.net_imports_twh), 0)} TWh</span>` : ""}</span></div>
      <div><span class="l">Clean power (nuclear + renewables)</span><span class="v">${el ? pwPct(el.clean_share) : "—"}
        ${el && el.clean_share_10y != null ? `<span class="muted">${pwPct(el.clean_share_10y)} 10 yrs ago</span>` : ""}</span></div>
      <div><span class="l">Emissions per kWh</span><span class="v">${el && el.intensity != null ? Math.round(el.intensity) + " g" : "—"}
        ${el && el.intensity_10y != null ? `<span class="muted">${Math.round(el.intensity_10y)} g 10 yrs ago</span>` : ""}</span></div>
      <div><span class="l">Fossil fuels in all energy use${pr ? ` (${pr.year})` : ""}</span><span class="v">${pr ? pwPct(pr.fossil_share) : "—"}</span></div>
    </div></section>`;

  if (el) {
    const now = el.mix.map((m) => ({ name: m.source, share: m.share, color: PW_COLORS[m.source] }));
    const then = el.mix.filter((m) => m.share_10y != null).map((m) => ({ name: m.source, share: m.share_10y, color: PW_COLORS[m.source] }));
    html += `<section class="panel">
      <div class="panel-head"><h2>How it makes electricity</h2><span class="muted">share of generation</span></div>
      ${stackBar(now, String(el.year))}
      ${then.length ? stackBar(then, String(el.year - 10)) : ""}
      <div class="legend fd-legend">${el.mix.filter((m) => m.share > 0 || (m.share_10y || 0) > 0).map((m) =>
        `<span><span class="sw" style="background:${PW_COLORS[m.source]}"></span>${esc(m.source)} <strong>${pwPct(m.share)}</strong></span>`).join("")}</div>
      <div class="table-scroll"><table class="fd-foods">
        <thead><tr><th>Source</th><th class="num">Generation (TWh)</th><th class="num">Share</th><th class="num">10 yrs ago</th>
          <th class="num">Capacity (GW)</th><th class="num">Added in 5 yrs</th><th class="num">Under construction</th></tr></thead>
        <tbody>${el.mix.filter((m) => m.twh || m.gw).map((m) => {
          const gem = PW_GEM[m.source];
          const uc = pp && gem ? pp.gw.construction[gem] : null;
          return `<tr><td><span class="sw" style="background:${PW_COLORS[m.source]}"></span>${esc(m.source)}${m.note ? `<br><span class="muted small">${esc(m.note)}</span>` : ""}</td>
            <td class="num">${pwNum(m.twh)}</td><td class="num">${pwPct(m.share, 1)}</td><td class="num">${pwPct(m.share_10y, 1)}</td>
            <td class="num">${pwNum(m.gw)}</td>
            <td class="num">${m.gw_added_5y != null ? (m.gw_added_5y > 0 ? "+" : "") + pwNum(m.gw_added_5y) + " GW" : "—"}</td>
            <td class="num">${uc ? pwNum(uc) + " GW" + (m.source === "Gas" ? " <span class='muted'>(gas + oil plants)</span>" : "") : "—"}</td></tr>`;
        }).join("")}</tbody></table></div>
    </section>`;
  }

  if (pp) {
    const techs = pp.technologies.filter((t) => pp.gw.construction[t] + pp.gw.pre_construction[t] + pp.gw.announced[t] > 0.05);
    const max = Math.max(...techs.map((t) => pp.gw.construction[t] + pp.gw.pre_construction[t] + pp.gw.announced[t]), 1);
    html += `<section class="panel">
      <div class="panel-head"><h2>What it is building: power-plant pipeline</h2><span class="muted">gigawatts · Global Energy Monitor, ${esc(pp.compiled || "")}</span></div>
      <p>${pp.construction_gw ? `<strong>${pwNum(pp.construction_gw)} GW</strong> under construction, equal to <strong>${pwPct(pp.construction_vs_operating_pct)}</strong> of today's ${pwNum(pp.operating_gw, 0)} GW of large plants
        (${pwPct(pp.construction_fossil_share)} of it coal, oil or gas); another ${pwNum(pp.pre_construction_gw)} GW in pre-construction and ${pwNum(pp.announced_gw)} GW announced.`
        : `No large plants under construction in GEM's data; ${pwNum(pp.pre_construction_gw)} GW in pre-construction and ${pwNum(pp.announced_gw)} GW announced.`}</p>
      ${techs.length ? `<div class="pw-pipe">${techs.sort((a, b) => (pp.gw.construction[b] - pp.gw.construction[a])).map((t) => {
        const cn = pp.gw.construction[t], pc = pp.gw.pre_construction[t], an = pp.gw.announced[t];
        return `<div class="pw-pipe-row"><span class="pw-pipe-l"><span class="sw" style="background:${PW_COLORS[t]}"></span>${esc(pwTech(t))}</span>
          <span class="pw-pipe-bar" role="img" aria-label="${esc(t)}: ${cn.toFixed(1)} GW under construction, ${pc.toFixed(1)} pre-construction, ${an.toFixed(1)} announced">
            <span class="cn" style="width:${(100 * cn) / max}%;background:${PW_COLORS[t]}"></span><span class="pc" style="width:${(100 * pc) / max}%"></span><span class="an" style="width:${(100 * an) / max}%"></span></span>
          <span class="pw-pipe-v">${pwNum(cn)} <span class="muted">/ ${pwNum(pc)} / ${pwNum(an)}</span></span></div>`;
      }).join("")}</div>
      <div class="legend"><span><span class="sw" style="background:var(--text-2)"></span>Under construction</span><span><span class="sw pw-sw-pc"></span>Pre-construction</span><span><span class="sw pw-sw-an"></span>Announced</span></div>` : ""}
      ${techs.includes("Oil and gas") ? `<p class="muted small">Global Energy Monitor reports gas- and oil-fired plants together and does not split them by country.${
        pwState.data.gas_tech ? ` Worldwide, ${pwState.data.gas_tech.cc_gt_share}% of the ${pwState.data.gas_tech.construction_gw} GW of such plants under construction are combined-cycle or gas-turbine plants, which mainly burn natural gas (GEM, ${esc(pwState.data.gas_tech.updated || "")}).` : ""}
        Oil-fired power is mostly diesel and fuel-oil plants on islands and in some oil producers.</p>` : ""}
    </section>`;
  }

  if (pr) {
    const parts = Object.entries(pr.shares).filter(([, v]) => v != null).map(([k, v]) => ({ name: PW_LABEL[k], share: v, color: PW_COLORS[k] }));
    const ss = pr.self_sufficiency || {};
    const ssCard = (f, label) => {
      const s = ss[f];
      if (!s) return `<div><span class="l">${label}</span><span class="v">—</span></div>`;
      const txt = s.ratio >= 100 ? `produces ${pwPct(s.ratio)} of what it uses (net exporter)` :
        s.ratio < 1 ? "almost all imported" : `imports about ${pwPct(100 - s.ratio)} of what it uses`;
      return `<div><span class="l">${label} (${s.year})</span><span class="v">${pwPct(s.ratio)} <span class="muted">${txt}</span></span></div>`;
    };
    html += `<section class="panel">
      <div class="panel-head"><h2>All energy use (transport, heating, industry, power)</h2><span class="muted">${pr.year} · ${pwNum(pr.consumption_twh, 0)} TWh · ${pwNum(pr.per_capita_kwh, 0)} kWh per person</span></div>
      ${stackBar(parts, "Mix")}
      <div class="legend fd-legend">${parts.filter((p) => p.share > 0).map((p) => `<span><span class="sw" style="background:${p.color}"></span>${esc(p.name)} <strong>${pwPct(p.share)}</strong></span>`).join("")}</div>
      <h3>Fossil fuels: produced at home or imported?</h3>
      <div class="bd-stats">${ssCard("oil", "Oil")}${ssCard("gas", "Gas")}${ssCard("coal", "Coal")}</div>
    </section>`;
  }
  const ou = c.oil_use;
  if (ou) {
    const max = Math.max(...ou.categories.map((x) => Math.max(x.share, ou.eu27_shares?.[x.key] || 0)), 1);
    const transport = ou.categories.filter((x) => ["cars", "diesel", "road", "aviation", "shipping", "rail", "other_transport"].includes(x.key))
      .reduce((s, x) => s + x.share, 0);
    const power = ou.categories.find((x) => x.key === "power");
    html += `<section class="panel">
      <div class="panel-head"><h2>What oil is used for</h2><span class="muted">${ou.year} · about ${(ou.total_kbd / 1000).toFixed(ou.total_kbd >= 1000 ? 1 : 2)} million barrels a day · ${esc(ou.source)}</span></div>
      <p><strong>${pwPct(transport)}</strong> goes to transport; power plants use only <strong>${pwPct(power ? power.share : 0, 1)}</strong>.
        ${ou.eu27_shares ? `The marker <span class="pw-eu-mark" aria-hidden="true"></span> shows the EU-27 average for comparison.` : ""}</p>
      <div class="pw-oil">${ou.categories.map((x) => {
        const eu = ou.eu27_shares?.[x.key];
        return `<div class="pw-oil-row">
          <span class="pw-oil-l">${esc(x.label)}${x.note ? `<br><span class="muted small">${esc(x.note)}</span>` : ""}</span>
          <span class="pw-oil-track" role="img" aria-label="${esc(x.label)}: ${x.share.toFixed(1)}%${eu != null ? `, EU-27 ${eu.toFixed(1)}%` : ""}">
            <span class="pw-oil-bar" style="width:${(100 * x.share) / max}%"></span>
            ${eu != null ? `<span class="pw-oil-eu" style="left:${(100 * eu) / max}%" title="EU-27: ${eu.toFixed(1)}%"></span>` : ""}</span>
          <span class="pw-oil-v"><strong>${pwPct(x.share, 1)}</strong> <span class="muted">${pwNum(x.kbd, 0)} k bbl/day${eu != null ? ` · EU ${pwPct(eu, 0)}` : ""}</span></span>
        </div>`;
      }).join("")}</div>
      <p class="muted small">${esc(ou.notes)}</p>
    </section>`;
  }
  box.innerHTML = html;
}

// ------------------------------------------------------------------ table
function pwVal(c, k) { return k === "rank" ? c._rank : c[k]; }

function renderPowerTable() {
  const q = document.getElementById("pw-q").value.trim().toLowerCase();
  const reg = document.getElementById("pw-region").value;
  const { k, asc } = pwState.sort;
  const rows = pwState.data.countries.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!reg || c.region === reg))
    .sort((a, b) => {
      const va = pwVal(a, k), vb = pwVal(b, k);
      if (va == null) return 1;
      if (vb == null) return -1;
      const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
      return asc ? r : -r;
    });
  document.querySelectorAll("#pw-tbl th").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.k === k);
    th.classList.toggle("asc", th.dataset.k === k && asc);
  });
  document.getElementById("pw-count").textContent = `${rows.length} of ${pwState.data.countries.length} countries`;
  document.querySelector("#pw-tbl tbody").innerHTML = rows.map((c) => `<tr data-iso="${esc(c.iso3)}">
    <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
    <td class="num">${pwNum(c.generation_twh, 0)}</td>
    <td>${c.top_source ? `<span class="sw" style="background:${PW_COLORS[c.top_source]}"></span>${esc(c.top_source)} <span class="muted">${pwPct(c.top_source_share)}</span>` : "—"}</td>
    <td class="num">${pwPct(c.clean_share)}</td>
    <td class="num">${pwPct(c.wind_solar_share)}</td>
    <td class="num">${pwPct(c.coal_share)}</td>
    <td class="num">${c.intensity != null ? Math.round(c.intensity) : "—"}</td>
    <td class="num">${pwPct(c.fossil_share_energy)}</td>
    <td class="num">${pwPct(c.oil_self)}</td>
    <td class="num">${pwPct(c.gas_self)}</td>
    <td class="num">${c.construction_gw ? pwNum(c.construction_gw) : "—"}</td>
    <td>${c.top_construction ? `<span class="sw" style="background:${PW_COLORS[c.top_construction]}"></span>${esc(pwTech(c.top_construction))}` : "—"}</td>
  </tr>`).join("");
}
