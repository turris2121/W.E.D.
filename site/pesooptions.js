"use strict";
/* Peso options tab: expected USD/MXN range, unusual strikes, weekly trend and expirations from option trades
   reported to DTCC. Data: data/pesooptions.json (scripts/pesooptions.py), summaries only.
   The public 3D graph shows groups of at least 3 trades. On localhost only, it can also show every single trade,
   when local/pesooptions-trades.json exists (python3 scripts/pesooptions.py --local). That file is never published. */

const po = { d: null, trades: null, cur: [], view: { a: -0.65, b: 0.42, z: 1 }, pts: [], hov: null, R: null, sort: { k: "t", d: -1 }, shown: 100, soon: { days: 30, side: "" }, track: "1 month" };
const PO_DAY = 864e5;
const PO_NAME = { buy: "Right to buy pesos", sell: "Right to sell pesos", unclear: "Direction unclear" };
const PO_COL = { buy: "var(--k-pres)", sell: "var(--k-leg)", unclear: "var(--k-ref)" };
const PO_SIDES = ["buy", "sell", "unclear"];
const poMs = (s) => Date.parse(s.slice(0, 10) + "T00:00:00Z");
const poDate = (t, o = { month: "short", day: "numeric", year: "numeric" }) => new Date(t).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
const poMd = (t) => poDate(t, { month: "short", day: "numeric" });
const poUsd = (u) => (u == null ? "not shown" : u === 0 ? "$0" : u >= 1e9 ? "$" + (u / 1e9).toFixed(2) + "B" : u >= 1e6 ? "$" + (u / 1e6).toFixed(1) + "M" : "$" + Math.round(u / 1e3) + "K");
const poEl = (id) => document.getElementById(id);

async function initPesoOptions() {
  const pane = poEl("pane-pesooptions");
  if (!pane) return;
  try {
    const r = await fetch("data/pesooptions.json", { cache: "no-cache" });
    if (!r.ok) throw 0;
    po.d = await r.json();
  } catch { pane.insertAdjacentHTML("afterbegin", '<div class="panel empty">Peso options data not available yet.</div>'); return; }
  const tip = document.createElement("div");
  tip.className = "tip"; tip.id = "po-tip"; tip.hidden = true;
  document.body.append(tip);
  for (const ev of ["pointerover", "focusin"]) pane.addEventListener(ev, (e) => { const h = e.target.closest("[data-po-tip]"); if (h) poTip(h.dataset.poTip.split("|"), h.getBoundingClientRect()); });
  for (const ev of ["pointerout", "focusout"]) pane.addEventListener(ev, (e) => { if (e.target.closest("[data-po-tip]")) tip.hidden = true; });
  for (const [id, k] of [["po-soon-days", "days"], ["po-soon-side", "side"]]) poEl(id).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    po.soon[k] = k === "days" ? +b.dataset.v : b.dataset.v;
    poEl(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    renderPoSoon();
  });
  poEl("po-track-h").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { po.track = b.dataset.v; renderPoTrack(); } });
  if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) await poLoadLocal();
  if (po.single || po.d.groups?.rows.length) poGraph(po.single ? "single" : "groups");
  const show = () => { renderPoTop(); renderPoRange(); renderPoExps(); renderPoOutlook(); renderPoEvents(); renderPoTrack(); renderPoBanks(); renderPoSoon(); renderPoWeeks(); if (po.trades) poDraw(); };
  if (tabState.active === "pesooptions") show();
  document.addEventListener("tabshow", (ev) => { tip.hidden = true; if (ev.detail.name === "pesooptions") show(); });
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (tabState.active === "pesooptions") show(); }, 150); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (po.trades && tabState.active === "pesooptions") poDraw(); });
}

function poTip(rows, at) { // at: a DOMRect or {left, top, width, height}
  const t = poEl("po-tip");
  t.innerHTML = `<strong>${esc(rows[0])}</strong>` + rows.slice(1).map((r) => `<br>${esc(r)}`).join("");
  t.hidden = false;
  t.style.left = Math.max(4, Math.min(at.left + at.width / 2 + 12, innerWidth - t.offsetWidth - 8)) + "px";
  t.style.top = Math.max(4, Math.min(at.top + Math.min(at.height / 2, 40) + 12, innerHeight - t.offsetHeight - 8)) + "px";
}

function renderPoTop() {
  const d = po.d, w = d.weeks[d.weeks.length - 1], m = d.ranges.find((r) => r.h === "1 month"), top = d.exps.slice().sort((a, b) => poTot(b) - poTot(a))[0];
  const share = w && w.buy + w.sell ? Math.round((100 * w.buy) / (w.buy + w.sell)) : null;
  const tiles = [
    [d.ref == null ? "—" : d.ref.toFixed(2), `Pesos per dollar${d.refDay ? " (" + poMd(poMs(d.refDay)) + ", estimated)" : ""}`],
    [m ? `${m.lo.toFixed(2)}–${m.hi.toFixed(2)}` : "—", "Expected range in 1 month (about 2-in-3 chance)"],
    [share == null ? "—" : share + "%", `Share of one-way trades that were rights to buy pesos${w ? ", week of " + poMd(poMs(w.w)) : ""}`],
    [top ? poMd(poMs(top.e)) : "—", `Largest upcoming expiration${top ? " (" + poUsd(poTot(top)) + ")" : ""}`],
  ];
  poEl("po-kpis").innerHTML = tiles.map(([v, l]) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join("");
  const old = (Date.now() - poMs(d.last)) / PO_DAY > 6;
  poEl("po-asof").innerHTML = `${old ? '<span class="warn-note-inline" style="display:inline-block">Older data: DTCC could not be read recently.</span> ' : ""}DTCC · data through ${esc(poDate(poMs(d.last)))} · updated daily`;
  const c = d.clusters;
  poEl("po-alerts").innerHTML = (c.length
    ? `<ul>${c.map((x) => `<li>Strikes near <strong>${x.k.toFixed(2)}</strong>, ${PO_NAME[x.s].toLowerCase()}: <strong>${poUsd(x.u)}</strong> in ${x.n} trades${x.x ? `, ${x.x} times the usual day` : ", normally no activity"}</li>`).join("")}</ul>`
    : "<p>No unusual strikes.</p>")
    + `<p class="muted">${d.nbig} trades of $10M or more on ${esc(poDate(poMs(d.day)))}. A strike is listed at $50M or more, from at least 3 trades, and 3 times its usual day. Matched pairs are not counted.</p>`;
}

const poTot = (x) => x.buy + x.sell + x.unclear;
const poHit = (x, y, w, h, rows) => `<rect class="po-hit" x="${x}" y="${y}" width="${w}" height="${h}" tabindex="0" role="img" aria-label="${esc(rows.join(", "))}" data-po-tip="${esc(rows.join("|"))}"/>`;

function renderPoRange() {
  const r = po.d.ranges, box = poEl("po-range");
  if (!r.length || po.d.ref == null) { box.innerHTML = '<div class="empty">Not enough recent trades to estimate a range.</div>'; return; }
  const W = Math.max(300, box.clientWidth), rh = 48, H = r.length * rh + 18;
  const lo = Math.floor(Math.min(...r.map((x) => x.lo)) * 2 - 0.6) / 2, hi = Math.ceil(Math.max(...r.map((x) => x.hi)) * 2 + 0.6) / 2;
  const X = (v) => 84 + ((v - lo) / (hi - lo)) * (W - 104), st = hi - lo > 3 ? 1 : 0.5;
  let s = "";
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) s += `<line class="po-grid" x1="${X(v)}" x2="${X(v)}" y1="14" y2="${H}"/><text x="${X(v)}" y="${H + 17}" text-anchor="middle">${v.toFixed(st < 1 ? 1 : 0)}</text>`;
  r.forEach((x, i) => {
    const y = 44 + i * rh, near = X(x.hi) - X(x.lo) < 46;
    s += `<text x="0" y="${y + 4}">In ${esc(x.h)}</text><rect x="${X(x.lo)}" y="${y - 6}" width="${X(x.hi) - X(x.lo)}" height="12" rx="4" fill="var(--k-other)"/>
      <text class="v" x="${X(x.lo)}" y="${y - 11}" text-anchor="${near ? "end" : "middle"}">${x.lo.toFixed(2)}</text><text class="v" x="${X(x.hi)}" y="${y - 11}" text-anchor="${near ? "start" : "middle"}">${x.hi.toFixed(2)}</text>`
      + poHit(0, y - 24, W, rh - 4, [`${x.lo.toFixed(2)} to ${x.hi.toFixed(2)}`, "In " + x.h, `Implied volatility ${x.v}% a year`, `Based on ${x.n} recent trades`]);
  });
  const n = X(po.d.ref);
  box.innerHTML = `<svg class="po-svg" viewBox="0 0 ${W} ${H + 24}" role="group" aria-label="Expected USD/MXN range">${s}<line x1="${n}" x2="${n}" y1="14" y2="${H}" stroke="var(--text)" stroke-width="2" pointer-events="none"/><text class="v" x="${n}" y="10" text-anchor="middle">Now ${po.d.ref.toFixed(2)}</text></svg>`;
}

/* Drivers of the peso, how they lean now and how often that has been right. */
const PO_DRV = {
  gap: ["Interest-rate gap", "Banxico minus Fed", (v) => v.toFixed(2) + " pts"],
  pos: ["Futures positioning", "Funds' net bets on the peso, share of open contracts", (v) => (v > 0 ? "+" : "") + v.toFixed(0) + "%"],
  usd: ["US dollar", "3-month change against other advanced economies", (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%"],
  vix: ["Market fear", "VIX: expected swings in US stocks", (v) => v.toFixed(1)],
};
function renderPoOutlook() {
  const O = po.d.outlook, m1 = po.d.ranges.find((r) => r.h === "1 month");
  poEl("po-outlook").hidden = !O;
  if (!O) return;
  const D = O.drivers, M = O.model, weak = D.filter((x) => x.lean < 0).length, strong = D.filter((x) => x.lean > 0).length, sh = D.map((x) => x.test.share).filter((x) => x != null);
  const sig = D.filter((x) => x.test.p != null && x.test.p < 0.05 && x.test.share > 50);
  const names = (s) => D.filter((x) => x.lean === s).map((x) => PO_DRV[x.id][0].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())).join(", ");
  const lean = weak > strong ? `<strong>Risks lean towards a weaker peso:</strong> ${weak} of ${D.length} drivers point that way (${esc(names(-1))})` : strong > weak ? `<strong>Risks lean towards a stronger peso:</strong> ${strong} of ${D.length} drivers point that way (${esc(names(1))})` : "<strong>Risks look balanced:</strong> the drivers do not point clearly one way";
  poEl("po-outlook-note").innerHTML = `<ul>
    ${m1 ? `<li><strong>Range for the next month:</strong> ${m1.lo.toFixed(2)} to ${m1.hi.toFixed(2)}, with roughly a 2-in-3 chance according to options.</li>` : ""}
    <li>${lean}.</li>
    <li><strong>Treat that lean as background, not as a forecast.</strong> ${sig.length ? `In past tests, only ${esc(sig.map((x) => PO_DRV[x.id][0]).join(", "))} called the next 4 weeks better than chance.` : `In past tests, these drivers called the next 4 weeks correctly ${Math.min(...sh)}% to ${Math.max(...sh)}% of the time, no better than a coin flip.`}</li>
    <li>${M.use ? `<strong>Combined forecast for 4 weeks:</strong> the peso ${M.next > 0 ? "gains" : "loses"} about ${Math.abs(M.next).toFixed(1)}%. On past data its typical miss was ${M.rmse.toFixed(2)}%, compared with ${M.rmse0.toFixed(2)}% for assuming no change.` : `<strong>No combined forecast is shown</strong>, because it did not pass the test: its typical miss was ${M.rmse.toFixed(2)}%, compared with ${M.rmse0.toFixed(2)}% for simply assuming no change.`}</li></ul>`;
  const say = { "-1": ["var(--k-leg)", "Weaker peso"], 0: ["var(--k-other)", "Neither"], 1: ["var(--k-pres)", "Stronger peso"] };
  const hist = (z) => (z == null ? na : Math.abs(z) < 0.5 ? "Near its average" : `${Math.abs(z) >= 1.5 ? "Far " : ""}${z > 0 ? "above" : "below"} average`.replace(/^./, (c) => c.toUpperCase()));
  const link = (r) => (Math.abs(r) < 0.2 ? "Little link" : `Peso tends to ${r < 0 ? "weaken" : "strengthen"}`);
  poEl("po-drivers").innerHTML = `<table><thead><tr><th>Driver</th><th class="num">Now</th><th class="num">3 months ago</th><th>Against its last 3 years</th><th>Points to</th><th class="num">Right about the next 4 weeks</th><th>In the same weeks, when it rises</th></tr></thead><tbody>${D.map((x) => {
    const [n, sub, f] = PO_DRV[x.id], [c, l] = say[x.lean];
    return `<tr><td><strong>${n}</strong><br><span class="muted">${esc(sub)}, ${esc(poMd(poMs(x.date)))}</span></td><td class="num">${x.v == null ? na : f(x.v)}</td><td class="num">${x.before == null ? na : f(x.before)}</td><td>${hist(x.z)}</td><td><i class="dot" style="background:${c}"></i> ${l}</td><td class="num">${x.test.share == null ? na : `${x.test.share}% <span class="muted">(${x.test.right} of ${x.test.n})</span>`}</td><td>${link(x.test.r)}</td></tr>`;
  }).join("")}</tbody></table>`;
  poEl("po-drivers-note").textContent = `Tested every 4 weeks since ${poDate(poMs(O.base.since), { year: "numeric" })}. 50% is a coin flip. The last column shows what moves together with the peso. That helps explain it afterwards, but does not predict it. When funds' bets are unusually one-sided, the rule expects a reversal.`;
  poEl("po-outlook-asof").textContent = `Official FIX rate ${O.fix.toFixed(2)} on ${poMd(poMs(O.fixDay))}`;
}

function renderPoEvents() {
  const E = po.d.events, t = new Date(), now = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
  const rows = E ? E.rows.filter((x) => poMs(x.d) >= now) : [];
  poEl("po-events").hidden = !rows.length && !E?.undated.length;
  if (!E) return;
  const src = (x) => `<a href="${esc(x.src[1])}" target="_blank" rel="noopener">${esc(x.src[0])}</a>`;
  poEl("po-events-table").innerHTML = rows.length ? `<table><thead><tr><th>Date</th><th>In</th><th>Event</th><th>Source</th></tr></thead><tbody>${rows.map((x) => {
    const n = Math.round((poMs(x.d) - now) / PO_DAY);
    return `<tr><td>${esc(poDate(poMs(x.d)))}</td><td>${n === 0 ? "Today" : n === 1 ? "1 day" : n + " days"}</td><td>${x.big ? `<strong>${esc(x.n)}</strong>` : esc(x.n)}</td><td>${src(x)}</td></tr>`;
  }).join("")}</tbody></table>` : "";
  poEl("po-events-undated").innerHTML = E.undated.length ? `<h3>No date yet</h3><ul>${E.undated.map((x) => `<li>${esc(x.n)} ${src(x)}</li>`).join("")}</ul>` : "";
  poEl("po-events-asof").textContent = `Checked ${poDate(poMs(E.checked))}`;
}

/* Past ranges against what happened, the skew, and the surveys' record. */
function renderPoTrack() {
  const T = po.d.track, V = (po.d.vols || []).filter((x) => x.s != null), S = po.d.outlook?.survey || [];
  poEl("po-track").hidden = !T?.length;
  if (!T?.length) return;
  const t = T.find((x) => x.h === po.track) || T[0], R = t.rows;
  poEl("po-track-h").innerHTML = T.map((x) => `<button type="button" data-v="${esc(x.h)}" class="${x === t ? "on" : ""}">${esc(x.h)}</button>`).join("");
  const frame = (box, vals, step, fmt) => { // shared axes: value up, time across
    const W = Math.max(300, box.clientWidth), H = 210, lo = Math.floor(Math.min(...vals) / step) * step, hi = Math.ceil(Math.max(...vals) / step) * step, Y = (v) => 12 + ((hi - v) / (hi - lo || 1)) * (H - 12);
    let g = "";
    for (let v = lo; v <= hi + 1e-9; v += step) g += `<line class="po-grid" x1="38" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text x="32" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    return { W, H, Y, g };
  };
  const marks = (L, X, W, H) => { const k = Math.max(1, Math.ceil(L.length / Math.max(3, Math.floor((W - 38) / 62)))); return L.map((x, i) => (i % k ? "" : `<text x="${Math.min(W - 18, X(i))}" y="${H + 18}" text-anchor="middle">${esc(poMd(poMs(x.d)))}</text>`)).join(""); };
  let box = poEl("po-track-chart"), f = frame(box, R.flatMap((x) => [x.lo, x.hi, x.x]), 0.5, (v) => v.toFixed(1)), bw = (f.W - 38) / R.length;
  const X = (i) => 38 + (i + 0.5) * bw, w = Math.min(14, bw * 0.6), r = Math.min(5, Math.max(3, bw * 0.3));
  box.innerHTML = `<svg class="po-svg" viewBox="0 0 ${f.W} ${f.H + 24}" role="group" aria-label="Past ranges and where the rate ended">${f.g}${R.map((x, i) => {
    const ok = x.lo <= x.x && x.x <= x.hi;
    return `<rect x="${X(i) - w / 2}" y="${f.Y(x.hi)}" width="${w}" height="${f.Y(x.lo) - f.Y(x.hi)}" rx="${Math.min(4, w / 2)}" fill="var(--k-other)" fill-opacity=".45"/><circle cx="${X(i)}" cy="${f.Y(x.x)}" r="${r}" fill="${ok ? PO_COL.buy : PO_COL.sell}" stroke="var(--surface)" stroke-width="1.5"/>`
      + poHit(X(i) - bw / 2, 0, bw, f.H, [`Ended at ${x.x.toFixed(2)}, ${ok ? "inside" : x.x > x.hi ? "above the range" : "below the range"}`, `Range set ${poDate(poMs(x.d))}: ${x.lo.toFixed(2)} to ${x.hi.toFixed(2)}`, `${t.h} later`]);
  }).join("")}${marks(R, X, f.W, f.H)}</svg>`;
  poEl("po-track-note").innerHTML = `<p><strong>${t.hit} of ${t.n}</strong> separate ${esc(t.h.replace(/ (\w+?)s?$/, "-$1"))} periods ended inside the range${t.n < 8 ? ", too few to judge" : ""}. Counting a range started on every day, it was <strong>${t.inside}%</strong>; about 68% would be ideal. ${t.above} ended above (weaker peso) and ${t.below} below.</p><p class="muted">Dates show when each range was set. One year of data is a small sample, especially for longer ranges.</p>`;
  box = poEl("po-skew");
  if (V.length > 5) {
    f = frame(box, [0, ...V.map((x) => x.s)], 1, (v) => v.toFixed(0)); bw = (f.W - 38) / V.length;
    const last = V[V.length - 1], mid = V.map((x) => x.s).sort((a, b) => a - b)[Math.floor(V.length / 2)], higher = V.filter((x) => x.s < last.s).length;
    const Z = (i) => 38 + (i + 0.5) * bw;
    box.innerHTML = `<svg class="po-svg" viewBox="0 0 ${f.W} ${f.H + 24}" role="group" aria-label="Weekly option skew">${f.g}<line x1="38" x2="${f.W}" y1="${f.Y(0)}" y2="${f.Y(0)}" stroke="var(--text-2)"/><path d="${V.map((x, i) => `${i ? "L" : "M"}${Z(i).toFixed(1)},${f.Y(x.s).toFixed(1)}`).join("")}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/><circle cx="${Z(V.length - 1)}" cy="${f.Y(last.s)}" r="4.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/>${V.map((x, i) => poHit(Z(i) - bw / 2, 0, bw, f.H, [`${x.s.toFixed(1)} points`, `Week ending ${poDate(poMs(x.d))}`, `1-month volatility ${x.v}%`])).join("")}${marks(V, Z, f.W, f.H)}</svg>`;
    poEl("po-skew-note").innerHTML = `<p>Now <strong>${last.s.toFixed(1)}</strong>, compared with a typical <strong>${mid.toFixed(1)}</strong> over the past year and higher than in ${Math.round((100 * higher) / (V.length - 1))}% of the other weeks${last.s > mid + 0.3 ? ", so traders are paying more than usual to guard against a weaker peso" : last.s < mid - 0.3 ? ", so traders are less worried than usual about a weaker peso" : ", so worry about a weaker peso is about normal"}.</p><p class="muted">It is nearly always above zero for the peso. One year is too short to test whether it predicts the rate.</p>`;
  } else box.innerHTML = '<div class="empty">Not enough trades to estimate it.</div>';
  poEl("po-survey").innerHTML = S.length ? `<table><thead><tr><th>Banxico survey median for year-end</th><th class="num">Average miss</th><th class="num">Miss if the rate had stayed the same</th><th class="num">Years the survey was closer</th></tr></thead><tbody>${S.map((x) => `<tr><td>${esc(x.h)} <span class="muted">(${x.a} to ${x.b})</span></td><td class="num">${x.survey.toFixed(1)}%</td><td class="num">${x.same.toFixed(1)}%</td><td class="num">${x.wins} of ${x.n}</td></tr>`).join("")}</tbody></table>` : "";
}

/* Open trades from all earlier days that expire soon, by expiration and strike. */
function renderPoSoon() {
  const S = po.d.soon, { days, side } = po.soon, ref = po.d.ref;
  poEl("po-soon").hidden = !S;
  if (!S) return;
  const today = new Date(), now = Math.max(poMs(S.after), Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  const left = (x) => Math.round((poMs(x.e) - now) / PO_DAY), val = (x) => (side ? x[side] : poTot(x));
  const rows = S.rows.filter((x) => left(x) >= 0 && poMs(x.e) - poMs(S.after) <= days * PO_DAY && val(x) > 0);
  const t = S.totals[days], max = Math.max(1, ...rows.map(val)), tr = (n) => `${n.toLocaleString("en")} trade${n === 1 ? "" : "s"}`;
  poEl("po-soon-note").innerHTML = `<strong>${poUsd(t.early)}</strong> in ${tr(t.early_n)} made on earlier days expire within ${days} days, compared with <strong>${poUsd(t.latest)}</strong> in ${tr(t.latest_n)} made on the latest day (${esc(poMd(poMs(po.d.day)))}).`;
  const gap = (k) => { if (ref == null) return na; const d = k - ref; return Math.abs(d) < 0.125 ? "At the current rate" : `${Math.abs(d).toFixed(2)} ${d > 0 ? "above" : "below"}`; };
  const bar = (x) => { // length = dollars, split by type
    const parts = (side ? [side] : PO_SIDES).filter((k) => x[k] > 0);
    return `<span class="po-bar">${parts.map((k) => `<i style="width:${Math.max(1, (x[k] / max) * 130).toFixed(1)}px;background:${PO_COL[k]}"></i>`).join("")}</span>`;
  };
  poEl("po-soon-table").innerHTML = rows.length ? `<table><thead><tr><th>Expires</th><th class="num">Strike near</th><th>From the rate${ref == null ? "" : " (" + ref.toFixed(2) + ")"}</th><th aria-label="Size"></th><th class="num">Right to buy</th><th class="num">Right to sell</th><th class="num">Unclear</th><th class="num">Trades</th><th>Made</th></tr></thead><tbody>${rows.map((x, i) => {
    const first = !i || rows[i - 1].e !== x.e, d = left(x);
    return `<tr class="${first ? "po-first" : ""}"><td>${first ? `<strong>${esc(poMd(poMs(x.e)))}</strong> <span class="muted">${d === 0 ? "today" : d === 1 ? "1 day left" : d + " days left"}</span>` : `<span class="po-same">${esc(poMd(poMs(x.e)))}</span>`}</td>
      <td class="num"><strong>${x.k.toFixed(2)}</strong></td><td>${gap(x.k)}</td><td>${bar(x)}</td>${PO_SIDES.map((k) => `<td class="num">${x[k] ? poUsd(x[k]) : na}</td>`).join("")}<td class="num">${x.n}</td>
      <td>${x.a === x.b ? esc(poDate(poMs(x.a))) : `${esc(poDate(poMs(x.a)))} to ${esc(poDate(poMs(x.b)))}`}</td></tr>`;
  }).join("")}</tbody></table><p class="muted" style="margin-top:8px">The ${S.rows.length} largest groups over 30 days, in date order.</p>` : '<div class="empty">No groups of 3 or more trades match.</div>';
}

/* Option range at each year-end next to the surveys and named forecasts made for the same date. */
function renderPoBanks() {
  const d = po.d, b = d.banks, T = d.targets || [], box = poEl("po-banks");
  box.hidden = !(b && T.length);
  if (box.hidden) return;
  const rows = (y) => [...b.surveys.filter((s) => s.years[y]).map((s) => ({ name: s.name, ...s.years[y] })),
    ...b.named.items.filter((n) => n.years[y]).map((n) => ({ name: n.name, med: n.years[y] }))];
  const all = T.flatMap((t) => [t.lo, t.hi, d.ref, ...rows(t.y).flatMap((r) => [r.med, r.min ?? r.med, r.max ?? r.med])]);
  const lo = Math.floor(Math.min(...all) - 0.15), hi = Math.ceil(Math.max(...all) + 0.15); // same scale for every year
  poEl("po-banks-charts").innerHTML = T.map((t) => `<div><h3>End of ${t.y}</h3><div data-po-year="${t.y}"></div></div>`).join("");
  for (const t of T) {
    const el = box.querySelector(`[data-po-year="${t.y}"]`), R = rows(t.y), W = Math.max(300, el.clientWidth), x0 = 108, rh = 30, H = (R.length + 1) * rh + 20;
    const X = (v) => x0 + ((v - lo) / (hi - lo)) * (W - x0 - 14);
    let s = `<rect x="${X(t.lo)}" y="20" width="${X(t.hi) - X(t.lo)}" height="${H - 20}" fill="var(--k-other)" fill-opacity=".14"/>`;
    for (let v = lo; v <= hi; v++) s += `<line class="po-grid" x1="${X(v)}" x2="${X(v)}" y1="20" y2="${H}"/><text x="${X(v)}" y="${H + 17}" text-anchor="middle">${v}</text>`;
    s += `<line x1="${X(d.ref)}" x2="${X(d.ref)}" y1="20" y2="${H}" stroke="var(--text)" stroke-width="1.5"/><text class="v" x="${X(d.ref)}" y="12" text-anchor="middle">Now ${d.ref.toFixed(2)}</text>`;
    s += `<text x="0" y="39">Option range</text><rect x="${X(t.lo)}" y="29" width="${X(t.hi) - X(t.lo)}" height="12" rx="4" fill="var(--k-other)"/>`
      + poHit(0, 20, W, rh, [`${t.lo.toFixed(2)} to ${t.hi.toFixed(2)}`, `Option range, end of ${t.y}`, `Implied volatility ${t.v}% a year`, `Based on ${t.n} recent trades`]);
    R.forEach((r, i) => {
      const y = 20 + (i + 1) * rh + rh / 2;
      s += `<text x="0" y="${y + 4}">${esc(r.name)}</text>`;
      if (r.min != null) s += `<line x1="${X(r.min)}" x2="${X(r.max)}" y1="${y}" y2="${y}" stroke="var(--text-2)" stroke-width="1.5"/>`;
      if (r.q1 != null) s += `<line x1="${X(r.q1)}" x2="${X(r.q3)}" y1="${y}" y2="${y}" stroke="var(--text-2)" stroke-width="6" stroke-linecap="round"/>`;
      s += `<circle cx="${X(r.med)}" cy="${y}" r="5.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/>`
        + poHit(0, y - rh / 2, W, rh, [`${r.med.toFixed(2)}${r.min != null ? " median" : ""}`, `${r.name}, end of ${t.y}`, ...(r.q1 != null ? [`Middle half: ${r.q1.toFixed(2)} to ${r.q3.toFixed(2)}`] : []),
          ...(r.min != null ? [`Lowest to highest: ${r.min.toFixed(2)} to ${r.max.toFixed(2)}`] : []), ...(r.prev != null ? [`Survey before: ${r.prev.toFixed(2)}`] : []), ...(r.n ? [`${r.n} answers`] : [])]);
    });
    el.innerHTML = `<svg class="po-svg" viewBox="0 0 ${W} ${H + 24}" role="group" aria-label="Peso forecasts for the end of ${t.y}">${s}</svg>`;
  }
  const where = (v, t) => (v < t.lo ? "below" : v > t.hi ? "above" : "inside");
  // One plain sentence per year, built from the data so it stays true after each update.
  poEl("po-banks-note").innerHTML = "<ul>" + T.map((t) => {
    const S = b.surveys.filter((s) => s.years[t.y]);
    if (!S.length) return "";
    const w = S.map((s) => where(s.years[t.y].med, t)), same = w.every((x) => x === w[0]);
    const text = same ? `${S.length > 1 ? "Both survey medians are" : "The survey median is"} <strong>${w[0]}</strong> the option range` : S.map((s, i) => `${esc(s.name)}: <strong>${w[i]}</strong> the option range`).join("; ");
    const far = S.map((s) => ({ s, p: 100 * (d.ref / s.years[t.y].med - 1) })).sort((x, y) => Math.abs(y.p) - Math.abs(x.p))[0];
    const move = Math.abs(far.p) < 0.5 ? "" : ` To reach the ${esc(far.s.name)} median (${far.s.years[t.y].med.toFixed(2)}), the peso would have to ${far.p > 0 ? "gain" : "lose"} about ${Math.abs(far.p).toFixed(1)}% from ${d.ref.toFixed(2)}.`;
    return `<li><strong>End of ${t.y}:</strong> ${text} (${t.lo.toFixed(2)} to ${t.hi.toFixed(2)})${same && w[0] !== "inside" ? `, so they point to a ${w[0] === "below" ? "stronger" : "weaker"} peso than options do` : ""}.${move}</li>`;
  }).join("") + "</ul>";
  const when = (s) => (s.length === 7 ? poDate(poMs(s + "-01"), { month: "short", year: "numeric" }) : poDate(poMs(s)));
  const age = (s) => (Date.now() - poMs(s.length === 7 ? s + "-28" : s)) / PO_DAY;
  const old = (s) => (age(s) > (s.length === 7 ? 45 : 30) ? ' <span class="po-old">may be out of date</span>' : "");
  const cell = (v, t) => (v == null ? `<td class="num">${na}</td><td>${na}</td>` : `<td class="num">${v.toFixed(2)}</td><td>${{ below: "Below", above: "Above", inside: "Inside" }[where(v, t)]}</td>`);
  const src = (u, l) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(l)}</a>`;
  poEl("po-banks-table").innerHTML = `<table><thead><tr><th>Forecast</th>${T.map((t) => `<th class="num">End of ${t.y}</th><th>Option range</th>`).join("")}<th>Date</th><th>Source</th></tr></thead><tbody>
    ${b.surveys.map((s) => `<tr><td><strong>${esc(s.name)}</strong> <span class="muted">median</span></td>${T.map((t) => cell(s.years[t.y]?.med, t)).join("")}<td>${when(s.date)}${old(s.date)}</td><td>${src(s.url, s.source)}</td></tr>`).join("")}
    ${b.named.items.filter((n) => T.some((t) => n.years[t.y])).map((n) => `<tr><td>${esc(n.name)}</td>${T.map((t) => cell(n.years[t.y], t)).join("")}<td>${when(b.named.date)}${old(b.named.date)}</td><td>${src(b.named.url, b.named.source)}</td></tr>`).join("")}</tbody></table>`;
  poEl("po-banks-asof").textContent = `Options through ${poDate(poMs(d.last))}`;
}

function renderPoExps() {
  const r = po.d.exps, box = poEl("po-exps");
  if (!r.length) { box.innerHTML = '<div class="empty">No open trades with future dates.</div>'; return; }
  const W = Math.max(300, box.clientWidth), m = Math.max(...r.map(poTot)), far = r.some((x) => poMs(x.e) - poMs(po.d.last) > 300 * PO_DAY), x0 = far ? 92 : 60;
  box.innerHTML = `<svg class="po-svg" viewBox="0 0 ${W} ${r.length * 24}" role="group" aria-label="Open dollars by expiration date">${r.map((x, i) => {
    let a = x0, s = `<text x="0" y="${i * 24 + 16}">${esc(far ? poDate(poMs(x.e)) : poMd(poMs(x.e)))}</text>`;
    for (const k of PO_SIDES) { const w = (x[k] / m) * (W - x0 - 64); if (w > 2) s += `<rect x="${a}" y="${i * 24 + 5}" width="${w - 2}" height="14" rx="2" fill="${PO_COL[k]}"/>`; a += w; }
    return s + `<text class="v" x="${a + 5}" y="${i * 24 + 16}">${poUsd(poTot(x))}</text>`
      + poHit(0, i * 24, W, 24, [`${poUsd(poTot(x))} expiring ${poDate(poMs(x.e))}`, ...PO_SIDES.map((k) => `${PO_NAME[k]}: ${poUsd(x[k])}`), `${x.n} trades; ${poUsd(x.pair)} in matched pairs`]);
  }).join("")}</svg>`;
}

function renderPoWeeks() {
  const r = po.d.weeks, box = poEl("po-weeks");
  if (!r.length) return;
  const share = (x) => (x.buy + x.sell ? Math.round((100 * x.buy) / (x.buy + x.sell)) : 0);
  const W = Math.max(44 + r.length * 42, box.clientWidth), H = 200, m = Math.max(...r.flatMap((x) => [x.buy, x.sell]));
  const st = [0.5, 1, 2, 5, 10, 20].map((v) => v * 1e9).find((v) => m / v <= 5) || 5e10, top = Math.ceil(m / st) * st || st, Y = (v) => 14 + (1 - v / top) * H;
  const bw = (W - 44) / r.length, w = Math.min(24, bw * 0.34), b = Y(0);
  let s = "";
  for (let v = 0; v <= top; v += st) s += `<line class="po-grid" x1="44" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text x="36" y="${Y(v) + 4}" text-anchor="end">$${v / 1e9}B</text>`;
  r.forEach((x, i) => {
    const c = 44 + (i + 0.5) * bw;
    for (const [k, a] of [["buy", c - w - 1], ["sell", c + 1]]) {
      const t = Y(x[k]), q = Math.min(4, b - t);
      if (b - t > 0.5) s += `<path d="M${a},${b}V${t + q}Q${a},${t} ${a + q},${t}H${a + w - q}Q${a + w},${t} ${a + w},${t + q}V${b}Z" fill="${PO_COL[k]}"/>`;
    }
    s += `<text x="${c}" y="${b + 18}" text-anchor="middle">${poMd(poMs(x.w))}</text><text class="v" x="${c}" y="${b + 36}" text-anchor="middle">${share(x)}%</text>`
      + poHit(c - bw / 2, 10, bw, H + 46, ["Week of " + poDate(poMs(x.w)), ...PO_SIDES.map((k) => `${PO_NAME[k]}: ${poUsd(x[k])}`), `Buy share ${share(x)}% (unclear trades left out)`, `${x.n} trades`]);
  });
  box.innerHTML = `<svg class="po-svg" style="width:${W}px" viewBox="0 0 ${W} ${H + 60}" role="group" aria-label="Weekly dollars in rights to buy and sell pesos">${s}</svg>`;
  box.scrollLeft = box.scrollWidth; // on phones, start at the latest week
  poEl("po-weeks-table").innerHTML = `<table><thead><tr><th>Week of</th><th class="num">Right to buy</th><th class="num">Right to sell</th><th class="num">Unclear</th><th class="num">Buy share</th><th class="num">Trades</th></tr></thead><tbody>${r.slice().reverse().map((x) =>
    `<tr><td>${poDate(poMs(x.w))}</td><td class="num">${poUsd(x.buy)}</td><td class="num">${poUsd(x.sell)}</td><td class="num">${poUsd(x.unclear)}</td><td class="num">${share(x)}%</td><td class="num">${x.n}</td></tr>`).join("")}</tbody></table>`;
}

/* ------------------------------- 3D graph and list: groups (public) or single trades (local only) ------------------------------- */
const PO_VIEWS = { "3D": [-0.65, 0.42], "Strike by expiration": [-Math.PI / 2, 0], "Strike by trade date": [0, 0], "Expiration by trade date": [0, Math.PI / 2] };
const poMonth = (s) => poDate(poMs(s + "-01"), { month: "short", year: "numeric" });
const poExp = (g) => (g.ek === "d" ? poDate(poMs(g.ev)) : g.ek === "w" ? "Week of " + poDate(poMs(g.ev)) : poMonth(g.ev));
const PO_GCOLS = [["t", "Traded in", (g) => poMonth(g.mo)], ["e", "Expires", poExp], ["k", "Strike near", (g) => g.k.toFixed(2), 1], ["u", "Total size", (g) => poUsd(g.u), 1],
  ["s", "Type", (g) => PO_NAME[g.s]], ["n", "Trades combined", (g) => g.n, 1], ["pair", "In matched pairs", (g) => (g.pair ? poUsd(g.pair) : "None"), 1]];
const PO_COLS = [["t", "Traded", (t) => poDate(t.T)], ["e", "Expires", (t) => poDate(t.E)], ["k", "Strike", (t) => t.k.toFixed(4), 1], ["u", "Size", (t) => poUsd(t.u) + (t.c ? "+" : ""), 1],
  ["s", "Type", (t) => PO_NAME[t.s]], ["p", "Premium", (t) => (t.p ? t.p.toLocaleString("en") + " " + t.pc : "not shown"), 1],
  ["y", "Style", (t) => t.y + (t.m ? ", matched pair" : t.g ? ", package" : "")], ["st", "Status", (t) => ({ open: "Open", ended: "Ended early", exercised: "Exercised" })[t.st] || t.st]];

async function poLoadLocal() {
  try {
    const r = await fetch("local/pesooptions-trades.json", { cache: "no-cache" });
    if (!r.ok) return;
    const j = await r.json();
    for (const t of j.trades) { t.T = Date.parse(t.t); t.E = poMs(t.e); }
    po.single = j;
  } catch { /* no local file: show the groups */ }
}

/* mode "single": every trade, this computer only. mode "groups": what the public page shows. */
function poGraph(mode) {
  const G = mode === "groups", g = po.d.groups;
  po.mode = mode;
  po.trades = G ? g.rows.map(([mo, t, ek, ev, e, k, s, u, n, pair]) => ({ mo, t, ek, ev, e, k, s, u: u * 1e6, n, pair: pair * 1e6, m: 0, st: "open", T: poMs(t), E: poMs(e) })) : po.single.trades;
  po.last = poMs(G ? g.after : po.single.last);
  po.sort = { k: "t", d: -1 };
  const sum = (f) => po.trades.reduce((a, t) => a + f(t), 0), hide = G ? " hidden" : "";
  const note = G
    ? `<strong>Grouped trades, not single ones.</strong> Each dot adds up at least ${g.min} trades made in the same month, with the same type, about the same strike (steps of 0.25 pesos) and the same expiration (the exact day for the next 45 days, then by week or month). A large dot can be many small trades, not one large buyer. It covers ${Math.round((100 * sum((t) => t.u)) / (g.usd * 1e6))}% of the open dollars (${sum((t) => t.n).toLocaleString("en")} of ${g.n.toLocaleString("en")} trades); the rest are left out because their group is too small or is mostly one trade.`
    : `<strong>Single trades, only on this computer.</strong> Each dot is one reported trade. This version is never published: the public page shows groups of at least ${g?.min ?? 3} trades instead, so the two graphs will not look the same. Data through ${poDate(po.last)}.`;
  const sel = (id, label, opts, off = "") => `<label${off}>${label}<select id="${id}">${opts.map(([v, l, on]) => `<option value="${v}"${on ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
  poEl("po-local").innerHTML = `<section class="panel">
    <div class="panel-head"><h2>${G ? "Trades in 3D, in groups" : "Every trade in 3D"}: trade date, expiration and strike</h2><span class="muted">${G ? "Public version" : "Only on this computer · not published"}</span></div>
    ${po.single && g ? `<div class="po-ctl"><div class="seg" id="po-mode" aria-label="Version of the graph"><button type="button" data-v="single" class="${G ? "" : "on"}">Every trade (this computer)</button><button type="button" data-v="groups" class="${G ? "on" : ""}">Groups (public page)</button></div></div>` : ""}
    <p class="po-notice" role="note">${note}</p>
    <p class="muted intro">Opens on open trades that expire in the next 30 days, whenever they were made. The area of a dot is its dollar size. Drag to rotate, scroll to zoom, hover or tap for details. The filters apply to this graph and the list below it.</p>
    <div class="po-filters" id="po-filters">
      ${sel("po-fT", "Traded", [[9999, "Any day", 1], [1, "Latest day"], [7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"]], hide)}
      ${sel("po-fE", "Expires", [[7, "Within 7 days"], [30, "Within 30 days", 1], [9999, "Any future date"], [90, "Within 90 days"], [365, "Within 1 year"], ...(G ? [] : [[-1, "Include expired"]])])}
      ${sel("po-fS", "Type", [["", "All"], ...PO_SIDES.map((k) => [k, PO_NAME[k]])])}
      <label>Strike from<input type="number" id="po-fLo" step="0.1" placeholder="lowest"></label><label>Strike to<input type="number" id="po-fHi" step="0.1" placeholder="highest"></label>
      ${sel("po-fU", "Minimum size", G ? [[0, "Any size"], [1e7, "$10M"], [1e8, "$100M"], [5e8, "$500M"]] : [[0, "Any size"], [1e6, "$1M"], [1e7, "$10M"], [5e7, "$50M"]])}
      <label class="po-chk"${hide}><input type="checkbox" id="po-fM"> Hide matched pairs</label><label class="po-chk"${hide}><input type="checkbox" id="po-fX"> Include ended early</label>
    </div>
    <div class="seg" id="po-views">${Object.keys(PO_VIEWS).map((n, i) => `<button type="button" class="${i ? "" : "on"}" data-po-view="${n}">${n}</button>`).join("")}</div>
    <div class="legend" style="margin-top:10px">${PO_SIDES.map((k) => `<span><i class="dot" style="background:${PO_COL[k]}"></i>${PO_NAME[k]}</span>`).join("")}${po.d.ref ? `<span>Gray line: rate near ${po.d.ref.toFixed(2)}</span>` : ""}</div>
    <div class="po-wrap"><canvas id="po-canvas" role="img" aria-label="3D graph of peso option trades; the list below has the same data"></canvas></div>
  </section>
  <section class="panel"><div class="panel-head"><h2>${G ? "Groups of trades" : "Trades"}</h2><span class="muted" id="po-count"></span></div><div class="table-scroll" id="po-table"></div><p style="margin:10px 0 0"><button type="button" class="btn" id="po-more" style="background:none;cursor:pointer">Show 200 more</button></p></section>`;
  poEl("po-filters").addEventListener("input", poFilter);
  poEl("po-mode")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && b.dataset.v !== po.mode) poGraph(b.dataset.v); });
  poEl("po-views").addEventListener("click", (e) => { const n = e.target.dataset.poView; if (n) { [po.view.a, po.view.b] = PO_VIEWS[n]; po.view.z = 1; poPress(n); poDraw(); } });
  poEl("po-table").addEventListener("click", (e) => { const th = e.target.closest("th[data-k]"); if (th) { const k = th.dataset.k; po.sort = { k, d: po.sort.k === k ? -po.sort.d : -1 }; poTable(); } });
  poEl("po-more").addEventListener("click", () => { po.shown += 200; poTable(); });
  poCanvasEvents();
  poFilter();
}
const poPress = (n) => poEl("po-views").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.poView === n));

function poFilter() {
  const v = (i) => poEl("po-f" + i).value, T = +v("T"), E = +v("E"), S = v("S"), lo = parseFloat(v("Lo")), hi = parseFloat(v("Hi")), U = +v("U"), M = poEl("po-fM").checked, X = poEl("po-fX").checked;
  const day = poMs(po.d.day), n = new Date(), from = Math.max(po.last, Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
  po.cur = po.trades.filter((t) => t.T >= day - (T - 1) * PO_DAY && (E < 0 || (t.E >= from && t.E <= from + E * PO_DAY)) && (!S || t.s === S) && !(t.k < lo) && !(t.k > hi) && (t.u || 0) >= U && !(M && t.m) && (X || t.st === "open"));
  po.hov = null; po.shown = 100;
  poScale(); poTable();
  if (tabState.active === "pesooptions") poDraw();
}

function poTable() {
  const { k, d } = po.sort, cols = po.mode === "groups" ? PO_GCOLS : PO_COLS, r = po.cur.slice().sort((a, b) => { const x = a[k] ?? -1, y = b[k] ?? -1; return (x < y ? -1 : x > y ? 1 : 0) * d; });
  poEl("po-count").textContent = `Showing ${Math.min(po.shown, r.length).toLocaleString("en")} of ${r.length.toLocaleString("en")} · click a column to sort`;
  poEl("po-table").innerHTML = `<table><thead><tr>${cols.map(([c, l, , n]) => `<th data-k="${c}" class="${n ? "num" : ""}${c === k ? " sorted" + (d > 0 ? " asc" : "") : ""}">${l}</th>`).join("")}</tr></thead><tbody>${r.slice(0, po.shown).map((t) =>
    `<tr>${cols.map(([c, , f, n]) => `<td${n ? ' class="num"' : ""}>${c === "s" ? `<i class="dot" style="background:${PO_COL[t.s]}"></i>` : ""}${esc(f(t))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  poEl("po-more").hidden = po.shown >= r.length;
}

function poScale() {
  const mm = (f) => { let a = Infinity, b = -Infinity; for (const t of po.cur) { const v = f(t); if (v < a) a = v; if (v > b) b = v; } return a > b ? [0, 1] : [a, b]; };
  let [x0, x1] = mm((t) => t.T), [y0, y1] = mm((t) => t.E), [k0, k1] = mm((t) => t.k);
  x0 = Math.floor(x0 / PO_DAY) * PO_DAY; x1 = Math.ceil((x1 + 1) / PO_DAY) * PO_DAY;
  if (y1 - y0 < PO_DAY) y1 = y0 + PO_DAY;
  const st = k1 - k0 > 6 ? 1 : k1 - k0 > 2.5 ? 0.5 : k1 - k0 > 1 ? 0.25 : 0.1;
  k0 = Math.floor(k0 / st - 0.01) * st; k1 = Math.ceil(k1 / st + 0.01) * st;
  const sq = y1 - y0 > 400 * PO_DAY; // far dates are compressed so near ones stay readable
  po.R = { x0, x1, y0, y1, k0, k1, st, sq, X: (v) => ((v - x0) / (x1 - x0)) * 2 - 1, Y: (v) => { const q = Math.max(0, (v - y0) / (y1 - y0)); return (sq ? Math.sqrt(q) : q) * 2 - 1; }, K: (v) => (((v - k0) / (k1 - k0)) * 2 - 1) * 0.8 };
}

function poDraw() {
  const cv = poEl("po-canvas"), W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1, g = cv.getContext("2d"), { view, R, cur } = po, Z = 0.8;
  if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cs = getComputedStyle(document.documentElement), c = (n) => cs.getPropertyValue("--" + n).trim(), F = "12px system-ui, sans-serif";
  const ink = c("text"), ink2 = c("text-2"), grid = c("border"), sf = c("surface"), col = { buy: c("k-pres"), sell: c("k-leg"), unclear: c("k-ref") };
  g.clearRect(0, 0, W, H); po.pts = [];
  if (!cur.length) { g.fillStyle = ink2; g.font = F; g.textAlign = "center"; g.fillText("No trades match these filters.", W / 2, H / 2); return; }
  const ca = Math.cos(view.a), sa = Math.sin(view.a), cb = Math.cos(view.b), sb = Math.sin(view.b), square = Math.abs(Math.sin(2 * view.a)) < 1e-6;
  const side = square && view.b === 0, top = square && view.b === Math.PI / 2, flatX = side && Math.abs(sa) < 0.05, flatY = side && !flatX, over = view.b > 1.4;
  const small = W < 560; // phones: fewer, shorter labels
  let sx = Math.min(W / (small ? 4.1 : 3.5), H / 2.95) * view.z, sy = sx;
  if (side || top) { sx = (W / 2 - (small ? 62 : 100)) * view.z; sy = (side ? (H / 2 - 60) / Z : H / 2 - 60) * view.z; }
  const pr = (x, y, z) => { const w = x * sa + y * ca; return [W / 2 + (x * ca - y * sa) * sx, H / 2 - 12 - (z * cb + w * sb) * sy, w * cb - z * sb]; };
  const line = (a, b, s, w = 1) => { const p = pr(...a), q = pr(...b); g.strokeStyle = s; g.lineWidth = w; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); };
  const bx = sa >= 0 ? 1 : -1, by = ca >= 0 ? 1 : -1; // the walls farthest from the viewer
  const days = Math.round((R.x1 - R.x0) / PO_DAY), step = Math.max(1, Math.ceil(days / (small ? 3 : 6))), xt = [], kt = [];
  for (let i = 0; i <= days; i += step) xt.push(R.x0 + i * PO_DAY);
  for (let i = 0; R.k0 + i * R.st <= R.k1 + 1e-9; i++) kt.push(R.k0 + i * R.st);
  if (small) while (kt.length > 6) for (let i = kt.length - 1 - ((kt.length - 1) % 2 ? 0 : 1); i > 0; i -= 2) kt.splice(i, 1);
  const yt = (small ? [0, 2, 4, 6] : [0, 1, 2, 3, 4, 5, 6]).map((i) => R.y0 + (R.sq ? (i / 6) ** 2 : i / 6) * (R.y1 - R.y0));
  for (const v of xt) { const x = R.X(v); line([x, -1, -Z], [x, 1, -Z], grid); line([x, by, -Z], [x, by, Z], grid); }
  for (const v of yt) { const y = R.Y(v); line([-1, y, -Z], [1, y, -Z], grid); line([bx, y, -Z], [bx, y, Z], grid); }
  for (const v of kt) { const z = R.K(v); line([-1, by, z], [1, by, z], grid); line([bx, -1, z], [bx, 1, z], grid); }
  const ref = po.d.ref;
  if (ref && ref >= R.k0 && ref <= R.k1 && !over) { const z = R.K(ref); line([-1, by, z], [1, by, z], ink2, 2); line([bx, -1, z], [bx, 1, z], ink2, 2); }
  const rad = (t) => (po.mode === "groups" ? Math.max(2.5, Math.sqrt(Math.min(t.u, 1e9) / 1e9) * 24) : Math.max(2, Math.sqrt(Math.min(t.u || 0, 1e8) / 1e8) * 13));
  for (const t of cur) { const p = pr(R.X(t.T), R.Y(t.E), R.K(t.k)); po.pts.push({ t, x: p[0], y: p[1], d: p[2], r: rad(t) }); }
  po.pts.sort((a, b) => b.d - a.d);
  for (const p of po.pts) {
    g.globalAlpha = cur.length > 1500 ? 0.6 : 0.78; g.fillStyle = col[p.t.s]; g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill();
    if (p.r > 4) { g.globalAlpha = 1; g.strokeStyle = sf; g.lineWidth = 1; g.stroke(); }
  }
  g.globalAlpha = 1; g.textBaseline = "middle";
  const ctr = pr(0, 0, -Z), base = Math.min(H - 10, Math.max(...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map((q) => pr(q[0], q[1], -Z)[1])) + 34), put = (s, x, y, bold, al) => { g.font = (bold ? "600 " : "") + F; const w = g.measureText(s).width, l = al === "center" ? x - w / 2 : al === "right" ? x - w : x; x += Math.max(0, 2 - l) - Math.max(0, l + w - W + 2); g.textAlign = al; g.lineWidth = 3; g.strokeStyle = sf; g.strokeText(s, x, y); g.fillStyle = bold ? ink : ink2; g.fillText(s, x, y); };
  const out = (p, s, bold, off) => { let dx = p[0] - ctr[0], dy = p[1] - ctr[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l; put(s, p[0] + dx * off, p[1] + dy * off, bold, Math.abs(dx) < 0.35 ? "center" : dx > 0 ? "left" : "right"); };
  const ld = (t, span = (R.y1 - R.y0) / PO_DAY) => (!small ? poDate(t, { month: "short", day: "numeric", year: "2-digit" }) : span > 300 ? poDate(t, { month: "short" }) + " ’" + poDate(t, { year: "2-digit" }) : poMd(t));
  if (!flatY) {
    const td = days > 300 ? (v) => ld(v, days) : poMd; // show the year when trades span more than one
    for (const v of xt) { const p = pr(R.X(v), -by, -Z); flatX || top ? put(td(v), p[0], p[1] + 16, 0, "center") : out(p, td(v), 0, 14); }
    const p = pr(0, -by, -Z); flatX || top ? put("Trade date", p[0], p[1] + 38, 1, "center") : small ? put("← Trade date", 2, base, 1, "left") : out(p, "Trade date", 1, 52);
  }
  if (!flatX) {
    const n = "Expiration date" + (R.sq ? " (later dates compressed)" : "");
    for (const v of side || top ? yt : yt.slice(1)) { const p = pr(-bx, R.Y(v), -Z); flatY ? put(ld(v), p[0], p[1] + 16, 0, "center") : top ? put(ld(v), p[0] - 10, p[1], 0, "right") : out(p, ld(v), 0, 14); }
    const p = pr(-bx, 0, -Z); flatY ? put(n, p[0], p[1] + 38, 1, "center") : top ? put(n, 8, pr(-1, 1, -Z)[1] - 18, 1, "left") : small ? put("Expiration date →", W - 2, base, 1, "right") : out(p, n, 1, 70);
  }
  if (!over) { // strike labels go on the leftmost upright edge
    const e = [[bx, -by], [-bx, by]].sort((a, b) => pr(a[0], a[1], 0)[0] - pr(b[0], b[1], 0)[0])[0];
    for (const v of side ? kt : kt.slice(1)) { const p = pr(e[0], e[1], R.K(v)); put(v.toFixed(R.st < 0.5 ? 2 : R.st < 1 ? 1 : 0), p[0] - 8, p[1], 0, "right"); }
    const p = pr(e[0], e[1], Z); put("Strike (pesos per dollar)", Math.max(p[0], 80), p[1] - 18, 1, "center");
  }
  if (po.hov) {
    const t = po.hov, x = R.X(t.T), y = R.Y(t.E), z = R.K(t.k), p = pr(x, y, z);
    line([x, y, z], [x, y, -Z], ink); line([x, y, z], [x, by, z], ink); line([x, y, z], [bx, y, z], ink);
    g.fillStyle = col[t.s]; g.strokeStyle = ink; g.lineWidth = 2; g.beginPath(); g.arc(p[0], p[1], Math.max(6, rad(t)), 0, 7); g.fill(); g.stroke();
  }
}

function poCanvasEvents() {
  const cv = poEl("po-canvas"), tip = poEl("po-tip"), v = po.view;
  let drag = null, moved = 0;
  cv.addEventListener("pointerdown", (e) => { drag = [e.clientX, e.clientY]; moved = 0; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener("pointercancel", () => { drag = null; });
  cv.addEventListener("pointerup", (e) => { drag = null; if (moved < 6) look(e); }); // a tap shows the details
  cv.addEventListener("pointermove", (e) => {
    if (drag) {
      moved += Math.abs(e.clientX - drag[0]) + Math.abs(e.clientY - drag[1]);
      if (moved < 6) return;
      v.a += (e.clientX - drag[0]) * 0.008; v.b = Math.max(0, Math.min(Math.PI / 2, v.b + (e.clientY - drag[1]) * 0.006));
      drag = [e.clientX, e.clientY]; po.hov = null; tip.hidden = true; poPress(""); poDraw(); return;
    }
    look(e);
  });
  function look(e) {
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    let m = null, best = Infinity;
    for (const p of po.pts) { const d = Math.max(0, Math.hypot(p.x - x, p.y - y) - p.r); if (d < 12 && d <= best) { best = d; m = p.t; } }
    if (m !== po.hov) { po.hov = m; poDraw(); }
    if (!m) { tip.hidden = true; return; }
    const at = { left: e.clientX, top: e.clientY, width: 0, height: 0 };
    if (po.mode === "groups") { poTip([`${poUsd(m.u)} near ${m.k.toFixed(2)}`, `${m.n} trades combined`, PO_NAME[m.s], `Traded in ${poMonth(m.mo)}`, `Expires: ${poExp(m)}`, ...(m.pair ? [`${poUsd(m.pair)} in matched pairs`] : [])], at); return; }
    poTip([`${poUsd(m.u)}${m.c ? "+" : ""} at ${m.k.toFixed(4).replace(/0{1,2}$/, "")}`, PO_NAME[m.s], `Traded ${poDate(m.T)}, ${m.t.slice(11, 16)} UTC`, `Expires ${poDate(m.E)}`, `Premium ${PO_COLS[5][2](m)}`, PO_COLS[6][2](m),
      ...(m.n > 1 ? [`Reported ${m.n} times`] : []), ...(m.st !== "open" ? [PO_COLS[7][2](m)] : [])], at);
  }
  cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "touch") return; tip.hidden = true; if (po.hov) { po.hov = null; poDraw(); } });
  cv.addEventListener("wheel", (e) => { e.preventDefault(); v.z = Math.max(0.6, Math.min(5, v.z * Math.exp(-e.deltaY * 0.0015))); poDraw(); }, { passive: false });
}
