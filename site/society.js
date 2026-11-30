"use strict";
/* Five tabs built from data/society.json (scripts/society.py):
   costs (insurance, accidents, having a baby) · mood (anger vs reality) · education ·
   happiness · unhappiness. Each tab: a sortable comparison table, a country detail panel,
   and a "how it is measured / who measures it" section.
   Uses esc, na, compact, fmtDate, dl from app.js; tabState / setTabSub from tabs.js. */

const so = { data: null, by: {}, sel: {}, sort: {} };
const soN = (v, d = 1) => (v == null ? na : (+v).toFixed(d));
const soV = (x, d = 1) => (x == null ? na : typeof x === "object" ? soN(x.value, d) : soN(x, d));
const soY = (x) => (x && typeof x === "object" && x.year ? ` <span class="muted">(${x.year})</span>` : "");
const soUsd = (v) => (v == null ? na : "$" + compact.format(v));
const raw = (x) => (x == null ? null : typeof x === "object" ? x.value : x);

function soTip(html, ev) {
  const t = document.getElementById("tip");
  t.innerHTML = html; t.hidden = false;
  const w = t.offsetWidth, h = t.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
  t.style.left = Math.max(8, x) + "px"; t.style.top = Math.max(8, y) + "px";
}
const soTipHide = () => { document.getElementById("tip").hidden = true; };

/* ---------------- column definitions per tab ---------------- */
const SO_TABS = {
  costs: {
    def: "costs", sort: "ins",
    cols: [
      ["ins", "Insurance spend / person", (c) => raw(c.costs.ins_density_total), (c) => soUsd(raw(c.costs.ins_density_total))],
      ["insgdp", "Insurance % of GDP", (c) => raw(c.costs.ins_penetration), (c) => soV(c.costs.ins_penetration)],
      ["oop", "Health costs paid by patients / person", (c) => c.costs.oop_pc, (c) => soUsd(c.costs.oop_pc)],
      ["acc", "Biggest injury killer", (c) => c.costs.accidents[0]?.cause, (c) => esc(c.costs.accidents[0]?.cause || "—")],
      ["inj", "Injury deaths / 100k", (c) => c.costs.injury_total_rate, (c) => soN(c.costs.injury_total_rate, 0)],
      ["road", "Road deaths cost, % GDP", (c) => c.costs.road_cost_gdp, (c) => soN(c.costs.road_cost_gdp, 2)],
      ["child", "Childcare, % of family income", (c) => raw(c.costs.childcare), (c) => soV(c.costs.childcare, 0)],
      ["leave", "Paid maternity leave (days)", (c) => raw(c.costs.maternity_leave_days), (c) => soV(c.costs.maternity_leave_days, 0)],
    ],
  },
  mood: {
    def: "mood", sort: "gap",
    cols: [
      ["distrust", "Distrust government %", (c) => c.mood.distrust, (c) => soN(c.mood.distrust, 0)],
      ["pred", "Expected from conditions %", (c) => c.mood.predicted, (c) => soN(c.mood.predicted, 0)],
      ["gap", "Anger gap (pp)", (c) => c.mood.gap, (c) => (c.mood.gap == null ? na : `<span class="${c.mood.gap > 0 ? "neg" : "pos"}">${c.mood.gap > 0 ? "+" : "−"}${Math.abs(c.mood.gap).toFixed(0)}</span>`)],
      ["misery", "Misery index", (c) => c.mood.misery, (c) => soN(c.mood.misery)],
      ["corr", "Control of corruption", (c) => raw(c.mood.corruption), (c) => soV(c.mood.corruption, 2)],
      ["voice", "Voice & accountability", (c) => raw(c.mood.voice), (c) => soV(c.mood.voice, 2)],
      ["gini", "Inequality (Gini)", (c) => raw(c.mood.gini), (c) => soV(c.mood.gini, 0)],
    ],
  },
  education: {
    def: "education", sort: "lays",
    cols: [
      ["spend", "Spending % GDP", (c) => raw(c.education.edu_spend), (c) => soV(c.education.edu_spend)],
      ["years", "Years of school (adults)", (c) => raw(c.education.school_years), (c) => soV(c.education.school_years)],
      ["lays", "Years of real learning", (c) => raw(c.education.lays), (c) => soV(c.education.lays)],
      ["test", "Test scores (300–625)", (c) => raw(c.education.test_scores), (c) => soV(c.education.test_scores, 0)],
      ["poverty", "Can't read at 10 %", (c) => raw(c.education.learning_poverty), (c) => soV(c.education.learning_poverty, 0)],
      ["tertiary", "University enrolment %", (c) => raw(c.education.tertiary_enrol), (c) => soV(c.education.tertiary_enrol, 0)],
      ["ba", "Adults with a degree %", (c) => raw(c.education.bachelor), (c) => soV(c.education.bachelor, 0)],
      ["neet", "Youth not in work or study %", (c) => raw(c.education.neet), (c) => soV(c.education.neet, 0)],
    ],
  },
  happiness: {
    def: "happiness", sort: "score",
    cols: [
      ["rank", "World rank", (c) => c.happiness.whr?.rank, (c) => (c.happiness.whr?.rank ? "#" + c.happiness.whr.rank : na)],
      ["score", "Life evaluation (0–10)", (c) => c.happiness.whr?.score, (c) => soN(c.happiness.whr?.score, 2)],
      ["happy", "Say they're happy %", (c) => raw(c.happiness.happy_share), (c) => soV(c.happiness.happy_share, 0)],
      ["social", "Explained by social support", (c) => c.happiness.whr?.parts["Someone to count on"], (c) => soN(c.happiness.whr?.parts["Someone to count on"], 2)],
      ["income", "Explained by income", (c) => c.happiness.whr?.parts["Income (GDP per person)"], (c) => soN(c.happiness.whr?.parts["Income (GDP per person)"], 2)],
      ["resid", "Unexplained (+ baseline)", (c) => c.happiness.whr?.parts["Baseline + unexplained"], (c) => soN(c.happiness.whr?.parts["Baseline + unexplained"], 2)],
    ],
  },
  unhappiness: {
    def: "unhappiness", sort: "unhappy",
    cols: [
      ["unhappy", "Say they're not happy %", (c) => raw(c.unhappiness.unhappy_share), (c) => soV(c.unhappiness.unhappy_share, 0)],
      ["suicide", "Suicides / 100k", (c) => raw(c.unhappiness.suicide), (c) => soV(c.unhappiness.suicide)],
      ["homicide", "Homicides / 100k", (c) => raw(c.unhappiness.homicide), (c) => soV(c.unhappiness.homicide)],
      ["misery", "Misery index", (c) => c.unhappiness.misery, (c) => soN(c.unhappiness.misery)],
      ["distrust", "Distrust government %", (c) => c.unhappiness.distrust, (c) => soN(c.unhappiness.distrust, 0)],
      ["ladder", "Life evaluation (0–10)", (c) => c.unhappiness.low_ladder, (c) => soN(c.unhappiness.low_ladder, 2)],
    ],
  },
};

async function initSociety() {
  try {
    so.data = await fetch("data/society.json", { cache: "no-cache" }).then((r) => r.json());
  } catch {
    for (const t of Object.keys(SO_TABS)) document.getElementById("pane-" + t)?.insertAdjacentHTML("afterbegin", '<div class="panel empty">Data not available yet.</div>');
    return;
  }
  for (const c of so.data.countries) so.by[c.iso3] = c;
  for (const [tab, cfg] of Object.entries(SO_TABS)) {
    so.sel[tab] = "USA";
    so.sort[tab] = { k: cfg.sort, asc: tab === "unhappiness" ? false : false };
    const pane = document.getElementById("pane-" + tab);
    if (!pane) continue;
    pane.addEventListener("click", (ev) => {
      const th = ev.target.closest("th[data-k]");
      if (th) { const k = th.dataset.k; so.sort[tab] = { k, asc: so.sort[tab].k === k ? !so.sort[tab].asc : false }; renderSoTable(tab); return; }
      const el = ev.target.closest("[data-so]");
      if (!el) return;
      so.sel[tab] = el.dataset.so;
      setTabSub(so.sel[tab]);
      renderSoTable(tab); renderSoDetail(tab); renderSoCharts(tab);
      document.getElementById(`so-${tab}-detail`).scrollIntoView({ behavior: "smooth", block: "start" });
    });
    pane.addEventListener("mouseleave", soTipHide);
    renderSoTable(tab);
  }
  const show = (name, sub) => {
    if (!SO_TABS[name]) return;
    if (sub && so.by[sub]) so.sel[name] = sub;
    renderSoTable(name); renderSoDetail(name); renderSoCharts(name);
  };
  show(tabState.active, tabState.sub);
  document.addEventListener("tabshow", (ev) => show(ev.detail.name, ev.detail.sub));
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (SO_TABS[tabState.active]) renderSoCharts(tabState.active); }, 150); });
}

function renderSoTable(tab) {
  const cfg = SO_TABS[tab], el = document.getElementById(`so-${tab}-table`);
  if (!el) return;
  const { k, asc } = so.sort[tab];
  const col = cfg.cols.find((c) => c[0] === k) || cfg.cols[0];
  const rows = so.data.countries.slice().sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    const r = typeof va === "string" ? va.localeCompare(vb) : va - vb;
    return asc ? r : -r;
  });
  el.innerHTML = `<table><thead><tr><th>Country</th>${cfg.cols.map(([key, label]) =>
    `<th data-k="${key}" class="num${key === k ? " sorted" + (asc ? " asc" : "") : ""}">${esc(label)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((c) => `<tr data-so="${esc(c.iso3)}" class="${c.iso3 === so.sel[tab] ? "on" : ""}">
      <td><span class="flag">${esc(c.flag || "")}</span>${esc(c.name)}</td>${cfg.cols.map((cl) => `<td class="num">${cl[3](c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function soHead(c, sub) {
  return `<div class="bd-head"><span class="bd-flag">${esc(c.flag || "")}</span><div><h2>${esc(c.name)}</h2><div class="muted">${sub}</div></div></div>`;
}
const soStat = (l, v) => `<div><span class="l">${esc(l)}</span><span class="v">${v}</span></div>`;

function renderSoDetail(tab) {
  const c = so.by[so.sel[tab]], el = document.getElementById(`so-${tab}-detail`);
  if (!c || !el) return;
  if (tab === "costs") {
    const k = c.costs;
    const maxR = Math.max(...k.accidents.map((a) => a.rate), 1);
    const KIND = { "Suicide (self-harm)": "Intentional", "Violence (homicide)": "Intentional", "War and conflict": "Intentional" };
    el.innerHTML = soHead(c, "Insurance, health bills, the most likely fatal injuries, and the cost of having a child") + `
      <div class="bd-stats">
        ${soStat("Insurance premiums per person", soUsd(raw(k.ins_density_total)) + soY(k.ins_density_total))}
        ${soStat("…of which life / non-life", `${soUsd(raw(k.ins_density_life))} / ${soUsd(raw(k.ins_density_nonlife))}`)}
        ${soStat("Health spending per person", soUsd(k.health_spend_pc))}
        ${soStat("Paid by patients out of pocket", `${soUsd(k.oop_pc)} <span class="muted">${soN(k.oop_share, 0)}% of health spending</span>`)}
      </div>
      <div class="two">
        <div><h3>What kills people through injury <span class="muted">(deaths per 100,000 people, WHO ${k.ghe_year || ""})</span></h3>
          <div class="bars">${k.accidents.map((a) => `<div class="bar-row">
            <span class="bl">${esc(a.cause)}${KIND[a.cause] ? ' <span class="badge">intentional</span>' : ""}</span>
            <span class="bt"><span class="bf ${KIND[a.cause] ? "im" : "ex"}" style="width:${(100 * a.rate) / maxR}%"></span></span>
            <span class="bp">${a.rate.toFixed(1)}</span><span class="bv">${compact.format(a.deaths)}</span></div>`).join("") || '<div class="empty">No WHO estimates.</div>'}</div>
          <p class="caption">Right-hand figure: deaths per year. "Other accidents" groups unintentional injuries WHO does not split out (e.g. suffocation, animal bites, exposure).
            Estimated value of lives lost on the roads: <strong>${soN(k.road_cost_gdp, 2)}% of GDP</strong> a year (deaths × a value per life of 70× income per person, the rule of thumb used by the World Bank and iRAP; injuries and property damage would add more).</p></div>
        <div><h3>Having a baby</h3>${dl([
          ["Childcare for two toddlers", raw(k.childcare) != null ? `${soV(k.childcare, 0)}% of a two-earner family's income${soY(k.childcare)}` : '<span class="muted">not in the OECD model</span>'],
          ["Paid maternity leave", raw(k.maternity_leave_days) != null ? `${soV(k.maternity_leave_days, 0)} days (${(raw(k.maternity_leave_days) / 7).toFixed(0)} weeks)${soY(k.maternity_leave_days)}` : (c.iso3 === "USA" ? "None nationally (some states and employers pay)" : na)],
          ["Births per woman", soV(k.fertility) + soY(k.fertility) + ' <span class="muted">2.1 keeps a population stable</span>'],
          ["Mothers dying in childbirth", raw(k.maternal) != null ? `${soN(raw(k.maternal), 0)} per 100,000 births` : na],
          ["Who pays the hospital bill", c.iso3 === "USA" ? "Families with employer insurance pay on average <strong>$2,743</strong> out of pocket for pregnancy, birth and postpartum care (total cost $20,416), plus $475 for the newborn (Peterson-KFF, 2025)."
            : `Patients pay ${soN(k.oop_share, 0)}% of all health costs directly; where that share is low, birth in a public hospital is mostly free at the point of use.`],
        ])}</div>
      </div>`;
  } else if (tab === "mood") {
    const m = c.mood, mm = so.data.mood_model;
    el.innerHTML = soHead(c, "How angry people are with their government, compared with how the country is actually doing") + `
      <div class="bd-stats">
        ${soStat("Don't trust the national government", m.distrust != null ? m.distrust.toFixed(0) + "%" + (m.distrust_year ? ` <span class="muted">(${m.distrust_year})</span>` : "") : na)}
        ${soStat("Expected from its conditions", m.predicted != null ? m.predicted.toFixed(0) + "%" : na)}
        ${soStat("Anger gap", m.gap == null ? na : `<span class="${m.gap > 0 ? "neg" : "pos"}">${m.gap > 0 ? "+" : "−"}${Math.abs(m.gap).toFixed(0)} pp</span> <span class="muted">${m.gap > 5 ? "angrier than reality suggests" : m.gap < -5 ? "calmer than reality suggests" : "about as expected"}</span>`)}
        ${soStat("Misery index", m.misery != null ? m.misery.toFixed(1) + ' <span class="muted">unemployment + inflation</span>' : na)}
      </div>
      <p>${m.gap == null ? "No survey of trust in government is available for this country." :
        `In this country ${m.distrust.toFixed(0)}% of people say they do not trust the national government. Countries with similar income, unemployment, inflation and corruption average about ${m.predicted.toFixed(0)}%.
        ${m.gap > 5 ? "People are angrier than the economic and governance numbers alone would predict, which usually points to things the model leaves out: polarisation, inequality, scandals, or expectations that rose faster than reality." : m.gap < -5 ? "People are more forgiving than the numbers predict, often a sign of strong institutions, social cohesion, or (in less free countries) limits on saying you distrust the government." : "The level of distrust is in line with how the country is doing."}`}</p>
      <p class="muted small">Model fitted on ${mm?.n ?? "—"} countries; the outcomes explain only ${mm?.r2 != null ? Math.round(mm.r2 * 100) : "—"}% of the differences in distrust, so most anger is about something other than these numbers.</p>`;
  } else if (tab === "education") {
    const e = c.education;
    el.innerHTML = soHead(c, "How much a country invests in education and how much children actually learn") + `
      <div class="bd-stats">
        ${soStat("Public spending on education", soV(e.edu_spend) + "% of GDP" + soY(e.edu_spend))}
        ${soStat("Average years in school (adults 15–64)", soV(e.school_years) + soY(e.school_years))}
        ${soStat("Expected years of school (children)", soV(e.expected_years) + soY(e.expected_years))}
        ${soStat("…adjusted for how much they learn", soV(e.lays) + soY(e.lays) + ' <span class="muted">years of real learning</span>')}
        ${soStat("Harmonised test score", soV(e.test_scores, 0) + soY(e.test_scores) + ' <span class="muted">625 = top, 300 = minimum</span>')}
        ${soStat("10-year-olds who can't read a simple text", soV(e.learning_poverty, 0) + "%" + soY(e.learning_poverty))}
        ${soStat("Pupils per primary teacher", soV(e.pupil_teacher, 0) + soY(e.pupil_teacher))}
        ${soStat("Adults with a bachelor's degree", soV(e.bachelor, 0) + "%" + soY(e.bachelor))}
        ${soStat("Young people not in work, school or training", soV(e.neet, 0) + "%" + soY(e.neet))}
      </div>`;
  } else if (tab === "happiness") {
    const w = c.happiness.whr;
    el.innerHTML = soHead(c, "World Happiness Report and World Values Survey") + `
      <div class="bd-stats">
        ${soStat("World Happiness Report rank", w ? `#${w.rank} of ${so.data.whr_countries}` : na)}
        ${soStat("Life evaluation (0–10)", w ? `${w.score.toFixed(2)} <span class="muted">95% range ${w.low.toFixed(2)}–${w.high.toFixed(2)}</span>` : na)}
        ${soStat("Say they are very or rather happy", soV(c.happiness.happy_share, 0) + "%" + soY(c.happiness.happy_share))}
      </div>
      <div class="two"><div><h3>Life evaluation over time</h3><div class="chart" id="so-hap-trend"></div></div>
      <div><h3>What explains the score <span class="muted">(points of the 0–10 ladder)</span></h3>${w ? `<div class="bars">${Object.entries(w.parts).map(([k, v], i) => `
        <div class="bar-row"><span class="bl">${esc(k)}</span><span class="bt"><span class="bf" style="background:var(--p${i + 1});width:${(100 * Math.max(0, v || 0)) / 3.5}%"></span></span><span class="bp">${soN(v, 2)}</span><span class="bv"></span></div>`).join("")}</div>
        <p class="caption">The six factors are estimated from how much each predicts life evaluations across all countries. They explain about three quarters of the differences between countries; the rest is the "unexplained" part.</p>` : '<div class="empty">Not in the 2026 report.</div>'}</div></div>`;
  } else if (tab === "unhappiness") {
    const u = c.unhappiness;
    el.innerHTML = soHead(c, "Signals of unhappiness and distress") + `
      <div class="bd-stats">
        ${soStat("Say they are not very or not at all happy", soV(u.unhappy_share, 0) + "%" + soY(u.unhappy_share))}
        ${soStat("Suicides per 100,000 (age-standardised)", soV(u.suicide) + soY(u.suicide))}
        ${soStat("Homicides per 100,000", soV(u.homicide) + soY(u.homicide))}
        ${soStat("Misery index", u.misery != null ? u.misery.toFixed(1) : na)}
        ${soStat("Distrust national government", u.distrust != null ? u.distrust.toFixed(0) + "%" : na)}
        ${soStat("Life evaluation (0–10)", soN(u.low_ladder, 2))}
      </div>`;
  }
}

function renderSoCharts(tab) {
  if (tab === "happiness") {
    renderHapStack();
    const c = so.by[so.sel.happiness], box = document.getElementById("so-hap-trend");
    if (box && c) soLine(box, c.happiness.ladder_trend, (v) => v.toFixed(1));
  }
  if (tab === "mood") renderMoodScatter();
  if (tab === "education") renderEduGap();
}

function soLine(box, pts, fmt) {
  if (!box.clientWidth) return;
  if (!pts || pts.length < 2) { box.innerHTML = '<div class="empty">No series.</div>'; return; }
  const W = box.clientWidth, H = 170, m = { t: 10, r: 40, b: 22, l: 30 };
  const x = d3.scaleLinear().domain(d3.extent(pts, (p) => p[0])).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain(d3.extent(pts, (p) => p[1])).nice().range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Life evaluation by year");
  svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data(y.ticks(4)).join("text").attr("x", m.l - 5).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text(fmt);
  svg.append("g").attr("class", "xax").selectAll("text").data(x.ticks(5).filter(Number.isInteger)).join("text").attr("x", x).attr("y", H - 5).attr("text-anchor", "middle").text((v) => v);
  svg.append("path").datum(pts).attr("class", "series").attr("stroke", "var(--k-pres)").attr("d", d3.line().x((p) => x(p[0])).y((p) => y(p[1])));
  const lp = pts.at(-1);
  svg.append("text").attr("class", "dlabel").attr("x", x(lp[0]) + 5).attr("y", y(lp[1]) + 4).text(fmt(lp[1]));
  svg.selectAll("circle.pt").data(pts).join("circle").attr("cx", (p) => x(p[0])).attr("cy", (p) => y(p[1])).attr("r", 8).attr("fill", "transparent")
    .on("mousemove", (ev, p) => soTip(`<strong>${p[0]}</strong><br>${fmt(p[1])}`, ev)).on("mouseleave", soTipHide);
  box.replaceChildren(svg.node());
}

const HAP_PARTS = ["Income (GDP per person)", "Someone to count on", "Healthy life expectancy", "Freedom to make life choices", "Generosity", "Low corruption", "Baseline + unexplained"];
function renderHapStack() {
  const el = document.getElementById("so-hap-stack");
  if (!el) return;
  document.getElementById("so-hap-legend").innerHTML = HAP_PARTS.map((p, i) => `<span><span class="sw" style="background:var(--p${i + 1})"></span>${esc(p)}</span>`).join("");
  const rows = so.data.countries.filter((c) => c.happiness.whr).sort((a, b) => b.happiness.whr.score - a.happiness.whr.score);
  el.innerHTML = rows.map((c) => {
    const w = c.happiness.whr;
    return `<button class="stack-row${c.iso3 === so.sel.happiness ? " on" : ""}" data-so="${esc(c.iso3)}">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span> ${esc(c.name)} <span class="muted">#${w.rank}</span></span>
      <span class="stack">${HAP_PARTS.map((p, i) => { const v = Math.max(0, w.parts[p] || 0); return `<span class="seg" style="width:${v * 10}%;background:var(--p${i + 1})" data-tip="${esc(p)}|${(w.parts[p] ?? 0).toFixed(2)}"></span>`; }).join("")}</span>
      <span class="bp">${w.score.toFixed(2)}</span></button>`;
  }).join("");
  el.querySelectorAll(".seg").forEach((s) => {
    s.addEventListener("mousemove", (ev) => { const [p, v] = s.dataset.tip.split("|"); soTip(`<strong>${esc(p)}</strong><br>${v} points`, ev); });
    s.addEventListener("mouseleave", soTipHide);
  });
}

function renderMoodScatter() {
  const box = document.getElementById("so-mood-scatter"), mm = so.data.mood_model;
  if (!box || !box.clientWidth || !mm) return;
  const W = box.clientWidth, H = Math.max(260, Math.min(360, W * 0.55)), m = { t: 12, r: 16, b: 34, l: 40 };
  const ours = new Set(so.data.countries.map((c) => c.iso3));
  const x = d3.scaleLinear().domain([0, 100]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, 100]).range([H - m.b, m.t]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").attr("aria-label", "Actual distrust against distrust expected from conditions");
  svg.append("g").attr("class", "grid").selectAll("line").data([0, 25, 50, 75, 100]).join("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y).attr("y2", y);
  svg.append("g").attr("class", "yax").selectAll("text").data([0, 25, 50, 75, 100]).join("text").attr("x", m.l - 6).attr("y", (v) => y(v) + 4).attr("text-anchor", "end").text((v) => v + "%");
  svg.append("g").attr("class", "xax").selectAll("text").data([0, 25, 50, 75, 100]).join("text").attr("x", x).attr("y", H - 16).attr("text-anchor", "middle").text((v) => v + "%");
  svg.append("line").attr("class", "ref").attr("x1", x(0)).attr("y1", y(0)).attr("x2", x(100)).attr("y2", y(100));
  svg.append("text").attr("class", "band-l").attr("x", W - m.r).attr("y", H - 2).attr("text-anchor", "end").text("Distrust expected from conditions →");
  svg.append("text").attr("class", "band-l").attr("x", m.l + 4).attr("y", m.t + 10).text("Actual distrust ↑ · above the line = angrier than expected");
  const flag = (iso) => so.by[iso]?.flag || "";
  for (const p of mm.points) {
    const mine = ours.has(p.iso3), on = p.iso3 === so.sel.mood;
    svg.append("circle").attr("cx", x(p.predicted)).attr("cy", y(p.actual)).attr("r", mine ? (on ? 7 : 5.5) : 3)
      .attr("fill", mine ? (p.actual > p.predicted ? "var(--k-leg)" : "var(--k-pres)") : "var(--k-other)").attr("opacity", mine ? 1 : 0.5)
      .attr("class", "hdot" + (on ? " sel" : "")).attr(mine ? "data-so" : "data-x", p.iso3).style("cursor", mine ? "pointer" : "default")
      .on("mousemove", (ev) => soTip(`<strong>${esc(flag(p.iso3))} ${esc(so.by[p.iso3]?.name || p.iso3)}</strong><br>Distrust ${p.actual.toFixed(0)}%<br>Expected ${p.predicted.toFixed(0)}%<br>Gap ${(p.actual - p.predicted > 0 ? "+" : "") + (p.actual - p.predicted).toFixed(0)} pp`, ev))
      .on("mouseleave", soTipHide);
    if (mine) svg.append("text").attr("class", "dlabel small-l").attr("x", x(p.predicted) + 7).attr("y", y(p.actual) + 4).text(p.iso3);
  }
  box.replaceChildren(svg.node());
}

function renderEduGap() {
  const el = document.getElementById("so-edu-gap");
  if (!el) return;
  const rows = so.data.countries.filter((c) => raw(c.education.lays) != null).sort((a, b) => raw(b.education.lays) - raw(a.education.lays));
  el.innerHTML = `<div class="bars">${rows.map((c) => {
    const lays = raw(c.education.lays), exp = raw(c.education.expected_years);
    return `<button class="bar-row usp${c.iso3 === so.sel.education ? " on" : ""}" data-so="${esc(c.iso3)}">
      <span class="bl"><span class="flag">${esc(c.flag || "")}</span> ${esc(c.name)}</span>
      <span class="bt">${exp != null ? `<span class="bf conc5" style="width:${(exp / 14) * 100}%"></span>` : ""}<span class="bf conc3" style="width:${(lays / 14) * 100}%"></span></span>
      <span class="bp">${lays.toFixed(1)}</span><span class="bv">${exp != null ? "of " + exp.toFixed(1) : ""}</span></button>`;
  }).join("")}</div>`;
}
