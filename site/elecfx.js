"use strict";
/* Elections & currencies tab (Econometric model): does a swing to the other side of politics move the currency,
   more so after a long streak, and when (before the vote, as a jump on the result, or afterwards)?
   Data: data/elecfx.json (scripts/elecfx.py). Reuses dbLines() from debt.js and d3. */

const efx = { d: null, win: "pre3", sort: { k: "date", asc: false }, country: "", tl: "USA", cv: "MEX", sw: "post3", kind: "size", pw: "post3", psort: { k: "n", asc: false } };
const EFX_SHORT = { pre6: "6 months before", pre3: "3 months before", jump1: "Next trading day", jump5: "First week", post3: "3 months after", post6: "6 months after", post12: "12 months after" };
const EFX_COLORS = { left: "var(--k-leg)", right: "var(--k-pres)", none: "var(--muted)" };
const efxP = (v, d = 1) => (v == null ? na : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${(+v).toFixed(d)}%</span>`);
const efxStars = (p) => (p < 0.01 ? "***" : p < 0.05 ? "**" : p < 0.1 ? "*" : "");

async function initElecfx() {
  try { efx.d = await fetch("data/elecfx.json", { cache: "no-cache" }).then((r) => r.json()); }
  catch { document.getElementById("pane-elecfx").insertAdjacentHTML("afterbegin", '<div class="panel empty">Election data not available yet.</div>'); return; }
  const pane = document.getElementById("pane-elecfx");
  pane.addEventListener("click", (ev) => {
    const w = ev.target.closest("[data-efw]"), th = ev.target.closest("th[data-k]");
    if (w) { efx.win = w.dataset.efw; renderEfxCoef(); renderEfxScatter(); return; }
    const sw = ev.target.closest("[data-efs]"), sk = ev.target.closest("[data-efk]");
    if (sw) { efx.sw = sw.dataset.efs; renderEfxSteps(); return; }
    if (sk) { efx.kind = sk.dataset.efk; renderEfxSteps(); return; }
    const pw = ev.target.closest("[data-efp]"), pth = ev.target.closest("#efx-ptable th[data-k]");
    if (pw) { efx.pw = pw.dataset.efp; renderEfxParties(); return; }
    if (pth) { const k = pth.dataset.k; efx.psort = { k, asc: efx.psort.k === k ? !efx.psort.asc : false }; renderEfxParties(); return; }
    if (th && th.closest("#efx-events")) { const k = th.dataset.k; efx.sort = { k, asc: efx.sort.k === k ? !efx.sort.asc : false }; renderEfxEvents(); }
  });
  pane.addEventListener("change", (ev) => {
    if (ev.target.id === "efx-country") { efx.country = ev.target.value; renderEfxEvents(); }
    if (ev.target.id === "efx-tl") { efx.tl = ev.target.value; setTabSub(efx.tl); renderEfxTimeline(); }
    if (ev.target.id === "efx-cv") { efx.cv = efx.tl = efx.country = ev.target.value; setTabSub(efx.cv); renderEfxCountry(); renderEfxEvents(); renderEfxTimeline();
      document.getElementById("efx-tl").value = efx.tl; document.getElementById("efx-country").value = efx.country; }
  });
  const names = [...new Set(efx.d.events.map((e) => e.iso3))].map((i) => [i, efx.d.events.find((e) => e.iso3 === i).name]).sort((a, b) => a[1].localeCompare(b[1]));
  document.getElementById("efx-country").innerHTML = '<option value="">All countries</option>' + names.map(([i, n]) => `<option value="${esc(i)}">${esc(n)}</option>`).join("");
  document.getElementById("efx-tl").innerHTML = Object.keys(efx.d.timelines).map((i) => [i, (names.find((x) => x[0] === i) || [i, i])[1]]).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([i, n]) => `<option value="${esc(i)}">${esc(n)}</option>`).join("");
  const cvs = Object.keys(efx.d.country_fx || {}).map((i) => [i, (names.find((x) => x[0] === i) || [i, i])[1]]).sort((a, b) => a[1].localeCompare(b[1]));
  document.getElementById("efx-cv").innerHTML = cvs.map(([i, n]) => `<option value="${esc(i)}">${esc(n)}</option>`).join("");
  const show = (sub) => {
    if (sub && efx.d.timelines[sub]) { efx.tl = sub; efx.country = efx.d.events.some((e) => e.iso3 === sub) ? sub : ""; }
    if (sub && efx.d.country_fx?.[sub]) efx.cv = sub;
    document.getElementById("efx-cv").value = efx.cv;
    document.getElementById("efx-tl").value = efx.tl;
    document.getElementById("efx-country").value = efx.country;
    renderEfxAnswers(); renderEfxCountry(); renderEfxCoef(); renderEfxSteps(); renderEfxParties(); renderEfxScatter(); renderEfxStudy(); renderEfxUpcoming(); renderEfxEvents(); renderEfxTimeline();
  };
  if (tabState.active === "elecfx") show(tabState.sub);
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "elecfx") show(ev.detail.sub); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "elecfx") { renderEfxScatter(); renderEfxStudy(); renderEfxCountry(); } }, 150); });
}

// Plain-language answers to the four questions, written from the estimates (nothing hand-typed)
function efxCoef(win, term) { return efx.d.models[win]?.coef?.[term]; }
function efxSay(c, what) {
  if (!c) return "not enough data";
  const sig = c.p < 0.05 ? "clear" : c.p < 0.1 ? "weak" : null;
  return sig ? `${what} ${c.b > 0 ? "+" : ""}${c.b.toFixed(1)}% (${sig} evidence, p = ${c.p.toFixed(2)})` : `${what} ${c.b > 0 ? "+" : ""}${c.b.toFixed(1)}%, which could be chance (p = ${c.p.toFixed(2)})`;
}
function renderEfxAnswers() {
  const d = efx.d, es = d.event_study, cov = d.coverage;
  const L = "Swing to left", R = "Swing to right", LS = "Swing to left × streak (years)", RS = "Swing to right × streak (years)";
  const fe = (w, t) => d.models[w]?.robust?.["Country fixed effects"]?.[t];
  const anyInter = ["pre6", "pre3", "jump1", "jump5", "post3", "post6", "post12"].some((w) => [LS, RS].some((t) => efxCoef(w, t)?.p < 0.05));
  const jumps = Object.entries(es).filter(([, v]) => v.jump1 != null && v.jump1_n >= 5);
  const pre = Object.entries(es).filter(([k, v]) => k !== "No swing" && v.first_clear_pre != null);
  const q = [
    ["Do investors price a change in before the vote?",
      `Compared with elections where the same side stays, in the 3 months before a vote that ends in a swing to the right the currency moves ${efxSay(efxCoef("pre3", R), "")}; before a swing to the left, ${efxSay(efxCoef("pre3", L), "")}.
       Within the same country (fixed effects): right ${efxP(fe("pre3", R)?.b)} (p = ${fe("pre3", R)?.p ?? "—"}).
       ${pre.length ? `The average path is clearly away from its pre-vote level ${pre.map(([k, v]) => { const lv = v.path.find((p) => p[0] === v.first_clear_pre)?.[1] ?? 0;
         return `${Math.abs(v.first_clear_pre)} months before for “${k.toLowerCase()}” (the currency was ${Math.abs(lv).toFixed(1)}% ${lv > 0 ? "stronger then, so it weakened going into the vote" : "weaker then, so it rose going into the vote"})`; }).join("; ")}; other groups show no clear move before the vote.` : "No group's average path moves clearly before the vote."}
       ${(efxCoef("pre3", R)?.b ?? 0) < 0 ? "A currency that weakens before a swing fits voters turning on the government when the economy (and the currency) is doing badly, more than investors betting on the change." : ""}`],
    ["How big is the jump when the result comes out?",
      `Next trading day, against the dollar with the dollar's own move removed: ${jumps.map(([k, v]) => `${k.toLowerCase()} ${efxP(v.jump1, 2)} (±${(1.645 * (v.jump1_se || 0)).toFixed(2)}, ${v.jump1_n} elections)`).join("; ")}.
       In the regression the extra jump after a swing to the right is ${efxSay(efxCoef("jump1", R), "")} and after a swing to the left ${efxSay(efxCoef("jump1", L), "")}. Jumps are measured for ${cov.with_daily_jump} elections with daily rates (ECB data since 1999).`],
    ["Does a long streak make the swing matter more?",
      anyInter ? `Yes, in some windows: see the “× streak” rows of the table (each extra year of the previous side's streak changes the move by that many percentage points).`
        : `Not detectably. In every window the “× streak” terms are small and could be chance: ending a 15-year run moves the currency about as much as ending a 4-year run. With ${cov.long_streak_swings} swings after streaks of 8+ years, a modest effect could still be missed.`],
    ["What happens over the following year?",
      `Twelve months after the vote, compared with no swing: after a swing to the left ${efxSay(efxCoef("post12", L), "")}; after a swing to the right ${efxSay(efxCoef("post12", R), "")}.
       ${d.models.post12?.robust?.["Placebo: same calendar months a year earlier"] ? `Placebo (the same months a year earlier, when nothing happened): left ${efxP(d.models.post12.robust["Placebo: same calendar months a year earlier"][L]?.b)}, right ${efxP(d.models.post12.robust["Placebo: same calendar months a year earlier"][R]?.b)}. A large placebo means part of the “effect” is a trend that was already there.` : ""}`],
  ];
  document.getElementById("efx-answers").innerHTML = q.map(([h, t]) => `<div class="efx-q"><h3>${esc(h)}</h3><p>${t.replace(/\s+/g, " ")}</p></div>`).join("");
  document.getElementById("efx-cov").textContent = `${cov.elections} elections in ${cov.countries} countries since 1994 · ${cov.swings} swings (${cov.long_streak_swings} after a streak of 8+ years) · ${cov.excluded} excluded (shared euro, pegged currency or inflation above 40%) · coding agrees with ParlGov's expert scores in ${d.parlgov_check.agree_pct}% of ${d.parlgov_check.checks} checks`;
}

function renderEfxCoef() {
  document.querySelectorAll("#efx-win button").forEach((b) => b.classList.toggle("on", b.dataset.efw === efx.win));
  const M = efx.d.models, wins = Object.keys(EFX_SHORT).filter((w) => M[w]);
  const rows = [...efx.d.terms, "Trend in the 3 months before"];
  document.getElementById("efx-coef").innerHTML = `<table class="efx-ct"><thead><tr><th>Effect on the currency (%)</th>${wins.map((w) => `<th class="num${w === efx.win ? " sorted" : ""}">${esc(EFX_SHORT[w])}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((t) => `<tr><td>${esc(t)}</td>${wins.map((w) => { const c = M[w].coef[t]; return `<td class="num${w === efx.win ? " on" : ""}" title="${c ? `standard error ${c.se}; 90% range ${c.lo90} to ${c.hi90}; p = ${c.p}` : ""}">${c ? `${c.b > 0 ? "+" : ""}${c.b.toFixed(2)}<sup>${efxStars(c.p)}</sup><br><span class="muted">(${c.se.toFixed(2)})</span>` : ""}</td>`; }).join("")}</tr>`).join("")}
    <tr class="efx-meta"><td>Elections · R²</td>${wins.map((w) => `<td class="num">${M[w].n} · ${M[w].r2}</td>`).join("")}</tr></tbody></table>`;
  const m = M[efx.win];
  document.getElementById("efx-rob").innerHTML = m ? `<h3>Robustness: ${esc(m.label.toLowerCase())}</h3><div class="table-scroll"><table class="efx-ct"><thead><tr><th>Check</th><th class="num">Swing to left</th><th class="num">Swing to right</th></tr></thead><tbody>
    <tr><td>Main model <span class="muted">${esc(m.se_kind)}</span></td><td class="num">${efxCell(m.coef["Swing to left"])}</td><td class="num">${efxCell(m.coef["Swing to right"])}</td></tr>
    ${Object.entries(m.robust).map(([k, v]) => k === "Continuous left-right shift" ? `<tr><td>${esc(k)} <span class="muted">per point toward the right, and × streak</span></td><td class="num">${efxCell(v["Shift to the right (score points)"])}</td><td class="num">${efxCell(v["Shift × streak"])}</td></tr>`
      : `<tr><td>${esc(k)}</td><td class="num">${efxCell(v["Swing to left"])}</td><td class="num">${efxCell(v["Swing to right"])}</td></tr>`).join("")}</tbody></table></div>` : "";
}
const efxCell = (c) => (c ? `${c.b > 0 ? "+" : ""}${c.b.toFixed(2)}<sup>${efxStars(c.p)}</sup> <span class="muted">p ${c.p.toFixed(2)}</span>` : na);

function efxVal(e, w) {
  if (w === "jump1" || w === "jump5") return e[w];
  const k = { pre6: -6, pre3: -3, post3: 3, post6: 6, post12: 12 }[w];
  const v = e.path?.[k];
  return v == null ? null : k < 0 ? -v : v;
}

function renderEfxScatter() {
  const box = document.getElementById("efx-scatter");
  const w = efx.win, m = efx.d.models[w];
  const pts = efx.d.events.filter((e) => !e.excluded.length).map((e) => ({ e, x: e.streak, y: efxVal(e, w), g: e.direction || "none" })).filter((p) => p.y != null);
  document.getElementById("efx-sc-title").textContent = `${EFX_SHORT[w]}: currency move by length of the previous side's streak`;
  if (!box.clientWidth || !pts.length) return;
  const W = box.clientWidth, H = Math.min(420, Math.max(280, W * 0.5)), mg = { t: 12, r: 14, b: 38, l: 50 };
  const lim = d3.quantile(pts.map((p) => Math.abs(p.y)).sort(d3.ascending), 0.97) || 10;
  const x = d3.scaleLinear().domain([0, 20]).range([mg.l, W - mg.r]);
  const y = d3.scaleLinear().domain([-lim * 1.1, lim * 1.1]).nice().range([H - mg.b, mg.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Currency move against streak length");
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(6)).join("line").attr("x1", mg.l).attr("x2", W - mg.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(6)).join("text").attr("x", mg.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v + "%");
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(10)).join("text").attr("x", x).attr("y", H - mg.b + 15).attr("text-anchor", "middle").text((v) => v);
  svg.append("text").attr("class", "cxe-axl").attr("x", (mg.l + W - mg.r) / 2).attr("y", H - 5).attr("text-anchor", "middle").text("Years the outgoing side had governed (capped at 20)");
  svg.append("line").attr("class", "ref").attr("x1", mg.l).attr("x2", W - mg.r).attr("y1", y(0)).attr("y2", y(0));
  if (m) { // fitted lines from the regression (other controls at zero)
    const b = (t) => m.coef[t]?.b || 0;
    const lines = [["left", (s) => b("Constant") + b("Swing to left") + b("Swing to left × streak (years)") * s],
                   ["right", (s) => b("Constant") + b("Swing to right") + b("Swing to right × streak (years)") * s],
                   ["none", (s) => b("Constant") + b("Streak (no swing)") * s]];
    for (const [g, f] of lines) svg.append("line").attr("class", "efx-fit").attr("stroke", EFX_COLORS[g]).attr("x1", x(0)).attr("x2", x(20)).attr("y1", y(Math.max(-lim * 1.1, Math.min(lim * 1.1, f(0))))).attr("y2", y(Math.max(-lim * 1.1, Math.min(lim * 1.1, f(20)))));
  }
  for (const p of pts.sort((a, b) => (a.g === "none") - (b.g === "none")).reverse()) {
    const c = svg.append("circle").attr("cx", x(p.x)).attr("cy", y(Math.max(-lim * 1.1, Math.min(lim * 1.1, p.y)))).attr("r", p.g === "none" ? 3 : 4.5)
      .attr("fill", EFX_COLORS[p.g]).attr("class", "efx-dot" + (p.g === "none" ? " none" : "")).attr("data-iso", p.e.iso3);
    c.append("title").text(`${p.e.name}, ${p.e.date}\n${p.e.before.holder} (${p.e.before.side}) → ${p.e.after.holder} (${p.e.after.side})\nStreak ${p.e.streak} years · move ${p.y > 0 ? "+" : ""}${p.y.toFixed(2)}%`);
  }
  box.replaceChildren(svg.node());
}

function renderEfxStudy() {
  const es = efx.d.event_study, col = ["var(--k-pres)", "#6b9be6", "var(--k-leg)", "#f0a37f", "var(--muted)"];
  const series = Object.entries(es).filter(([, v]) => v.path.length).map(([k, v], i) => ({ name: `${k} (${v.n})`, color: col[i], pts: v.path.map((p) => [p[0], p[1], `month ${p[0]}`]) }));
  document.getElementById("efx-es-legend").innerHTML = series.map((s) => `<span><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join("");
  if (typeof dbLines === "function") dbLines(document.getElementById("efx-study"), series, { yFmt: (v) => v.toFixed(1) + "%", refs: [[0, ""]] });
}

function renderEfxUpcoming() {
  const U = efx.d.upcoming;
  document.getElementById("efx-up").innerHTML = U.length ? `<table><thead><tr><th>Country</th><th>Election</th><th>Governing now</th><th class="num">Streak at the vote</th>
      <th class="num">Next day if it swings to the ${"other side"}</th><th class="num">3 months after, if it swings</th><th class="num">… if it does not</th></tr></thead><tbody>
    ${U.map((u) => { const m = u.model || {}; const r = (x) => (x ? `${efxP(x[0], 2)} <span class="muted">(${x[1]} to ${x[2]})</span>` : na);
      return `<tr><td><span class="flag">${esc(u.flag || "")}</span>${esc(u.name)}</td><td>${esc(u.election || "")} <span class="muted">${esc(u.date)}</span></td>
        <td>${esc(u.holder || "")} <span class="efx-side ${u.side}">${esc(u.side)}</span></td><td class="num">${u.streak_at_vote} yrs</td>
        <td class="num">${r(m.jump1?.swing)}</td><td class="num">${r(m.post3?.swing)}</td><td class="num">${r(m.post3?.no_swing)}</td></tr>`; }).join("")}</tbody></table>
    <p class="caption">Model averages across past elections with a 90% range, not forecasts for these countries; a swing means the ${"other side"} (${"left ↔ right"}) takes over.</p>`
    : '<p class="muted">No upcoming elections in the covered countries in the next 18 months.</p>';
}

function renderEfxEvents() {
  const cols = [["date", "Date"], ["name", "Country"], ["streak", "Streak (yrs)"], ["pre3", "3 months before"], ["jump1", "Next day"], ["post3", "3 months after"], ["post12", "12 months after"]];
  const val = (e, k) => (k === "date" ? e.date : k === "name" ? e.name : k === "streak" ? e.streak : efxVal(e, k));
  const rows = efx.d.events.filter((e) => !efx.country || e.iso3 === efx.country).sort((a, b) => {
    const va = val(a, efx.sort.k), vb = val(b, efx.sort.k);
    if (va == null) return 1;
    if (vb == null) return -1;
    return (efx.sort.asc ? 1 : -1) * (typeof va === "string" ? va.localeCompare(vb) : va - vb);
  });
  const side = (s) => `<span class="efx-side ${s || "none"}">${esc(s || "—")}</span>`;
  document.getElementById("efx-events").innerHTML = `<table><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${k === "date" || k === "name" ? "" : "num"}${efx.sort.k === k ? " sorted" + (efx.sort.asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}<th>Before → after</th></tr></thead><tbody>
    ${rows.map((e) => `<tr class="${e.excluded.length ? "efx-x" : ""}"><td>${esc(e.date)}</td><td><span class="flag">${esc(e.flag || "")}</span>${esc(e.name)}</td><td class="num">${e.streak}</td>
      ${["pre3", "jump1", "post3", "post12"].map((k) => `<td class="num">${efxP(efxVal(e, k), k === "jump1" ? 2 : 1)}</td>`).join("")}
      <td>${esc(e.before.holder)} ${side(e.before.side)}${e.before.caretaker ? '<span class="muted small"> caretaker</span>' : ""} → ${esc(e.after.holder)} ${side(e.after.side)}${e.swing ? ` <strong>swing ${esc(e.direction)}</strong>` : e.move ? ` <span class="muted">move ${esc(e.move)}</span>` : ""}${e.excluded.length ? ` <span class="muted">excluded: ${esc(e.excluded.join(", "))}</span>` : ""}</td></tr>`).join("")}</tbody></table>`;
}

function renderEfxTimeline() {
  const t = efx.d.timelines[efx.tl], el = document.getElementById("efx-timeline");
  if (!t || !el) return;
  el.innerHTML = `<p class="muted">Dividing line for this country: score ${t.mid} (its time-weighted average since 1990); within 0.5 of it counts as centre. 0 = far left, 10 = far right.</p>
    <div class="efx-tl">${t.terms.filter((x) => (x.end || "9999") >= "1990").map((x) => `<div class="efx-term ${x.side || "none"}"><span>${esc(x.start.slice(0, 4))}–${esc(x.end ? x.end.slice(0, 4) : "now")}</span>
      <strong>${esc(x.holder || "")}</strong><span class="muted">${esc(x.party || "no party")} · ${x.score ?? "unscored"}${x.how === "correction" ? " (corrected)" : ""}</span></div>`).join("")}</div>`;
}

// ---------- One country over time ----------
const efxZ = (z) => (z == null ? "" : Math.abs(z) >= 2.5 ? '<span class="efx-z hi">very unusual</span>' : Math.abs(z) >= 1.5 ? '<span class="efx-z md">larger than usual</span>' : '<span class="efx-z">normal</span>');
function renderEfxCountry() {
  const iso = efx.cv, C = efx.d.country_fx?.[iso], el = document.getElementById("efx-cv-body");
  if (!C || !el) return;
  const es = efx.d.events.filter((e) => e.iso3 === iso).sort((a, b) => a.date.localeCompare(b.date));
  const name = es[0]?.name || iso, flag = es[0]?.flag || "";
  const v = (e, k) => efxVal(e, k);
  const sw = es.filter((e) => e.swing), ns = es.filter((e) => !e.swing && !e.excluded.length);
  const avgAbs = (g, k) => { const x = g.map((e) => v(e, k)).filter((y) => y != null); return x.length ? x.reduce((a, b) => a + Math.abs(b), 0) / x.length : null; };
  // plain-language summary from this country's own elections
  const lines = [];
  if (es.some((e) => e.excluded.length)) lines.push(`${es.filter((e) => e.excluded.length).length} of ${es.length} elections are left out of the cross-country regression (${[...new Set(es.flatMap((e) => e.excluded))].join(", ")}), but are shown here.`);
  if (!sw.length) lines.push(`No left↔right swing since 1994: the same side kept power or changes went through the centre, so this country cannot show a swing effect on its own.`);
  for (const e of sw) {
    const parts = [["3 months before", v(e, "pre3"), e.z?.pre3], ["next trading day", v(e, "jump1"), e.z?.jump1], ["3 months after", v(e, "post3"), e.z?.post3]].filter(([, x]) => x != null);
    lines.push(`<strong>${esc(e.date.slice(0, 4))}, swing to the ${esc(e.direction)}</strong> (${esc(e.before.holder)} → ${esc(e.after.holder)}, ending ${e.streak} years of the ${esc(e.before.side)}): ${parts.map(([l, x, z]) => `${l} ${efxP(x, l === "next trading day" ? 2 : 1)}${z != null && Math.abs(z) >= 1.5 ? ` (${Math.abs(z).toFixed(1)}× a typical move)` : ""}`).join(", ")}.`);
  }
  const big = es.filter((e) => !e.swing).map((e) => [e, Math.max(...["pre3", "jump1", "post3"].map((k) => Math.abs(e.z?.[k] ?? 0)))]).sort((a, b) => b[1] - a[1])[0];
  if (big && big[1] >= 1.5) lines.push(`The biggest reaction without a swing: <strong>${esc(big[0].date.slice(0, 4))}</strong> (${esc(big[0].before.holder)} → ${esc(big[0].after.holder)}), up to ${big[1].toFixed(1)}× a typical move: an election can shake the currency without changing sides (a landslide, a reform agenda, a surprise).`);
  if (sw.length && ns.length) {
    const a1 = avgAbs(sw, "post3"), a0 = avgAbs(ns, "post3");
    if (a1 != null && a0 != null) lines.push(`On average the currency moved ${a1.toFixed(1)}% (either way) in the 3 months after swings vs ${a0.toFixed(1)}% after elections that kept the same side${C.sd3 ? `; a normal 3-month move here is about ±${C.sd3.toFixed(1)}%` : ""}. With ${sw.length} swing${sw.length === 1 ? "" : "s"} this is a description of ${esc(name)}${name.endsWith("s") ? "’" : "’s"} history, not a statistical test.`);
  }
  const byParty = {};
  for (const e of es) if (e.after.party && e.after.party !== "independent politician") (byParty[e.after.party] ||= { fam: e.after.family, es: [] }).es.push(e);
  const pav = (g, k) => { const x = g.map((e) => v(e, k)).filter((y) => y != null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const pk = Object.entries(byParty);
  if (pk.length) lines.push(`By party (average after the elections it won): ${pk.map(([nm, g]) => `<strong>${esc(nm)}</strong> (${esc(g.fam || "unclassified")}; ${g.es.map((e) => e.date.slice(0, 4)).join(", ")}) ${efxP(pav(g.es, "post3"))} after 3 months, ${efxP(pav(g.es, "post12"))} after 12`).join("; ")}.`);
  el.innerHTML = `<div class="bd-head"><span class="bd-flag">${esc(flag)}</span><div><h2>${esc(name)}</h2>
      <div class="muted">${es.length} elections since 1994 · ${sw.length} left↔right swing${sw.length === 1 ? "" : "s"} · typical 3-month currency move ±${C.sd3 ?? "—"}%${C.sd1 ? `, typical day ±${C.sd1}%` : ""}</div></div></div>
    <ul class="fx-read">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>
    <div class="chart" id="efx-cv-chart"></div>
    <div class="cx-chips"><a class="cx-chip" href="#connections/ts~${esc(iso)}~neer~infl" data-go="connections" data-sub="ts~${esc(iso)}~neer~infl">Compare this currency with inflation, rates or growth over time →</a></div>
    <div class="legend"><span><span class="sw" style="background:var(--k-leg);opacity:.35"></span>Left side governs</span><span><span class="sw" style="background:var(--k-pres);opacity:.35"></span>Right side governs</span>
      <span><span class="sw" style="background:var(--muted);opacity:.35"></span>Centre</span><span>│ election (coloured if it swung)</span></div>
    <div class="table-scroll so-table" style="margin-top:10px"><table><thead><tr><th>Election</th><th>Before → after</th><th class="num">Streak</th><th class="num">3 months before</th><th class="num">Next day</th><th class="num">3 months after</th><th class="num">12 months after</th><th>What kind of election</th></tr></thead><tbody>
      ${es.slice().reverse().map((e) => `<tr class="${e.excluded.length ? "efx-x" : ""}"><td>${esc(e.date)}</td><td>${esc(e.before.holder)} <span class="efx-side ${e.before.side}">${esc(e.before.side)}${e.before.caretaker ? " (caretaker: side of the last elected government)" : ""}</span> → ${esc(e.after.holder)} <span class="efx-side ${e.after.side || "none"}">${esc(e.after.side || "—")}</span>${e.swing ? ` <strong>swing</strong>` : e.move ? ` <span class="muted">move ${esc(e.move)}</span>` : ""}<br><span class="muted small">${esc(e.after.party || "")}${e.after.family ? " · " + esc(e.after.family) : ""}</span></td>
        <td class="num">${e.streak} yrs</td><td class="num">${efxP(v(e, "pre3"))} ${efxZ(e.z?.pre3)}</td><td class="num">${efxP(v(e, "jump1"), 2)} ${efxZ(e.z?.jump1)}</td>
        <td class="num">${efxP(v(e, "post3"))} ${efxZ(e.z?.post3)}</td><td class="num">${efxP(v(e, "post12"))}</td><td class="small">${efxFeat(e)}</td></tr>`).join("")}</tbody></table></div>
    <p class="caption">Trade-weighted currency (BIS, 2020 = 100; up = stronger). “Larger than usual” = 1.5–2.5 times this country's typical move over the same length of time, outside election periods; “very unusual” = over 2.5 times.</p>`;
  const box = document.getElementById("efx-cv-chart");
  if (!box.clientWidth || typeof d3 === "undefined") return;
  const tl = efx.d.timelines[iso]?.terms || [];
  const toX = (d) => +d.slice(0, 4) + (+d.slice(5, 7) - 1) / 12 + (d.length > 7 ? (+d.slice(8, 10) - 1) / 365 : 0);
  const pts = C.neer.map(([k, val]) => [toX(k), val]);
  const W = box.clientWidth, H = 260, m = { t: 12, r: 12, b: 24, l: 44 };
  const x = d3.scaleLinear().domain(d3.extent(pts, (p) => p[0])).range([m.l, W - m.r]);
  const y = d3.scaleLog().domain(d3.extent(pts, (p) => p[1])).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", `${name}: currency and elections`);
  const [x0, x1] = x.domain(), today = new Date().toISOString().slice(0, 10);
  for (const t of tl) {
    const a = Math.max(x0, toX(t.start)), b = Math.min(x1, toX(t.end || today));
    if (b > a && t.side) svg.append("rect").attr("class", "efx-band " + t.side).attr("x", x(a)).attr("width", x(b) - x(a)).attr("y", m.t).attr("height", H - m.t - m.b).append("title").text(`${t.holder} (${t.party || "no party"}), ${t.side}`);
  }
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(4)).join("text").attr("x", m.l - 5).attr("y", (v2) => y(v2) + 4).attr("text-anchor", "end").text((v2) => d3.format("~g")(v2));
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(Math.max(3, Math.floor(W / 80))).filter(Number.isInteger)).join("text").attr("x", x).attr("y", H - 6).attr("text-anchor", "middle").text((v2) => v2);
  for (const e of es) {
    const ex = x(toX(e.date));
    svg.append("line").attr("class", "efx-vline" + (e.swing ? " " + e.direction : "")).attr("x1", ex).attr("x2", ex).attr("y1", m.t).attr("y2", H - m.b)
      .append("title").text(`${e.date}: ${e.before.holder} → ${e.after.holder}${e.swing ? ` (swing to the ${e.direction})` : ""}`);
  }
  svg.append("path").datum(pts).attr("class", "series").attr("stroke", "var(--text)").attr("d", d3.line().x((p) => x(p[0])).y((p) => y(p[1])));
  box.replaceChildren(svg.node());
}

// What kind of election: mandate, supermajority, new leader, turnout
function efxFeat(e) {
  const f = e.features || {}, out = [];
  if (f.coalition != null) out.push(`${f.coalition}% of seats for the governing ${f.coalition_source === "ParlGov" || f.coalition_source === "correction" ? "coalition" : "side"}`);
  else if (f.largest != null) out.push(`largest party ${f.largest}% of seats`);
  if (f.supermajority) out.push("<strong>supermajority</strong>");
  else if (f.majority === 0 && f.mandate != null) out.push("no majority");
  out.push(f.new_leader ? "new leader" : "same leader re-elected");
  if (f.turnout != null) out.push(`turnout ${f.turnout}%`);
  return out.join(" · ");
}

// What matters most at an election: add features step by step and watch the swing effect
function renderEfxSteps() {
  const el = document.getElementById("efx-steps");
  if (!el || !efx.d.steps) return;
  document.querySelectorAll("#efx-sw button").forEach((b) => b.classList.toggle("on", b.dataset.efs === efx.sw));
  document.querySelectorAll("#efx-kind button").forEach((b) => b.classList.toggle("on", b.dataset.efk === efx.kind));
  const M = efx.d.steps[`${efx.sw}_${efx.kind}`], VN = efx.d.step_vars;
  if (!M) { el.innerHTML = '<p class="muted">Not enough elections with all the features for this window.</p>'; return; }
  const vars = [...new Set(M.steps.flatMap((s) => s.vars))];
  const cell = (c) => (c ? `${c.b > 0 ? "+" : ""}${c.b.toFixed(2)}<sup>${efxStars(c.p)}</sup><br><span class="muted">(${c.se.toFixed(2)})</span>` : "");
  const swingVars = efx.kind === "signed" ? ["swing_left", "swing_right"] : ["swing"];
  const first = M.steps[0].model.coef, last = M.steps.at(-1).model.coef;
  const sw = swingVars.map((v) => {
    const a = first[v], b = last[v];
    const verdict = !a || !b ? "" : a.p < 0.1 && b.p >= 0.1 ? "is no longer clear once the other features are included"
      : a.p >= 0.1 && b.p < 0.1 ? "only shows up once the other features are included" : Math.abs(b.b) < 0.5 * Math.abs(a.b) ? "shrinks by more than half" : a.p < 0.1 ? "holds up" : "is not clear with or without the other features";
    return `${esc(VN[v].toLowerCase())}: ${a ? (a.b > 0 ? "+" : "") + a.b.toFixed(2) : "—"} → ${b ? (b.b > 0 ? "+" : "") + b.b.toFixed(2) : "—"} (${verdict})`;
  });
  const imp = M.importance.slice().sort((a, b) => b.unique - a.unique);
  const top = imp.filter((x) => x.p < 0.1).slice(0, 3);
  const what = efx.kind === "size" ? "how much the currency moved (either way)" : "the direction of the currency move (+ = stronger)";
  el.innerHTML = `<p>Explaining <strong>${what}</strong>, ${esc(EFX_SHORT[efx.sw])}, across ${M.n} elections in ${M.countries} countries that have every feature. The swing effect ${sw.join("; ")}.
      ${top.length ? `What matters most: ${top.map((x) => `<strong>${esc(VN[x.var].toLowerCase())}</strong> (${x.beta >= 0 ? "+" : "−"}${Math.abs(x.beta).toFixed(2)} SD, p = ${x.p.toFixed(2)})`).join(", ")}.` : "No feature has a clear effect in this window."}</p>
    <div class="table-scroll"><table class="efx-ct"><thead><tr><th>Feature</th>${M.steps.map((s) => `<th class="num">${esc(s.label)}</th>`).join("")}</tr></thead><tbody>
      ${vars.map((v) => `<tr><td>${esc(VN[v] || v)}</td>${M.steps.map((s) => `<td class="num">${cell(s.model.coef[v])}</td>`).join("")}</tr>`).join("")}
      <tr class="efx-meta"><td>R² · elections</td>${M.steps.map((s) => `<td class="num">${s.model.r2} · ${s.model.n}</td>`).join("")}</tr></tbody></table></div>
    ${M.loo?.length && last.supermajority ? `<p class="small">Supermajority check: ${M.supermajority_cases} elections had one (${esc([...new Set(efx.d.events.filter((e) => e.features?.supermajority && !e.excluded.length).map((e) => e.name))].join(", "))}). Leaving out each of those countries in turn, the effect stays between ${efxP(Math.min(...M.loo.map((x) => x.b)))} and ${efxP(Math.max(...M.loo.map((x) => x.b)))} (largest p = ${Math.max(...M.loo.map((x) => x.p)).toFixed(2)}), so ${Math.max(...M.loo.map((x) => x.p)) < 0.1 ? "no single country drives it" : "it depends on which countries are included"}. Some of these votes coincided with crises (Iceland 2007, Romania 2008), so treat it as a strong pattern, not proof.</p>` : ""}
    <h4 style="margin:14px 0 6px">What matters most <span class="muted">(final model: own share of the variation explained, and effect in standard deviations)</span></h4>
    <div class="cxe-imp">${imp.map((x) => `<div class="cxe-imp-row"><span>${esc(VN[x.var] || x.var)}</span><span class="cxe-imp-bar"><span style="width:${Math.min(100, (100 * x.unique) / Math.max(0.005, M.steps.at(-1).model.r2))}%"></span></span>
      <span class="num">${(100 * x.unique).toFixed(1)} pts</span><span class="muted">${x.beta >= 0 ? "↑" : "↓"} ${Math.abs(x.beta).toFixed(2)} SD · p = ${x.p.toFixed(2)}</span></div>`).join("")}</div>
    <p class="caption">Each column adds features to the one before; effects are % change in the currency per unit (dummies: yes vs no). Standard errors clustered by country in brackets; * p &lt; 0.1, ** p &lt; 0.05, *** p &lt; 0.01. Mandate = the governing coalition's seat share where known (ParlGov for parliamentary democracies, a few sourced cases such as Mexico), otherwise the largest party's share (IPU).</p>`;
}

// By party family (regression with controls) and by individual party (averages)
function renderEfxParties() {
  const P = efx.d.parties, el = document.getElementById("efx-parties");
  if (!P || !el) return;
  document.querySelectorAll("#efx-pw button").forEach((b) => b.classList.toggle("on", b.dataset.efp === efx.pw));
  const F = P.families[efx.pw];
  let html = "";
  if (F) {
    const c = F.model.coef, fams = P.family_list.filter((f) => F.families[f]);
    const sig = fams.filter((f) => c[f] && c[f].p < 0.1);
    html += `<p>${esc(EFX_SHORT[efx.pw])}: compared with elections won by <strong>conservative</strong> parties, holding fixed supermajorities, market fear, inflation${efx.pw.startsWith("post") ? " and the trend before" : ""} and whether the party in power changed (${F.model.n} elections). ${
      sig.length ? sig.map((f) => `<strong>${esc(f.toLowerCase())}</strong> wins: ${efxP(c[f].b)} (p = ${c[f].p.toFixed(2)}${F.families[f].n < 10 ? `, only ${F.families[f].n} elections` : ""})`).join("; ") + "." : "no party family differs clearly from conservatives."}
      ${c["Supermajority"] ? ` A supermajority, whoever wins it: ${efxP(c["Supermajority"].b)} (p = ${c["Supermajority"].p.toFixed(2)}).` : ""}</p>
      <div class="table-scroll"><table class="efx-ct"><thead><tr><th>Party family that took or kept power</th><th class="num">Elections</th><th class="num">Countries</th><th class="num">Average move</th><th class="num">Effect vs conservatives, with controls</th></tr></thead><tbody>
      ${fams.map((f) => { const s = F.families[f], k = c[f];
        return `<tr><td>${esc(f)}${s.n < 10 ? ' <span class="muted small">(few cases)</span>' : ""}</td><td class="num">${s.n}</td><td class="num">${s.countries}</td><td class="num">${efxP(s.mean)}</td>
          <td class="num">${f === F.baseline ? '<span class="muted">baseline</span>' : k ? `${k.b > 0 ? "+" : ""}${k.b.toFixed(2)}<sup>${efxStars(k.p)}</sup> <span class="muted">(${k.se.toFixed(2)})</span>` : '<span class="muted">too few</span>'}</td></tr>`; }).join("")}</tbody></table></div>`;
  }
  const cols = [["party", "Party"], ["n", "Elections won"], ["took", "Took power"], ["pre3", "3 m before"], ["jump1", "Next day"], ["post3", "3 m after"], ["post12", "12 m after"]];
  const val = (r, k) => (k === "party" ? r.party || "" : k === "took" ? r.took_power : r[k]);
  const rows = P.parties.slice().sort((a, b) => {
    const va = val(a, efx.psort.k), vb = val(b, efx.psort.k);
    if (va == null) return 1;
    if (vb == null) return -1;
    return (efx.psort.asc ? 1 : -1) * (typeof va === "string" ? va.localeCompare(vb) : va - vb);
  });
  html += `<h4 style="margin:16px 0 6px">Every party that won at least two elections <span class="muted">(${P.parties.length})</span></h4>
    <div class="table-scroll so-table" id="efx-ptable"><table><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${k === "party" ? "" : "num"}${efx.psort.k === k ? " sorted" + (efx.psort.asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r) => `<tr><td><span class="flag">${esc(r.flag || "")}</span>${esc(r.party)} <span class="muted small">${esc(r.family || "unclassified")} · ${esc(r.years.join(", "))}</span></td>
      <td class="num">${r.n}</td><td class="num">${r.took_power}</td><td class="num">${efxP(r.pre3)}</td><td class="num">${efxP(r.jump1, 2)}</td><td class="num">${efxP(r.post3)}</td><td class="num">${efxP(r.post12)}</td></tr>`).join("")}</tbody></table></div>
    <p class="caption">Averages over the elections each party won (kept or took power), trade-weighted currency, + = stronger. “Took power” = the party was not in office before the vote. Party families come from each party's ideology in Wikidata (e.g. right-wing populism or national conservatism → nationalist-populist right; social democracy → social democratic; Christian democracy in Europe → Christian democratic), with sourced corrections; families are fixed per party, so a party that changed over time is classified by its current profile.</p>`;
  el.innerHTML = html;
}
