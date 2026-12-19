"use strict";
/* Mexico > Remittances: the early monthly estimate of remittances to Mexico, made before Banco de México publishes.
   Data: data/remittances.json, a copy of data/raw/remittances.json (scripts/remittances.py, its own daily workflow)
   without the long input series; scripts/fetch_all.py writes the copy. This page only shows the results: the formula
   and its pass rule were fixed on 2026-12-14 and are never changed here. Uses esc() from app.js. */

const RM = { d: null, loading: null };
const RM_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const RM_MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const RM_MODEL = {
  "last": "Last month only (the rule to beat)",
  "last+jobs": "Last month + US jobs",
  "last+wages": "Last month + US wages",
  "last+peso": "Last month + peso",
  "last+guatemala": "Last month + Guatemala",
  "formula without Guatemala": "Full formula without Guatemala",
  "formula": "Full formula",
  "extra: formula + El Salvador": "Extra test: full formula + El Salvador",
  "extra: formula + California and Texas": "Extra test: full formula + California and Texas jobs",
  "same growth": "Same growth as last month",
};
const RM_SIGNAL = {
  last: ["Remittances, last month known", "12-month growth"],
  jobs: ["US jobs: Hispanic or Latino employment", "12-month growth"],
  wages: ["US wages: weekly earnings in construction", "12-month growth"],
  peso: ["Peso: pesos per dollar, change in the last month", "+ = weaker peso"],
  guatemala: ["Guatemala's remittances (helper)", "12-month growth"],
};

const rmSgn = (v, d = 1) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d));
const rmMonth = (m) => (m ? `${RM_MONTH[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}` : "–");
const rmDay = (s) => (s ? `${+s.slice(8, 10)} ${RM_MON[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : "–");
const rmUSD = (v) => (v == null ? "–" : "US$" + Math.round(v).toLocaleString("en-US") + " M");

function rmLoad() {
  if (RM.loading) return RM.loading;
  RM.loading = fetch("data/remittances.json", { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }).then((d) => { RM.d = d; rmRender(); }).catch(() => {
    document.getElementById("rm-kpis").innerHTML = '<div class="panel empty">Remittances data not available yet.</div>';
  });
  return RM.loading;
}

function rmRender() {
  const d = RM.d, est = (d.estimates || [])[d.estimates.length - 1], scores = d.scores || [];
  const head = est && est.models ? est.models[est.headline] : null;
  document.getElementById("rm-asof").textContent = `Last saved ${rmDay(d.updated)}`;
  document.getElementById("rm-kpis").innerHTML = est && head ? `
    <div class="kpi"><div class="v">${rmSgn(head.growth)}%</div><div class="l">${esc(rmMonth(est.month))} against a year before: our estimate</div></div>
    <div class="kpi"><div class="v">${rmUSD(head.usd_million)}</div><div class="l">likely ${rmUSD(head.usd_low)} to ${rmUSD(head.usd_high)} (8 times in 10 in past tests)</div></div>
    <div class="kpi"><div class="v">${rmDay(est.official_release_expected)}</div><div class="l">Banxico's figure expected. Our estimate was saved on ${rmDay(est.saved_at)}</div></div>
    <div class="kpi"><div class="v">${scores.length}</div><div class="l">${scores.length === 1 ? "month" : "months"} scored against Banxico's figure</div></div>`
    : '<div class="panel empty">No estimate saved yet.</div>';
  document.getElementById("rm-errors").innerHTML = Object.keys(d.errors || {}).length
    ? `<p class="mx-tag warn">Some sources failed on the last run: ${Object.keys(d.errors).map(esc).join(", ")}. Older copies were used.</p>` : "";
  rmHow(est); rmTests(); rmFirst(); rmScores(); rmNotes();
}

/* the formula, with today's value of each signal and what it adds to the estimate */
function rmHow(est) {
  const el = document.getElementById("rm-how");
  const m = est && est.models && est.models[est.headline];
  if (!m || !m.coefficients) { el.innerHTML = '<p class="empty">No estimate saved yet.</p>'; return; }
  const c = m.coefficients, rows = [];
  let sum = c.constant || 0;
  for (const k of Object.keys(RM_SIGNAL)) {
    if (c[k] == null || est.signals[k] == null) continue;
    const add = c[k] * est.signals[k];
    sum += add;
    rows.push(`<tr><td>${esc(RM_SIGNAL[k][0])} <span class="muted">(${esc(RM_SIGNAL[k][1])})</span></td>
      <td>${rmSgn(est.signals[k], 2)}%</td><td>× ${rmSgn(c[k], 3)}</td><td class="${add >= 0 ? "pos" : "neg"}">${rmSgn(add, 2)}</td></tr>`);
  }
  el.innerHTML = `<p class="intro"><strong>Remittances growth = last month + US jobs + US wages + peso change + Guatemala</strong></p>
    <p class="muted intro">About 97% of Mexico's remittances come from the US, so US signals lead. Guatemala's money never reaches the peso market:
      it is only a clue, because workers in the US send it too and it is published sooner. Each signal is multiplied by its weight, fitted on past
      months, and the results are added up.</p>
    <div class="table-scroll"><table><thead><tr><th>Signal</th><th>Value now</th><th>Weight</th><th>Adds</th></tr></thead><tbody>
      ${rows.join("")}
      <tr><td>Starting point (constant)</td><td></td><td></td><td class="${(c.constant || 0) >= 0 ? "pos" : "neg"}">${rmSgn(c.constant || 0, 2)}</td></tr>
      <tr><td><strong>Estimate: growth against a year before</strong></td><td></td><td></td><td><strong>${rmSgn(sum, 2)}%</strong></td></tr>
    </tbody></table></div>
    <p class="muted" style="margin-top:8px">Fixed on ${rmDay(d_fixed())}, before any of the new signals was tested. It is never tuned to the results.</p>`;
}
const d_fixed = () => (RM.d.spec && RM.d.spec.fixed_on) || null;

/* the past test: each version against "last month only" */
function rmTests() {
  const t = RM.d.tests, el = document.getElementById("rm-tests");
  if (!t || !t.table) { el.innerHTML = '<p class="empty">No test results yet.</p>'; return; }
  const base = t.table.find((r) => r.model === "last");
  const pass = RM.d.formula_beats_last_month;
  el.innerHTML = `<p class="intro">${pass
      ? "<strong>Yes.</strong> The full formula was closer to Banxico's figures than using last month alone, both over the full history and since 2022."
      : "<strong>No.</strong> The full formula was not clearly closer to Banxico's figures than using last month alone, so last month alone is the better guide."}</p>
    <p class="muted intro">Each month from ${rmMonth(t.from)} to ${rmMonth(t.to)} (${t.months} months) was estimated using only earlier months, then compared
      with Banxico's figure. Error = the typical miss in points of 12-month growth: lower is better. US figures are those first published; remittances
      and Guatemala use today's figures.</p>
    <div class="table-scroll"><table><thead><tr><th>Version</th><th>Error, full history</th><th>Error since 2022</th><th>Beats "last month only"?</th></tr></thead><tbody>
    ${t.table.map((r) => {
      const better = (v, b) => (b == null || r.model === "last" ? "" : v < b ? "pos" : "neg");
      const verdict = r.model === "last" ? '<span class="muted">rule to beat</span>' : r.beats ? '<span class="mx-tag strong">yes</span>' : '<span class="mx-tag">no</span>';
      const bold = r.model === "formula" ? "strong" : "span";
      return `<tr><td><${bold}>${esc(RM_MODEL[r.model] || r.model)}</${bold}></td><td class="${better(r.full, base && base.full)}">${r.full.toFixed(2)}</td>
        <td class="${better(r.since_2022, base && base.since_2022)}">${r.since_2022.toFixed(2)}</td><td>${verdict}</td></tr>`;
    }).join("")}</tbody></table></div>
    <p class="muted" style="margin-top:8px">To count as "yes", a version must have a lower error than "last month only" in both periods, and a gain over the
      full history that is unlikely to be luck (Diebold-Mariano t above 1.645). Only the full formula is used for the estimate; the other rows show
      what each signal adds.${t.guatemala_adds ? ` Adding Guatemala to the formula helped: t = ${t.guatemala_adds.dm_t_full.toFixed(2)} over the full history,
      ${t.guatemala_adds.dm_t_since_2022.toFixed(2)} since 2022.` : ""}</p>`;
}

/* who moves first: the peso or remittances */
function rmFirst() {
  const w = RM.d.who_moves_first, el = document.getElementById("rm-first");
  if (!w) { el.innerHTML = '<p class="empty">Not computed yet.</p>'; return; }
  const pr = w.peso_then_remittances, rp = w.remittances_then_peso;
  const clear = (p) => (p < 0.05 ? '<span class="mx-tag strong">clear</span>' : '<span class="mx-tag">not clear</span>');
  el.innerHTML = `<div class="mx-cards">
      <div><strong>The peso moves first</strong><span>The peso's past moves help predict remittances in the next months.</span>
        <span>p ${pr.p_value < 0.001 ? "below 0.001" : "= " + pr.p_value.toFixed(3)} ${clear(pr.p_value)}</span></div>
      <div><strong>Remittances move first</strong><span>Remittances' past moves help predict the peso in the next months.</span>
        <span>p = ${rp.p_value.toFixed(2)} ${clear(rp.p_value)}</span></div>
      <div><strong>Same month</strong><span>A weaker peso came with faster remittance growth: correlation ${rmSgn(w.same_month_correlation, 2)}.</span></div>
    </div>
    <p class="muted" style="margin-top:8px">This fits the idea that a cheap peso draws more remittances, rather than remittances moving the peso.
      A p below 0.05 counts as clear. Timing alone does not prove cause.</p>`;
}

/* each saved estimate against Banxico's figure, once it is published */
function rmScores() {
  const s = RM.d.scores || [], el = document.getElementById("rm-scores");
  const next = (RM.d.estimates || []).slice(-1)[0];
  if (!s.length) {
    el.innerHTML = `<p class="empty">No month scored yet. The first score comes after Banxico publishes ${esc(rmMonth(next && next.month))}, expected
      on ${rmDay(next && next.official_release_expected)}. Every estimate is saved before that day and never edited.</p>`;
    return;
  }
  const keys = Object.keys(s[0]);
  el.innerHTML = `<div class="table-scroll"><table><thead><tr>${keys.map((k) => `<th>${esc(k.replace(/_/g, " "))}</th>`).join("")}</tr></thead><tbody>${
    s.map((r) => `<tr>${keys.map((k) => `<td>${esc(typeof r[k] === "object" && r[k] !== null ? JSON.stringify(r[k]) : r[k] ?? "–")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* notes that never enter the formula */
function rmNotes() {
  const n = RM.d.notes, el = document.getElementById("rm-notes");
  if (!n) { el.innerHTML = ""; return; }
  const err = (v) => (v == null ? "–" : `${Math.abs(v).toFixed(2)} points too ${v < 0 ? "high" : "low"}`);
  el.innerHTML = `<ul>
      ${(n.events || []).map((e) => `<li>${esc(e)}</li>`).join("")}
      ${n.mean_error_2025 != null ? `<li>In past tests, the estimates were on average ${err(n.mean_error_2025)} in 2025, and ${err(n.mean_error_2026)} in 2026.</li>` : ""}
    </ul>
    <p class="muted">${esc(n.use || "")}</p>`;
}

(function rmInit() {
  document.addEventListener("tabshow", (ev) => { if (ev.detail.name === "remittances") rmLoad(); });
  const go = () => { if (typeof tabState !== "undefined" && tabState.active === "remittances") rmLoad(); };
  if (document.readyState === "complete") go(); else addEventListener("load", go);
})();
