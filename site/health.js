"use strict";
/* Health tab: outcomes, causes of death, health system, who pays, risk factors (WHO).
   Data: site/data/health.json + health/<ISO3>.json. Uses esc, state, cssVar, legend, setTabSub, d3. */

const hlState = { data: null, cache: {}, sel: null, sort: { k: "rank", asc: true } };
const HL_GROUPS = [["Chronic diseases", "var(--fd1)"], ["Infections, maternal & nutrition", "var(--fd2)"], ["Injuries", "var(--fd4)"]];

function hlFmt(key, v) {
  if (v == null) return "—";
  const m = hlState.data.meta[key];
  const n = (+v).toLocaleString("en", { maximumFractionDigits: m.decimals, minimumFractionDigits: m.decimals });
  if (m.unit === "US$") return "$" + n;
  if (m.unit.startsWith("%")) return n + "%";
  if (m.unit === "years") return n + " yrs";
  return n;
}

// "better than world" / "worse than world" (direction depends on the indicator)
function hlCompare(key, v) {
  const w = hlState.data.world[key]?.value;
  const m = hlState.data.meta[key];
  if (v == null || w == null) return "";
  if (m.better === "neutral") return `<span class="cmp same">world ${hlFmt(key, w)}</span>`;
  const diff = v - w;
  if (Math.abs(diff) < Math.abs(w) * 0.03) return `<span class="cmp same">≈ world ${hlFmt(key, w)}</span>`;
  const good = m.better === "higher" ? diff > 0 : diff < 0;
  return `<span class="cmp ${good ? "good" : "bad"}"><span aria-hidden="true">${good ? "▲" : "▼"}</span> ${good ? "better" : "worse"} than world ${hlFmt(key, w)}</span>`;
}

function hlMetric(c, key, extra = "") {
  const x = c.values[key];
  const m = hlState.data.meta[key];
  return `<div class="hl-m"><span class="l">${esc(m.label)}${x ? ` <span class="muted">(${x.year})</span>` : ""}</span>
    <span class="v">${x ? hlFmt(key, x.value) : "—"}</span>
    ${x ? hlCompare(key, x.value) : `<span class="muted small">no data</span>`}${extra}</div>`;
}

async function initHealth() {
  try {
    hlState.data = await fetch("data/health.json", { cache: "no-cache" }).then((r) => r.json());
  } catch {
    document.getElementById("hl-detail").innerHTML = `<div class="panel empty">Health data not available yet.</div>`;
    return;
  }
  const C = hlState.data.countries;
  C.forEach((c, i) => { c._rank = c.gdp_rank || 900 + i; });
  const le = hlState.data.world.life_exp;
  document.getElementById("hl-asof").textContent =
    `World life expectancy ${le.value?.toFixed(1)} years (${le.year}) · causes of death ${hlState.data.causes_year} · source: WHO`;
  const sel = document.getElementById("hl-country");
  sel.innerHTML = C.slice().sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `<option value="${esc(c.iso3)}">${esc((c.flag || "") + " " + c.name)}</option>`).join("");
  sel.addEventListener("change", () => selectHealth(sel.value, false));
  const regions = [...new Set(C.map((c) => c.region).filter(Boolean))].sort();
  document.getElementById("hl-region").insertAdjacentHTML("beforeend", regions.map((r) => `<option>${esc(r)}</option>`).join(""));
  ["hl-q", "hl-region"].forEach((id) => document.getElementById(id).addEventListener("input", renderHealthTable));
  document.querySelectorAll("#hl-tbl th").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.k;
    hlState.sort = { k, asc: hlState.sort.k === k ? !hlState.sort.asc : ["name", "top_cause"].includes(k) };
    renderHealthTable();
  }));
  document.querySelector("#hl-tbl tbody").addEventListener("click", (ev) => {
    const tr = ev.target.closest("tr[data-iso]");
    if (tr) selectHealth(tr.dataset.iso, true);
  });
  renderHealthTable();
  const [tab, sub] = location.hash.slice(1).split("/");
  selectHealth(tab === "health" && C.some((c) => c.iso3 === sub) ? sub : C[0].iso3, false);
  document.addEventListener("tabshow", (ev) => {
    if (ev.detail.name !== "health") return;
    if (ev.detail.sub && ev.detail.sub !== hlState.sel && C.some((c) => c.iso3 === ev.detail.sub)) selectHealth(ev.detail.sub, false);
    else if (hlState.cache[hlState.sel]) drawLifeChart(hlState.cache[hlState.sel]);
  });
}

async function selectHealth(iso3, scroll) {
  hlState.sel = iso3;
  document.getElementById("hl-country").value = iso3;
  if (typeof setTabSub === "function" && !document.getElementById("pane-health").hidden) setTabSub(iso3);
  const box = document.getElementById("hl-detail");
  if (!hlState.cache[iso3]) {
    box.innerHTML = `<div class="panel empty">Loading…</div>`;
    try {
      hlState.cache[iso3] = await fetch(`data/health/${iso3}.json`, { cache: "no-cache" }).then((r) => r.json());
    } catch {
      box.innerHTML = `<div class="panel empty">No health data for this country.</div>`;
      return;
    }
  }
  if (hlState.sel !== iso3) return;
  renderHealthDetail(hlState.cache[iso3]);
  if (scroll) box.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderHealthDetail(c) {
  const v = c.values;
  const le = v.life_exp, le10 = le?.value_10y;
  const groups = HL_GROUPS.map(([g, col]) => ({ g, col, share: c.cause_groups[g] || 0 })).filter((x) => x.share > 0);
  const maxCause = Math.max(...c.causes.map((x) => x.share), 1);
  const gov = v.gov_share?.value, oop = v.oop_share?.value;
  const other = gov != null && oop != null ? Math.max(0, 100 - gov - oop) : null;
  document.getElementById("hl-detail").innerHTML = `
  <section class="panel">
    <div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">${esc(c.region || "")}</div></div></div>
    <div class="hl-grid">
      ${hlMetric(c, "life_exp", le10 != null ? `<span class="muted small">${le.value - le10 >= 0 ? "+" : "−"}${Math.abs(le.value - le10).toFixed(1)} yrs vs 10 yrs earlier</span>` : "")}
      ${hlMetric(c, "hale", c.years_in_ill_health != null ? `<span class="muted small">≈ ${c.years_in_ill_health} years lived in poor health</span>` : "")}
      ${hlMetric(c, "infant")}
      ${hlMetric(c, "maternal")}
    </div>
    <div class="card"><h3>Life expectancy over time</h3><div class="legend" id="lg-hl"></div><div id="ch-hl" class="chart"></div></div>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>What people die of</h2><span class="muted">share of all deaths, ${hlState.data.causes_year}${c.total_deaths ? ` · ${Math.round(c.total_deaths).toLocaleString("en")} deaths` : ""}</span></div>
    ${groups.length ? `<div class="fd-stack" role="img" aria-label="${esc(groups.map((x) => `${x.g} ${x.share.toFixed(0)}%`).join(", "))}">
      ${groups.map((x) => `<span class="fd-seg" style="flex:${x.share};background:${x.col}" title="${esc(x.g)}: ${x.share.toFixed(1)}%">${x.share >= 8 ? x.share.toFixed(0) + "%" : ""}</span>`).join("")}</div>
      <div class="legend fd-legend">${groups.map((x) => `<span><span class="sw" style="background:${x.col}"></span>${esc(x.g)} <strong>${x.share.toFixed(0)}%</strong></span>`).join("")}</div>` : ""}
    ${c.causes.length ? `<h3>Leading causes of death</h3><div class="hl-causes">${c.causes.slice(0, 10).map((x, i) => `
      <div class="hl-cause"><span class="hl-rank">${i + 1}</span><span class="hl-cause-l">${esc(x.cause)}</span>
        <span class="fd-bar-track"><span class="fd-bar" style="width:${(100 * x.share) / maxCause}%"></span></span>
        <span class="hl-cause-v"><strong>${x.share.toFixed(1)}%</strong> <span class="muted">${Math.round(x.deaths).toLocaleString("en")}</span></span></div>`).join("")}</div>`
      : `<p class="muted">No cause-of-death estimates for this country.</p>`}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Health system and coverage</h2></div>
    <div class="hl-grid">${["doctors", "nurses", "beds", "uhc", "dtp3"].map((k) => hlMetric(c, k)).join("")}</div>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Who pays for health care</h2></div>
    <div class="hl-grid">${hlMetric(c, "spend_gdp")}${hlMetric(c, "spend_pc")}${hlMetric(c, "gov_share")}${hlMetric(c, "oop_share")}</div>
    ${gov != null && oop != null ? `<div class="fd-stack" role="img" aria-label="Government ${gov.toFixed(0)}%, out of pocket ${oop.toFixed(0)}%, other ${other.toFixed(0)}%">
      <span class="fd-seg" style="flex:${gov};background:var(--fd1)">${gov >= 8 ? gov.toFixed(0) + "%" : ""}</span>
      <span class="fd-seg" style="flex:${oop};background:var(--fd2)">${oop >= 8 ? oop.toFixed(0) + "%" : ""}</span>
      ${other > 0.5 ? `<span class="fd-seg" style="flex:${other};background:var(--fd-other)">${other >= 8 ? other.toFixed(0) + "%" : ""}</span>` : ""}</div>
      <div class="legend"><span><span class="sw" style="background:var(--fd1)"></span>Government & compulsory insurance</span>
        <span><span class="sw" style="background:var(--fd2)"></span>Patients, out of pocket</span>
        <span><span class="sw" style="background:var(--fd-other)"></span>Other (voluntary insurance, charities, donors)</span></div>` : ""}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Risk factors</h2></div>
    <div class="hl-grid">${["obesity", "smoking", "alcohol", "ncd_early"].map((k) => hlMetric(c, k)).join("")}</div>
  </section>`;
  drawLifeChart(c);
}

function drawLifeChart(c) {
  const box = document.getElementById("ch-hl");
  if (!box || !window.d3) return;
  const cLe = cssVar("--fd1"), cHa = cssVar("--fd3"), cW = cssVar("--muted");
  const series = [
    { name: `${c.name}: life expectancy`, color: cLe, pts: c.life_trend },
    { name: "Healthy life expectancy", color: cHa, pts: c.hale_trend },
    { name: "World average", color: cW, pts: hlState.data.life_trend_world, dashed: true },
  ].filter((s) => s.pts.length);
  legend("lg-hl", series.map((s) => [s.name, s.color, s.dashed]));
  const all = series.flatMap((s) => s.pts);
  const W = 620, H = 220, m = { l: 36, r: 46, t: 10, b: 24 };
  const x = d3.scaleLinear().domain(d3.extent(all, (p) => p[0])).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain(d3.extent(all, (p) => p[1])).nice(5).range([H - m.b, m.t]);
  const svg = d3.select(box).html("").append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
    .attr("aria-label", `Life expectancy in ${c.name} over time, compared with the world`);
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(5)).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v);
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(6).filter(Number.isInteger)).join("text").attr("x", x).attr("y", H - 6).attr("text-anchor", "middle").text((v) => v);
  const ln = d3.line().x((p) => x(p[0])).y((p) => y(p[1]));
  series.forEach((s) => {
    svg.append("path").attr("class", "series").attr("stroke", s.color).attr("d", ln(s.pts)).attr("stroke-dasharray", s.dashed ? "5 4" : null);
    svg.append("g").selectAll("circle").data(s.pts).join("circle").attr("cx", (p) => x(p[0])).attr("cy", (p) => y(p[1])).attr("r", 6)
      .attr("fill", "transparent").append("title").text((p) => `${s.name}, ${p[0]}: ${p[1].toFixed(1)} years`);
    const last = s.pts.at(-1);
    svg.append("text").attr("class", "dlabel").attr("x", x(last[0]) + 6).attr("y", y(last[1]) + 4).text(last[1].toFixed(1));
  });
}

function renderHealthTable() {
  const q = document.getElementById("hl-q").value.trim().toLowerCase();
  const reg = document.getElementById("hl-region").value;
  const { k, asc } = hlState.sort;
  const val = (c) => (k === "rank" ? c._rank : c[k]);
  const rows = hlState.data.countries.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!reg || c.region === reg))
    .sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
      return asc ? r : -r;
    });
  document.querySelectorAll("#hl-tbl th").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.k === k);
    th.classList.toggle("asc", th.dataset.k === k && asc);
  });
  document.getElementById("hl-count").textContent = `${rows.length} of ${hlState.data.countries.length} countries`;
  document.querySelector("#hl-tbl tbody").innerHTML = rows.map((c) => `<tr data-iso="${esc(c.iso3)}">
    <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>
    <td class="num">${hlFmt("life_exp", c.life_exp)}</td><td class="num">${hlFmt("hale", c.hale)}</td>
    <td class="num">${hlFmt("infant", c.infant)}</td><td class="num">${hlFmt("doctors", c.doctors)}</td>
    <td class="num">${hlFmt("uhc", c.uhc)}</td><td class="num">${hlFmt("spend_gdp", c.spend_gdp)}</td>
    <td class="num">${hlFmt("spend_pc", c.spend_pc)}</td><td class="num">${hlFmt("oop_share", c.oop_share)}</td>
    <td class="num">${hlFmt("obesity", c.obesity)}</td><td>${esc(c.top_cause || "—")}</td></tr>`).join("");
}
