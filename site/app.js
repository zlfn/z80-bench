"use strict";

// The benchmarks of each tier in the order the site lists them, under their
// groups. Only the core tier goes into the scores.
const BENCH_GROUPS = {
  core: [
    ["Suites", ["stdcbench", "coremark", "dhrystone"]],
    ["Applications", ["aes256", "puff", "zx0"]],
    ["Kernels", ["crc8", "crc16", "crc32", "sieve", "sieve-bit"]],
    ["32-bit", ["pi32", "fact32"]],
  ],
  extended: [
    ["64-bit", ["pi64", "fact64"]],
    ["Float", ["mandel", "linsolve"]],
  ],
};
const CLOCK_HZ = { z80: 4000000, sm83: 4194304 };
const CPU_NAME = { z80: "Z80", sm83: "SM83" };
// The optimization levels, from the smallest code to the fastest.
const PRESETS = ["minsize", "size", "speed", "aggressive"];
const PRESET_NAME = { minsize: "Minsize", size: "Optsize", speed: "Optspeed", aggressive: "Aggressive" };
const SERIES = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8"];
// History colors these compilers always get: blue, orange and green. The
// others take the colors left, in display order.
const SERIES_FIXED = { "llvm-z80": "--s1", sdcc: "--s2", "80cc": "--s3" };

const state = { target: "z80", preset: "size", lto: true, rank: "cycles", tier: "core", hview: "time", hbench: "" };
let index = null;
let run = null;
let sources = {};
let info = {};
let benchInfo = {};
let cstdInfo = null;

const $ = (id) => document.getElementById(id);

function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

function store(key, value) {
  try { localStorage.setItem(key, value); } catch (_) { /* private mode */ }
}

function load(key) {
  try { return localStorage.getItem(key); } catch (_) { return null; }
}

// Formatting

function compact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : n >= 1e7 ? 1 : 2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + "K";
  return String(n);
}

function full(n, metric) {
  return n.toLocaleString("en-US") + (metric === "cycles" ? " cycles" : " bytes");
}

function seconds(cycles) {
  const s = cycles / CLOCK_HZ[state.target];
  const mhz = (CLOCK_HZ[state.target] / 1e6).toFixed(state.target === "z80" ? 0 : 2);
  return (s < 1 ? (s * 1000).toFixed(1) + " ms" : s.toFixed(2) + " s") + " at " + mhz + " MHz";
}

function ratio(r) {
  return r.toFixed(2) + "×";
}

function percent(r) {
  const d = (r - 1) * 100;
  return (d < 0 ? "−" : "+") + Math.abs(d).toFixed(1) + "%";
}

// Data access

// The run's compilers in compilers-info.toml order, so a change of order
// reaches runs made before it. Compilers it does not list come last.
function runCompilers() {
  const order = Object.keys(info);
  const rank = (c) => (order.includes(c) ? order.indexOf(c) : order.length);
  return Object.keys(run.compilers).sort((a, b) => rank(a) - rank(b));
}

// Whether to show c's LTO results. A compiler without LTO has one set of
// results, shown either way.
function withLto(c) {
  return state.lto && Boolean(run.compilers[c]?.lto);
}

// Whether a result is of the kind the LTO switch asks for.
function selected(r) {
  return Boolean(r.lto) === withLto(r.compiler);
}

// A compiler's summary of one measure in a run, on the selected CPU and preset.
function summaryOf(r, metric, c) {
  return (withLto(c) ? r.lto : r.summary)?.[state.target]?.[state.preset]?.[metric]?.[c];
}

// The compilers that build for the selected CPU, in that order. The baseline
// is only the yardstick for ratios and is not shown itself.
function available() {
  return runCompilers().filter((c) => !run.compilers[c].baseline
    && run.results.some((r) => r.compiler === c && r.target === state.target && selected(r)
      && r.status !== "unsupported"));
}

// The ones the viewer has not hidden in Overall.
function compilers() {
  const hidden = hiddenSet();
  return available().filter((c) => !hidden.has(c));
}

function hiddenSet() {
  try {
    const saved = JSON.parse(load("hidden"));
    if (Array.isArray(saved)) return new Set(saved);
  } catch (_) { /* nothing hidden */ }
  return new Set();
}

function setHidden(set) {
  store("hidden", JSON.stringify([...set]));
}

function baseline() {
  return Object.keys(run.compilers).find((c) => run.compilers[c].baseline);
}

// The display name from compilers-info.toml.
function label(c) {
  return info[c]?.name || c;
}

// Marks after a compiler's name, in this order.
const MARKS = {
  nightly: { label: "Built daily", title: "Built every day from its development branch",
    svg: '<path d="M12.8 10.4A5.8 5.8 0 0 1 5.6 3.2a5.8 5.8 0 1 0 7.2 7.2Z"/>' },
  stale: { label: "Unmaintained", title: "No commits for more than six months",
    svg: '<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.9V8l2.2 1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' },
};
const STALE_DAYS = 183;
const FAMILY_LOGO = { LLVM: "logos/llvm.png", SDCC: "logos/sdcc.svg" };
// Small C never had a logo; this plain mark stands in and follows the text color.
const FAMILY_MARK = {
  "Small C": '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/>'
    + '<text x="8" y="11.3" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" font-weight="700" fill="currentColor">C</text></svg>',
};

// A floppy disk, for compilers that can run on a Z80 themselves.
const NATIVE_MARK = '<path d="M2.5 2.5h8.6l2.4 2.4v8.1a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>'
  + '<rect x="5" y="2.5" width="5" height="3.2" fill="currentColor"/>'
  + '<rect x="4.7" y="8.8" width="6.6" height="4.5" rx="0.6" fill="none" stroke="currentColor" stroke-width="1.2"/>';

function isStale(c) {
  const d = info[c]?.last_commit;
  return d ? (Date.now() - Date.parse(d)) / 864e5 > STALE_DAYS : false;
}

function markKinds(c) {
  const kinds = [];
  if (run.compilers[c]?.nightly) kinds.push("nightly");
  if (isStale(c)) kinds.push("stale");
  return kinds;
}

function markIcon(kind, title = MARKS[kind].title) {
  const m = el("span", { class: "cmark " + kind, role: "img", title, "aria-label": title });
  m.innerHTML = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">${MARKS[kind].svg}</svg>`;
  return m;
}

function markTitle(c, kind) {
  if (kind === "stale") return `No commits since ${info[c].last_commit}`;
  return MARKS[kind].title;
}

const OVERFIT_TEXT = "May be overfitted to z80-bench";

// Whether a compiler's version, the first of those it lists, is one that may
// be overfitted.
function overfitAt(c, version) {
  const since = info[c]?.["overfit-since"];
  const until = info[c]?.["overfit-until"];
  if (!since || !version) return false;
  const order = (v) => version.split(",")[0].localeCompare(v, "en", { numeric: true });
  return order(since) >= 0 && (!until || order(until) < 0);
}

function isOverfit(c) {
  return overfitAt(c, run.compilers[c]?.version);
}

// The first run in a History series with a version that may be overfitted, or -1.
function overfitRun(s) {
  return index.runs.findIndex((r, i) => overfitAt(s.c, r.versions[s.c]) && (s.cycles[i] != null || s.notes[i]));
}

// A compiler's name in the results, purple when it may be overfitted.
function resultName(c, ...after) {
  return el("span", isOverfit(c) ? { class: "overfit-name" } : {}, label(c), ...after);
}

// The name with `after` right against it, and a "?" when it may be overfitted.
// The cards show its other marks.
function nameWithMarks(c, after = null) {
  return el("span", { class: "cname" }, resultName(c, after, isOverfit(c)
    ? el("span", { class: "overfit-mark", title: OVERFIT_TEXT, "aria-label": OVERFIT_TEXT }, "?") : null));
}

// What the "!" and the "?" on the selected CPU mean.
function renderMarksNote() {
  const box = $("marks-note");
  box.replaceChildren();
  const cs = available();
  if (cs.some((c) => failMark(c))) {
    box.append(el("span", {}, el("span", { class: "fail-mark" }, "!"), "Some benchmarks failed"));
  }
  if (cs.some(isOverfit)) {
    box.append(el("span", {}, el("span", { class: "overfit-mark" }, "?"), OVERFIT_TEXT));
  }
  box.hidden = !box.childElementCount;
}

// The family, how it is built and its marks, under a card's description.
function badges(name, c) {
  const about = info[name] || {};
  const box = el("div", { class: "p-badges" });
  if (about.family) {
    const fam = el("span", { class: "p-badge", title: `Derived from ${about.family}` });
    if (FAMILY_LOGO[about.family]) fam.append(el("img", { src: FAMILY_LOGO[about.family], alt: "" }));
    if (FAMILY_MARK[about.family]) {
      const m = el("span", { class: "fam-mark" });
      m.innerHTML = FAMILY_MARK[about.family];
      fam.append(m);
    }
    fam.append(about.family);
    box.append(fam);
  }
  if (about["runs-on"]) {
    const os = about["runs-on"];
    const icon = el("span", { class: "cmark", "aria-hidden": "true" });
    icon.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${NATIVE_MARK}</svg>`;
    box.append(el("span", { class: "p-badge", title: `The compiler itself can run on a Z80, under ${os}` },
      icon, "Runs on Z80"));
  }
  for (const k of markKinds(name)) {
    box.append(el("span", { class: "p-badge", title: markTitle(name, k) }, markIcon(k, markTitle(name, k)),
      MARKS[k].label));
  }
  if (isOverfit(name)) {
    box.append(el("span", { class: "p-badge", title: OVERFIT_TEXT },
      el("span", { class: "overfit-mark", "aria-hidden": "true" }, "?"), "May be overfitted"));
  }
  return box.childElementCount ? box : null;
}

function tierOf(bench) {
  return run.benchmarks[bench]?.tier || "core";
}

// [group, benchmarks] pairs of the selected tier in this run. Benchmarks in
// no group come last, under an empty name.
function benchGroups() {
  const groups = BENCH_GROUPS[state.tier] || [];
  const known = Object.keys(run.benchmarks).filter((b) => tierOf(b) === state.tier);
  const grouped = groups.flatMap(([, bs]) => bs);
  return groups.map(([g, bs]) => [g, bs.filter((b) => known.includes(b))])
    .concat([["", known.filter((b) => !grouped.includes(b)).sort()]])
    .filter(([, bs]) => bs.length);
}

function benches() {
  return benchGroups().flatMap(([, bs]) => bs);
}

function result(compiler, bench) {
  return run.results.find((r) => r.compiler === compiler && r.bench === bench
    && r.target === state.target && r.preset === state.preset && selected(r));
}

function valueOf(r, metric) {
  return r && r.status === "ok" ? r[metric === "cycles" ? "cycles" : "size"] : null;
}

function resultFor(compiler, bench, preset) {
  return run.results.find((r) => r.compiler === compiler && r.bench === bench
    && r.target === state.target && r.preset === preset && selected(r));
}

// Tooltip

const tip = () => $("tip");

function showTip(target, build) {
  const t = tip();
  t.replaceChildren();
  build(t);
  t.hidden = false;
  const box = target.getBoundingClientRect();
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  let x = box.left + box.width / 2 - w / 2;
  x = Math.max(8, Math.min(x, window.innerWidth - w - 8));
  let y = box.top - h - 8;
  if (y < 60) y = box.bottom + 8;
  t.style.left = x + "px";
  t.style.top = y + "px";
}

function showTipAt(x, y, build) {
  const t = tip();
  t.replaceChildren();
  build(t);
  t.hidden = false;
  const w = t.offsetWidth;
  const h = t.offsetHeight;
  let left = x + 14;
  if (left + w > window.innerWidth - 8) left = x - w - 14;
  t.style.left = Math.max(8, left) + "px";
  t.style.top = Math.max(60, Math.min(y - h / 2, window.innerHeight - h - 8)) + "px";
}

function hideTip() {
  tip().hidden = true;
}

// Run summary

function renderMeta() {
  const meta = $("run-meta");
  meta.replaceChildren();
  const ticks = run.ticks || {};
  const items = [
    ["Run", run.id],
    ["Emulator", "z88dk-ticks " + (ticks.commit || "").slice(0, 10)
      + (ticks.patches && ticks.patches.length ? " + " + ticks.patches.length + " fix" : "")],
  ];
  for (const [k, v] of items) meta.append(el("div", {}, el("dt", {}, k), el("dd", {}, v)));
}

// Overall

// The color of each bar among [compiler, value] pairs: the best is blue and the
// worst yellow. When the best is from a compiler that may be overfitted, it is
// hatched in purple and the best of the others is blue.
function barTones(pairs) {
  const vals = pairs.map(([, v]) => v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const trusted = Math.min(...pairs.filter(([c]) => !isOverfit(c)).map(([, v]) => v));
  return (c, v) => {
    if (isOverfit(c) && v === min) return " overfit";
    if (!isOverfit(c) && v === trusted) return " best";
    return v === max ? " slow" : "";
  };
}

// Rows of a horizontal bar chart: name, bar with its value at the tip, a note
// on the right. Rows with no value show `missing` in place of the bar.
function barRows(box, rows) {
  box.replaceChildren();
  const shown = rows.filter((r) => r.value != null && !r.hidden);
  const max = Math.max(...shown.map((r) => r.value));
  const tone = barTones(shown.map((r) => [r.c, r.value]));
  // The longest bar leaves room for its label.
  const at = (f) => `calc((100% - var(--bar-label)) * ${f})`;
  let before = null;
  for (const r of rows) {
    // A compiler's first row; on a phone only it has the compiler's name.
    const lead = (r.c !== before ? " lead" : "") + (r.first ? " first" : "");
    before = r.c;
    const off = r.hidden ? " off" : "";
    box.append(el("div", { class: "ov-name" + lead + off }, r.name));
    const track = el("div", { class: "ov-track" + lead + off });
    if (r.hidden) {
      // A hidden compiler keeps its score but not its bar, which would not be to scale.
      track.append(el("span", { class: "ov-hidden" }, r.text));
    } else if (r.value != null) {
      track.append(el("div", { class: "ov-bar" + tone(r.c, r.value), style: `width:${at(r.value / max)}` }),
        el("span", { class: "ov-val", style: `left:${at(r.value / max)}` }, r.text));
    } else {
      track.append(r.missing);
    }
    if (lead) r.note.classList.add(...lead.trim().split(" "));
    if (r.hidden) r.note.classList.add("off");
    box.append(track, r.note);
  }
}

// Both measures side by side, as the geometric mean against the baseline.
// The compilers are ranked by the one whose heading was picked.
function renderOverall() {
  $("base-note").textContent = `${label(baseline())} is 1.00×`;
  renderMarksNote();
  const latest = index.runs.find((r) => r.id === index.latest);
  const sum = (m, c) => summaryOf(latest, m, c);
  const key = state.rank === "size" ? "size" : "cycles";
  const hidden = hiddenSet();
  // Hidden compilers go last, so the ranking above them stays unbroken.
  const rank = (c) => (hidden.has(c) ? 1e9 : 0) + (sum(key, c)?.score ?? 1e6);
  const cs = available().sort((a, b) => rank(a) - rank(b));
  const box = $("overall");
  box.replaceChildren();

  const head = el("div", { class: "ov-tracks ov-head" });
  for (const [m, name] of HISTORY_METRICS) {
    const b = el("button", { type: "button", class: "ov-sort", "aria-pressed": String(m === key),
      title: `Rank by ${name.toLowerCase()}` }, name);
    b.addEventListener("click", () => {
      state.rank = m;
      store("view", JSON.stringify(state));
      renderOverall();
    });
    head.append(b);
  }
  box.append(el("div"), head, el("div", { class: "ov-pass ov-blank" }));

  // Each measure's bars to its own scale.
  const ext = {};
  for (const [m] of HISTORY_METRICS) {
    const pairs = cs.filter((c) => !hidden.has(c) && sum(m, c)?.score).map((c) => [c, sum(m, c).score]);
    ext[m] = { max: Math.max(...pairs.map(([, v]) => v)), tone: barTones(pairs) };
  }
  for (const c of cs) {
    const off = hidden.has(c);
    const fail = failMark(c);
    const name = nameWithMarks(c, fail);
    // A compiler that did not pass everything has its name in red too.
    if (fail) name.classList.add("failing");
    const toggle = el("button", { type: "button", class: "ov-toggle", "aria-pressed": String(!off),
      title: off ? "Show this compiler" : "Hide this compiler" }, eyeIcon(off), name);
    toggle.addEventListener("click", () => {
      if (off) hidden.delete(c);
      else hidden.add(c);
      setHidden(hidden);
      hideTip();
      renderView();
    });
    const tracks = el("div", { class: "ov-tracks" });
    for (const [m] of HISTORY_METRICS) {
      const score = sum(m, c)?.score;
      const track = el("div", { class: "ov-track" });
      if (!sum(m, c)) {
        // Not run at this level yet.
        track.append(el("span", { class: "ov-none" }, "not run"));
      } else if (off) {
        // A hidden compiler keeps its score but not its bar, which would not be to scale.
        track.append(el("span", { class: "ov-hidden" }, score ? ratio(score) : ""));
      } else if (score) {
        // The longest bar leaves room for its label.
        const at = `calc((100% - var(--ov-label)) * ${score / ext[m].max})`;
        track.append(el("div", { class: "ov-bar" + ext[m].tone(c, score), style: `width:${at}` }),
          el("span", { class: "ov-val", style: `left:${at}` }, ratio(score)));
      } else {
        track.append(el("span", { class: "ov-none" }, "nothing passed"));
      }
      tracks.append(track);
    }
    const { passed, total } = sum("cycles", c) || {};
    box.append(el("div", { class: "ov-name" + (off ? " off" : "") }, toggle), tracks,
      el("div", { class: "ov-pass" + (passed < total ? " short" : "") + (off ? " off" : "") },
        sum("cycles", c) ? `${passed}/${total}` : ""));
  }
  $("show-all").hidden = !cs.some((c) => hidden.has(c));
}

// A red "!" when any benchmark of the tier failed to build or gave a wrong
// result on the selected CPU at the preset; the title says how many of each.
function failMark(c, preset = state.preset, tier = "core") {
  const counts = {};
  for (const r of run.results) {
    if (r.compiler === c && r.target === state.target && r.preset === preset && selected(r)
        && tierOf(r.bench) === tier && r.status !== "ok" && r.status !== "unsupported") {
      counts[r.status] = (counts[r.status] || 0) + 1;
    }
  }
  const words = { "build-failed": "build failed", miscompiled: "miscompiled", "run-failed": "did not run" };
  const parts = Object.entries(counts).map(([k, n]) => `${n} ${words[k] || k}`);
  if (!parts.length) return null;
  const title = parts.join(", ");
  return el("span", { class: "fail-mark", title, "aria-label": title }, "!");
}

function eyeIcon(off) {
  const i = el("span", { class: "eye", "aria-hidden": "true" });
  i.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/>'
    + (off ? '<path d="M2.5 13.5l11-11"/>' : "") + "</svg>";
  return i;
}

// Matrix

const ICON_FAIL = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>';
const ICON_BAD = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l6.6 11.7H1.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.2v3.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.6" r="0.9" fill="currentColor"/></svg>';

// A failed status as it reads after a benchmark's name.
const STATUS_TEXT = { "build-failed": "failed to build", miscompiled: "miscompiled", "run-failed": "did not run" };

function statusChip(r) {
  const kind = r ? r.status : "missing";
  const label = { "build-failed": "Build failed", miscompiled: "Miscompiled", "run-failed": "Did not run",
    missing: "Not run" }[kind] || kind;
  const s = el("span", { class: "status " + kind });
  s.innerHTML = kind === "miscompiled" ? ICON_BAD : ICON_FAIL;
  s.append(label);
  return s;
}

// Each benchmark takes two rows, cycles above bytes, each cell one value as
// in a table of one measure. A failure fills both rows of its column.
function renderMatrix() {
  const table = $("matrix");
  table.replaceChildren();
  const cs = compilers();
  const head = el("tr", {}, el("th", { scope: "col", colspan: "2" }, "Benchmark"));
  for (const c of cs) head.append(el("th", { scope: "col", class: "c" }, resultName(c)));
  table.append(el("thead", {}, head));

  const body = el("tbody");
  for (const [group, bs] of benchGroups()) for (const b of bs) {
    // Where the page is too narrow for the names beside the table, a row
    // inside it starts each group.
    if (group && b === bs[0]) {
      body.append(el("tr", { class: "g-sep" },
        el("th", { scope: "rowgroup", colspan: String(cs.length + 2) }, el("span", {}, group))));
    }
    const rs = cs.map((c) => result(c, b));
    const rows = HISTORY_METRICS.map(([m, name], k) => el("tr", { class: k ? "b-sub" : "b-top", "data-group": group },
      k ? null : el("th", { scope: "rowgroup", rowspan: "2" }, el("a", { class: "b-name", href: `#src/${b}` }, b)),
      el("th", { scope: "row", class: "ml" }, name)));

    HISTORY_METRICS.forEach(([m], k) => {
      const vals = rs.map((r) => valueOf(r, m)).filter((v) => v != null);
      const best = Math.min(...vals);
      const top = Math.max(...vals);
      const tone = barTones(cs.map((c, i) => [c, valueOf(rs[i], m)]).filter(([, v]) => v != null));
      const base = valueOf(result(baseline(), b), m);
      cs.forEach((c, i) => {
        const r = rs[i];
        const v = valueOf(r, m);
        if (v == null) {
          if (k) return;
          const td = el("td", { class: "cell fail", rowspan: "2" }, statusChip(r));
          if (r?.reason) {
            td.tabIndex = 0;
            const show = () => showTip(td, (t) => {
              t.append(el("div", { class: "t-head" }, `${label(c)} · ${b}`), el("div", { class: `t-why ${r.status}` }, r.reason));
              if (r.detail.toLowerCase() !== r.reason.toLowerCase()) t.append(el("div", {}, r.detail));
            });
            td.addEventListener("pointerenter", show);
            td.addEventListener("focus", show);
            td.addEventListener("pointerleave", hideTip);
            td.addEventListener("blur", hideTip);
          }
          rows[k].append(td);
          return;
        }
        const isBest = v === best;
        const td = el("td", { class: "cell" + tone(c, v), tabindex: "0" },
          el("span", { class: "v" }, el("span", { class: "n" }, m === "cycles" ? compact(v) : v.toLocaleString("en-US")),
            el("span", { class: "r" }, base ? ratio(v / base) : "")),
          el("span", { class: "bar" }, el("i", { style: `width:${(v / top) * 100}%` })));
        const rank = vals.filter((x) => x < v).length + 1;
        const show = () => showTip(td, (t) => {
          t.append(el("div", { class: "t-head" }, `${label(c)} · ${b}`),
            el("div", { class: "t-val" }, full(v, m)));
          if (m === "cycles") t.append(el("div", {}, seconds(v)));
          if (base) t.append(el("div", {}, `${ratio(v / base)} ${label(baseline())}`));
          t.append(el("div", {}, isBest ? `Best of ${vals.length}` : `${rank} of ${vals.length}`));
        });
        td.addEventListener("pointerenter", show);
        td.addEventListener("focus", show);
        td.addEventListener("pointerleave", hideTip);
        td.addEventListener("blur", hideTip);
        rows[k].append(td);
      });
    });
    body.append(...rows);
  }
  table.append(body);
  placeGroups();
}

// Puts each group's name beside its rows, outside the table.
function placeGroups() {
  const box = $("matrix-groups");
  const body = $("matrix").tBodies[0];
  if (!body) return;
  const origin = box.parentElement.getBoundingClientRect().top;
  const spans = [];
  for (const tr of body.rows) {
    if (tr.classList.contains("g-sep")) continue;
    const { top, bottom } = tr.getBoundingClientRect();
    const last = spans.at(-1);
    if (last && last.group === tr.dataset.group) last.bottom = bottom;
    else spans.push({ group: tr.dataset.group, top, bottom });
  }
  box.replaceChildren(...spans.filter((s) => s.group).map((s) => el("div", {
    class: "mg", style: `top:${s.top - origin}px;height:${s.bottom - s.top}px`,
  }, el("span", {}, s.group))));
}

// History

// The marks put on a run's point: a cross where the compiler newly failed a
// benchmark, a check mark where it passed one that failed the run before, and
// a question mark at the first version that may be overfitted.
const FLAG = {
  bad: { path: "path://M0,0L7,7M7,0L0,7", size: 7, color: "critical" },
  good: { path: "path://M0,3.4L2.7,6.1L8,0.1", size: [8, 6], color: "good" },
  overfit: { path: "path://M0,2.5C0,1,1.1,0,2.6,0C4.1,0,5.2,1,5.2,2.4C5.2,4.2,2.6,4.2,2.6,6.2M2.6,9L2.6,9.1",
    size: [6.5, 11.4], color: "overfit" },
};
const HISTORY_METRICS = [["cycles", "Cycles"], ["size", "Bytes"]];

// The chart on screen and what it shows. Its zoom, as start and end
// percentages, lasts through every redraw; a benchmark's file is fetched once.
const hist = { chart: null, drawn: null, range: [0, 100], files: {}, view: null };

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// The colors and fonts the charts take from the stylesheet, read again on
// every draw so they follow the theme.
function palette() {
  const v = {};
  for (const n of ["surface", "ink", "ink-2", "muted", "grid", "axis", "wash", "accent", "bar", "slow",
    "critical", "good", "overfit", "mono", "sans"]) v[n] = cssVar(`--${n}`);
  return v;
}

function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// The compilers drawn in the History chart: the viewer's choice, or the ones
// compilers-info.toml marks with "history".
function historyShown() {
  try {
    const saved = JSON.parse(load("history"));
    if (Array.isArray(saved)) return new Set(saved);
  } catch (_) { /* nothing saved */ }
  return new Set(Object.keys(info).filter((c) => info[c].history));
}

function dropHistoryChart() {
  hist.chart?.dispose();
  hist.chart = null;
  hist.drawn = null;
}

// A benchmark's values over every run, fetched the first time it is asked
// for; null where there is none, as before the first publish that wrote them.
async function historyFile(b) {
  if (!(b in hist.files)) {
    hist.files[b] = await getData(`history/${b}.json`)
      .catch(() => null);
  }
  return hist.files[b];
}

// Each compiler's cycles and bytes per run on the selected CPU and preset,
// and each as a ratio to the baseline's: the geometric means and scores, or
// one benchmark's own values. A note says what changed at a run: the
// summary's entries, or the status the benchmark failed with.
function historySeries(cs) {
  const runs = index.runs;
  const file = state.hbench ? hist.files[state.hbench] : null;
  // The file's runs by id, so a file newer or older than index.json still lines up.
  const at = new Map((file?.runs || []).map((id, k) => [id, k]));
  return cs.map((c) => {
    const s = { c, cycles: [], size: [], notes: [], ratio: { cycles: [], size: [] } };
    runs.forEach((r) => {
      if (state.hbench) {
        const h = (withLto(c) ? file?.lto : file)?.[state.target]?.[state.preset]?.[c];
        const base = file?.[state.target]?.[state.preset]?.[baseline()];
        const k = at.get(r.id);
        for (const [m] of HISTORY_METRICS) {
          const v = h?.[m][k] ?? null;
          s[m].push(v);
          s.ratio[m].push(v != null && base?.[m][k] ? v / base[m][k] : null);
        }
        s.notes.push(h?.status?.[k] ? { status: h.status[k] } : null);
      } else {
        const cy = summaryOf(r, "cycles", c);
        const sz = summaryOf(r, "size", c);
        s.cycles.push(cy?.value || null);
        s.size.push(sz?.value || null);
        s.ratio.cycles.push(cy?.score || null);
        s.ratio.size.push(sz?.score || null);
        s.notes.push(cy?.new_failures || cy?.fixed ? { cycles: cy, size: sz } : null);
      }
    });
    return s;
  }).filter((s) => s.cycles.some((v) => v != null));
}

// The first and last run the period picked shows, for Size vs speed.
function historyWindow() {
  const last = index.runs.length - 1;
  return hist.range.map((p) => Math.round((p / 100) * last));
}

// The runs of nulls with a value on both sides, as the indices of those two values.
function gapsOf(vals) {
  const gaps = [];
  let prev = null;
  vals.forEach((v, i) => {
    if (v == null) return;
    if (prev != null && i > prev + 1) gaps.push([prev, i]);
    prev = i;
  });
  return gaps;
}

// The value a gap's dashed line has at run i.
function bridged(vals, i) {
  let a = i;
  while (a >= 0 && vals[a] == null) a--;
  let b = i;
  while (b < vals.length && vals[b] == null) b++;
  if (a < 0) return vals[b] ?? null;
  if (b >= vals.length) return vals[a];
  return vals[a] + ((vals[b] - vals[a]) * (i - a)) / (b - a);
}

// Where a compiler newly failed and where it passed after failing, on one measure
// whose values are `at`. Over all benchmarks the summary says so at the run;
// on one, a failure starts a gap, at the height of its dashed line, and a pass
// ends one. Also the first run that may be overfitted.
function runMarks(s, at) {
  const marks = [];
  const from = overfitRun(s);
  const fromY = from < 0 ? null : at[from] ?? bridged(at, from);
  if (fromY != null) marks.push({ i: from, y: fromY, kind: "overfit" });
  s.notes.forEach((n, i) => {
    if (n?.cycles) {
      // A run where nothing passed has no value; its mark sits on the dashed line.
      const y = at[i] ?? bridged(at, i);
      if (y == null) return;
      if (Object.keys(n.cycles.new_failures || {}).length) marks.push({ i, y, kind: "bad" });
      if (n.cycles.fixed?.length) marks.push({ i, y, kind: "good" });
    }
    if (!state.hbench || !i) return;
    if (n?.status && at[i - 1] != null) marks.push({ i, y: bridged(at, i), kind: "bad" });
    if (at[i] != null && s.notes[i - 1]?.status) marks.push({ i, y: at[i], kind: "good" });
  });
  return marks;
}

// The runs the period shows, widened to whole runs.
function visibleRuns() {
  const last = index.runs.length - 1;
  return [Math.floor((hist.range[0] / 100) * last), Math.ceil((hist.range[1] / 100) * last)];
}

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x));
  const f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

// A ratio axis that fits the lines over the runs in view, dashed stretches
// too, with round ticks.
function fitAxis(lines) {
  const [a, b] = visibleRuns();
  let lo = Infinity;
  let hi = -Infinity;
  for (const at of lines) {
    const first = at.findIndex((x) => x != null);
    const last = at.findLastIndex((x) => x != null);
    for (let i = Math.max(a, first); i <= Math.min(b, last); i++) {
      const v = at[i] ?? bridged(at, i);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  if (lo > hi) return { min: null, max: null, interval: null };
  const range = Math.max(hi - lo, 0.2);
  const step = niceStep(range / 4);
  const pad = Math.max(range * 0.05, step * 0.1);
  return { min: Math.floor((lo - pad) / step) * step, max: Math.ceil((hi + pad) / step) * step, interval: step };
}

function historyTip(t, idx) {
  const { series, swatch } = hist.view;
  t.append(el("div", { class: "t-head" }, index.runs[idx].id + (state.hbench ? ` · ${state.hbench}` : "")));
  const rows = series.filter((s) => s.cycles[idx] != null || s.notes[idx])
    .sort((a, b) => (a.ratio.cycles[idx] ?? Infinity) - (b.ratio.cycles[idx] ?? Infinity));
  const grid = el("div", { class: "t-grid" }, el("span"), el("span"), el("span", { class: "t-col" }, "Cycles"),
    el("span", { class: "t-col" }, "Bytes"));
  for (const s of rows) {
    const st = s.notes[idx]?.status;
    grid.append(el("i", { style: swatch(s.c) }), el("span", {}, label(s.c)));
    if (s.cycles[idx] == null) {
      grid.append(el("b", { class: "t-fail t-span" }, st ? STATUS_TEXT[st] || st : "nothing passed"));
    } else {
      for (const [m] of HISTORY_METRICS) {
        const r = s.ratio[m][idx];
        grid.append(el("b", { title: m === "cycles" ? full(s.cycles[idx], m) : full(s.size[idx], m) }, r ? ratio(r) : "—"));
      }
    }
  }
  t.append(grid);
  for (const s of rows) {
    const n = s.notes[idx];
    const overfit = overfitRun(s) === idx;
    if (!n?.cycles && !overfit) continue;
    const box = el("div", { class: "t-change" }, el("div", { class: "t-name" }, label(s.c)));
    t.append(box);
    if (overfit) {
      const until = info[s.c]["overfit-until"];
      box.append(el("div", {}, el("span", { class: "overfit-mark" }, "?"),
        ` ${OVERFIT_TEXT} from here${until ? ` until ${until}` : ""}`));
    }
    if (!n?.cycles) continue;
    for (const [b, st] of Object.entries(n.cycles.new_failures || {})) {
      box.append(el("div", {}, el("span", { class: "bad" }, "✕"), ` ${b} ${STATUS_TEXT[st] || st}`));
    }
    for (const b of n.cycles.fixed || []) box.append(el("div", {}, el("span", { class: "good" }, "✓"), ` ${b} now passes`));
    for (const [m, name] of HISTORY_METRICS) {
      const prev = s[m][idx - 1];
      if (prev && n[m]?.step) {
        box.append(el("div", { class: "t-step" },
          `${name} ${percent(s[m][idx] / prev)}, same benchmarks ${percent(n[m].step)}`));
      }
    }
  }
}

function historyPointTip(t, s, i) {
  t.append(el("div", { class: "t-head" }, index.runs[i].id + (state.hbench ? ` · ${state.hbench}` : "")),
    el("div", { class: "t-row" }, el("i", { style: hist.view.swatch(s.c) }), label(s.c)),
    el("div", { class: "t-row" }, "Cycles", el("b", {}, s.cycles[i].toLocaleString("en-US"))),
    el("div", { class: "t-row" }, "Bytes", el("b", {}, s.size[i].toLocaleString("en-US"))));
}

function newHistoryChart(dom) {
  // ECharts takes every wheel over the plot, whether it zooms or not, and the
  // page would not scroll past it. Only a pinch or Ctrl and the wheel get to it.
  dom.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) e.stopPropagation();
  }, { capture: true });
  const chart = echarts.init(dom, null, { renderer: "svg" });
  const zr = chart.getZr();
  zr.on("mousemove", (e) => {
    if (hist.view?.kind !== "time") return;
    const p = [e.offsetX, e.offsetY];
    if (![0, 1].some((g) => chart.containPixel({ gridIndex: g }, p))) {
      hideTip();
      return;
    }
    const last = index.runs.length - 1;
    const idx = Math.max(0, Math.min(last, Math.round(chart.convertFromPixel({ xAxisIndex: 0 }, e.offsetX))));
    const box = dom.getBoundingClientRect();
    showTipAt(box.left + e.offsetX, box.top + e.offsetY, (t) => historyTip(t, idx));
  });
  zr.on("globalout", hideTip);
  zr.on("dblclick", () => zoomHistory(null));
  chart.on("mouseover", { seriesType: "line" }, (p) => {
    if (hist.view?.kind !== "map" || !Array.isArray(p.value)) return;
    const s = hist.view.series.find((x) => x.c === p.seriesId);
    const box = dom.getBoundingClientRect();
    showTipAt(box.left + p.event.offsetX, box.top + p.event.offsetY, (t) => historyPointTip(t, s, p.value[2]));
  });
  chart.on("mouseout", { seriesType: "line" }, () => {
    if (hist.view?.kind === "map") hideTip();
  });
  // The period lasts through a switch of view. In Size vs speed it picks the
  // runs the paths go through, so they are drawn again once ECharts is done;
  // over time the axes are fitted to it.
  let pending = false;
  chart.on("datazoom", () => {
    const z = chart.getOption().dataZoom.find((d) => d.id === "time");
    if (!z || (z.start === hist.range[0] && z.end === hist.range[1])) return;
    hist.range = [z.start, z.end];
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (hist.chart !== chart) return;
      if (hist.view.kind === "map") drawHistory(false);
      // Over time the lines stay as they are; only the percent axes fit the runs in view.
      else chart.setOption({ animation: false, yAxis: HISTORY_METRICS.map(([m]) => fitAxis(hist.view.plotted[m])) });
    });
  });
  return chart;
}

// Narrows (f < 1) or widens the view about its middle: the time axis, or in
// Size vs speed the plot. Null shows everything, over every run.
function zoomHistory(f) {
  const zs = hist.chart?.getOption().dataZoom || [];
  const ids = hist.view?.kind === "map" ? ["map-x", "map-y"] : ["time"];
  for (const id of f ? ids : [...ids, "time"]) {
    const z = zs.find((d) => d.id === id);
    if (!z) continue;
    let [start, end] = [0, 100];
    if (f) {
      const mid = (z.start + z.end) / 2;
      const half = Math.min(50, Math.max(1, ((z.end - z.start) / 2) * f));
      start = Math.max(0, Math.min(mid - half, 100 - 2 * half));
      end = start + 2 * half;
    }
    hist.chart.dispatchAction({ type: "dataZoom", dataZoomId: id, start, end });
  }
}

function setupZoomButtons() {
  const box = $("history-zoom");
  for (const [text, name, f] of [["−", "Zoom out", 1.6], ["+", "Zoom in", 0.6], ["Reset", "Show everything", null]]) {
    const b = el("button", { type: "button", "aria-label": name, title: name }, text);
    b.addEventListener("click", () => zoomHistory(f));
    box.append(b);
  }
}

function axisText(v) {
  return { fontFamily: v.sans, fontSize: 11.5, color: v.muted };
}

// A bar that zooms an axis. Zooming only magnifies: every point stays, and
// what falls outside the plot is clipped.
function zoomSlider(v, extra) {
  return {
    type: "slider", filterMode: "none", showDataShadow: false,
    borderColor: v.grid, backgroundColor: "transparent", fillerColor: alpha(v.accent, 0.14),
    handleStyle: { color: v.surface, borderColor: v.axis },
    moveHandleStyle: { color: v.axis },
    emphasis: { handleStyle: { borderColor: v.accent }, moveHandleStyle: { color: v.accent } },
    textStyle: axisText(v), ...extra,
  };
}

// A pinch or Ctrl and the wheel zooms, a drag pans; on a touch screen a drag
// scrolls the page.
function insideZoom(extra) {
  const touch = matchMedia("(pointer: coarse)").matches;
  return { type: "inside", filterMode: "none", zoomOnMouseWheel: "ctrl", moveOnMouseWheel: false,
    moveOnMouseMove: !touch, preventDefaultMouseMove: !touch, ...extra };
}

// The plot's left and right margins: room for the axis labels and for the
// names at the line ends. A narrow chart leaves no more than they take.
function plotSides() {
  if (hist.chart.getWidth() >= 520) return { left: 56, right: 100 };
  const longest = Math.max(...hist.view.series.map((s) => label(s.c).length));
  return { left: 44, right: 16 + 7 * longest };
}

function lineStyle(s) {
  return { width: 2, type: hist.view.dashed(s.c) ? [6, 4] : "solid", cap: "round", join: "round" };
}

function endLabel(v, s) {
  return { show: true, formatter: () => label(s.c), distance: 8, fontFamily: v.mono, fontSize: 11.5, color: v["ink-2"] };
}

// The marks of one kind as series on axis pair g, over every line and on a
// halo of the background.
function flagSeries(v, kind, data, id, g = 0) {
  const f = FLAG[kind];
  return [true, false].map((halo) => ({
    id: `flag:${id}:${kind}${halo ? ":halo" : ""}`, type: "scatter", xAxisIndex: g, yAxisIndex: g,
    data, silent: true, symbol: f.path, symbolSize: f.size, z: halo ? 3 : 4,
    itemStyle: { color: "transparent", borderColor: halo ? v.surface : v[f.color],
      borderWidth: halo ? 5 : 2, borderCap: "round", borderJoin: "round" },
    emphasis: { disabled: true },
  }));
}

// Both measures over time, cycles above bytes, each as a ratio to the
// baseline's, as in Overall.
function timeOption(v) {
  const { series, colorVar } = hist.view;
  const text = axisText(v);
  const ids = index.runs.map((r) => r.id);
  const sides = plotSides();
  const grids = [{ ...sides, top: 28, height: 150 }, { ...sides, top: 226, height: 150 }];
  const lines = [];
  const flags = [];
  hist.view.plotted = {};
  HISTORY_METRICS.forEach(([m], g) => {
    const marks = Object.fromEntries(Object.keys(FLAG).map((k) => [k, []]));
    hist.view.plotted[m] = [];
    for (const s of series) {
      const at = s.ratio[m].map((x) => (x == null ? null : Math.round(x * 10000) / 10000));
      const last = at.findLastIndex((x) => x != null);
      if (last < 0) continue;
      hist.view.plotted[m].push(at);
      const color = cssVar(colorVar(s.c));
      const data = at.slice();
      data[last] = { value: at[last], symbol: "circle", symbolSize: 8,
        itemStyle: { borderColor: v.surface, borderWidth: 2 } };
      lines.push({
        id: `${s.c}:${m}`, type: "line", xAxisIndex: g, yAxisIndex: g, data,
        connectNulls: false, symbol: "none", showAllSymbol: true, color,
        lineStyle: lineStyle(s), emphasis: { disabled: true },
        endLabel: endLabel(v, s), labelLayout: { moveOverlap: "shiftY" },
      });
      // Runs with no value are bridged by a faint dashed line.
      gapsOf(at).forEach(([a, b], k) => lines.push({
        id: `${s.c}:${m}:gap${k}`, type: "line", xAxisIndex: g, yAxisIndex: g,
        data: at.map((x, i) => (i === a || i === b ? x : null)), connectNulls: true,
        symbol: "none", color, silent: true, z: 1,
        lineStyle: { width: 1.5, type: [2, 4], cap: "round", opacity: 0.55 }, emphasis: { disabled: true },
      }));
      // Two marks on one run sit side by side.
      const byRun = {};
      for (const p of runMarks(s, at)) (byRun[p.i] ||= []).push(p);
      for (const ps of Object.values(byRun)) {
        ps.forEach((p, k) => marks[p.kind].push({ value: [p.i, p.y],
          symbolOffset: [(k - (ps.length - 1) / 2) * 10, 0] }));
      }
    }
    for (const kind of Object.keys(FLAG)) flags.push(...flagSeries(v, kind, marks[kind], m, g));
  });
  return {
    grid: grids,
    xAxis: grids.map((_, g) => ({
      type: "category", gridIndex: g, data: ids, boundaryGap: ids.length === 1,
      axisLabel: { ...text, show: g === 1, formatter: (id) => id.slice(5), hideOverlap: true },
      axisLine: { lineStyle: { color: v.axis } }, axisTick: { show: false },
      axisPointer: { show: true, type: "line", triggerTooltip: false, label: { show: false },
        lineStyle: { color: v.axis, width: 1, type: "solid" } },
    })),
    yAxis: HISTORY_METRICS.map(([m, name], g) => ({
      type: "value", gridIndex: g, ...fitAxis(hist.view.plotted[m]),
      name, nameLocation: "end", nameGap: 12, nameTextStyle: { ...text, align: "right", color: v["ink-2"] },
      axisLabel: { ...text, formatter: (x) => ratio(x) },
      splitLine: { lineStyle: { color: v.grid } },
    })),
    axisPointer: { link: [{ xAxisIndex: "all" }], animation: false },
    dataZoom: [
      zoomSlider(v, { id: "time", xAxisIndex: [0, 1], start: hist.range[0], end: hist.range[1],
        ...sides, bottom: 8, height: 22, labelFormatter: (_, id) => (id ? id.slice(5) : "") }),
      insideZoom({ id: "time-inside", xAxisIndex: [0, 1], start: hist.range[0], end: hist.range[1] }),
    ],
    series: [...lines, ...flags, ...HISTORY_METRICS.map((_, g) => ({
      // The baseline, at 1× in both plots.
      id: `base:${g}`, type: "line", xAxisIndex: g, yAxisIndex: g, data: [], silent: true,
      markLine: { silent: true, symbol: "none", animation: false, data: [{ yAxis: 1 }],
        lineStyle: { color: v.axis, width: 1, type: [4, 4] }, label: { show: false } },
    }))],
  };
}

// Each compiler's path through bytes and cycles over the runs of the period
// picked: a point wherever either changed. The path fades from its first
// point, hollow, to its last, ringed and named.
function mapOption(v) {
  const { series, colorVar } = hist.view;
  const text = axisText(v);
  const ids = index.runs.map((r) => r.id);
  const [i0, i1] = historyWindow();
  const sides = plotSides();
  const out = [];
  const overfit = [];
  for (const s of series) {
    const pts = [];
    for (let i = i0; i <= i1; i++) {
      const x = s.size[i];
      const y = s.cycles[i];
      const prev = pts.at(-1)?.value;
      if (x == null || y == null || (prev && prev[0] === x && prev[1] === y)) continue;
      pts.push({ value: [x, y, i] });
    }
    if (!pts.length) continue;
    // The "?" of the first run that may be overfitted, just above its point.
    const from = overfitRun(s);
    if (from >= i0 && from <= i1 && s.size[from] != null && s.cycles[from] != null) {
      overfit.push({ value: [s.size[from], s.cycles[from]], symbolOffset: [0, -14] });
    }
    const color = cssVar(colorVar(s.c));
    const fade = (k) => (pts.length > 1 ? 0.2 + (0.8 * k) / (pts.length - 1) : 1);
    pts.forEach((p, k) => Object.assign(p, { symbolSize: 5, itemStyle: { opacity: fade(k) } }));
    if (pts.length > 1) {
      Object.assign(pts[0], { symbolSize: 8, itemStyle: { color: v.surface, borderColor: color, borderWidth: 1.5, opacity: 1 } });
      out.push({
        id: `${s.c}:path`, type: "lines", coordinateSystem: "cartesian2d", silent: true, z: 1,
        data: pts.slice(1).map((p, k) => ({ coords: [pts[k].value.slice(0, 2), p.value.slice(0, 2)],
          lineStyle: { opacity: fade(k + 1) } })),
        lineStyle: { ...lineStyle(s), color, width: 1.5 },
      });
    }
    // The name goes on the last point itself: a line's end label follows the
    // x axis, and this path need not.
    Object.assign(pts.at(-1), { symbolSize: 11, itemStyle: { borderColor: v.surface, borderWidth: 2, opacity: 1 },
      label: { ...endLabel(v, s), position: "right" } });
    // The points, for the tooltip; the path is drawn above.
    out.push({
      id: s.c, type: "line", data: pts, symbol: "circle", showAllSymbol: true, color, z: 2,
      lineStyle: { opacity: 0 }, emphasis: { scale: 1.4, focus: "none" }, labelLayout: { moveOverlap: "shiftY" },
    });
  }
  const value = (name, fmt) => ({
    type: "value", scale: true, boundaryGap: ["6%", "6%"], name, nameTextStyle: { ...text, color: v["ink-2"] },
    axisLabel: { ...text, formatter: fmt, hideOverlap: true }, splitLine: { lineStyle: { color: v.grid } },
  });
  return {
    // The second grid holds only the time axis the period bar works on.
    grid: [{ ...sides, top: 28, bottom: 74 }, { ...sides, bottom: 40, height: 1, show: false }],
    xAxis: [{ ...value("Bytes", (n) => n.toLocaleString("en-US")), nameLocation: "end", nameGap: 12 },
      { type: "category", gridIndex: 1, data: ids, show: false }],
    yAxis: [{ ...value("Cycles", compact), nameLocation: "end", nameGap: 12,
      nameTextStyle: { ...text, color: v["ink-2"], align: "right" } },
    { type: "value", gridIndex: 1, show: false }],
    dataZoom: [
      zoomSlider(v, { id: "time", xAxisIndex: 1, start: hist.range[0], end: hist.range[1],
        ...sides, bottom: 8, height: 22, labelFormatter: (_, id) => (id ? id.slice(5) : "") }),
      insideZoom({ id: "map-x", xAxisIndex: 0 }),
      insideZoom({ id: "map-y", yAxisIndex: 0 }),
    ],
    series: [...out, ...flagSeries(v, "overfit", overfit, "map")],
  };
}

function drawHistory(animate) {
  const v = palette();
  const option = hist.view.kind === "map" ? mapOption(v) : timeOption(v);
  const fresh = hist.drawn !== hist.view.kind;
  hist.chart.setOption({
    animation: animate, animationDuration: 500, animationDurationUpdate: 400,
    textStyle: { fontFamily: v.sans }, ...option,
  }, fresh ? { notMerge: true } : { replaceMerge: ["series"] });
  hist.drawn = hist.view.kind;
}

// The benchmarks History can show instead of the geometric mean, in the
// site's groups, and which is picked.
function renderHistoryPicker() {
  const pick = $("history-bench");
  const known = Object.keys(run.benchmarks).filter((b) => ["core", "extended"].includes(tierOf(b)));
  if (!known.includes(state.hbench)) state.hbench = "";
  const groups = [...BENCH_GROUPS.core, ...BENCH_GROUPS.extended];
  const grouped = groups.flatMap(([, bs]) => bs);
  pick.replaceChildren(el("option", { value: "" }, "All, geometric mean"));
  for (const [g, bs] of [...groups, ["Other", known.filter((b) => !grouped.includes(b)).sort()]]) {
    const opts = bs.filter((b) => known.includes(b)).map((b) => el("option", { value: b }, b));
    if (opts.length) pick.append(el("optgroup", { label: g }, ...opts));
  }
  pick.value = state.hbench;
}

function showBenchHistory(b) {
  state.hbench = b;
  $("history-bench").value = b;
  store("view", JSON.stringify(state));
  renderHistory({ animate: true });
  $("history").scrollIntoView({ behavior: "smooth" });
}

async function renderHistory({ animate = false } = {}) {
  const box = $("history-chart");
  const runs = index.runs;
  if (!runs.length) {
    dropHistoryChart();
    box.replaceChildren(el("p", { class: "empty" }, "No history yet."));
    return;
  }
  if (state.hbench) await historyFile(state.hbench);

  const cs = compilers();
  // A compiler keeps its color on both CPUs and whatever is switched off.
  const rest = runCompilers().filter((c) => !run.compilers[c].baseline && !SERIES_FIXED[c]);
  const free = SERIES.filter((s) => !Object.values(SERIES_FIXED).includes(s));
  const colorVar = (c) => SERIES_FIXED[c] || free[rest.indexOf(c) % free.length];
  // Past the palette, colors come round again on dashed lines.
  const dashed = (c) => rest.indexOf(c) >= free.length;
  const swatch = (c) => dashed(c)
    ? `background:repeating-linear-gradient(90deg, var(${colorVar(c)}) 0 4px, transparent 4px 7px)`
    : `background:var(${colorVar(c)})`;
  const shown = historyShown();

  const legend = el("div", { class: "legend" });
  for (const c of cs) {
    const b = el("button", { type: "button", "aria-pressed": String(shown.has(c)) },
      el("i", { style: swatch(c) }), label(c));
    b.addEventListener("click", () => {
      if (shown.has(c)) shown.delete(c);
      else shown.add(c);
      store("history", JSON.stringify([...shown]));
      renderHistory();
    });
    legend.append(b);
  }
  // What the dashed line at 1× is, over time.
  if (state.hview !== "map") {
    legend.append(el("span", { class: "legend-base" }, el("i"), `${label(baseline())} = 1×`));
  }
  const empty = (text) => {
    dropHistoryChart();
    box.replaceChildren(legend, el("p", { class: "empty" }, text));
  };
  if (state.hbench && !hist.files[state.hbench]) return empty("No history for this benchmark yet.");
  const series = historySeries(cs.filter((c) => shown.has(c)));
  if (!series.length) return empty(shown.size ? "Nothing passed." : "Nothing selected.");

  const dom = hist.chart?.getDom() || el("div", { class: "h-chart", role: "img",
    "aria-label": "Cycles and bytes per compiler over time" });
  box.replaceChildren(legend, dom);
  if (hist.chart) hist.chart.resize();
  else hist.chart = newHistoryChart(dom);
  hist.view = { kind: state.hview === "map" ? "map" : "time", series, swatch, colorVar, dashed };
  drawHistory(animate);
}

// C support

const STANDARDS = ["C2y", "C23", "C11", "C99"];
// The freely available draft WG14 lists for each standard.
const STANDARD_DRAFT = {
  C2y: "N3886", C23: "N3220", C11: "N1570", C99: "N1256",
};
const WG14_DOCS = "https://www.open-std.org/jtc1/sc22/wg14/www/docs/";

// The standards whose features are folded away; all of them at first.
function cstdClosed() {
  try {
    const saved = JSON.parse(load("cstd-closed"));
    if (Array.isArray(saved)) return new Set(saved);
  } catch (_) { /* nothing saved */ }
  return new Set(STANDARDS);
}

// cppstat's descriptions: `code`, _terms_ and Markdown links. A _term_ stands
// on its own, so names such as __has_c_attribute stay as they are.
function descNodes(text) {
  const out = [];
  const plain = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  plain.split(/(`[^`]+`|(?<!\w)_[^_\s][^_]*_(?!\w))/).forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 0) out.push(part);
    else if (part.startsWith("`")) out.push(el("code", {}, part.slice(1, -1)));
    else out.push(el("em", {}, part.slice(1, -1)));
  });
  return out;
}

const CSTD_MARK = { ok: "✓", allowed: "✓", bad: "✗", no: "—" };

// How a compiler did with a feature, given its probe's result. "allowed" is a
// failure that is hard to call a violation of the standard, and counts as
// working: allowed.toml and manual.toml say which those are.
function cstdKind(f, c, r) {
  if (f.check === "manual") return f.results[c]?.result || "";
  if (!r) return "";
  if (r.status === "ok") return "ok";
  if (cstdAllowed(f, c, r)) return "allowed";
  return r.status === "miscompiled" ? "bad" : "no";
}

const cstdWorks = (kind) => kind === "ok" || kind === "allowed";

// Only the failure the note is about: another one of the same probe counts.
function cstdAllowed(f, c, r) {
  const a = f.allowed?.[c];
  return a && (r.detail || "").includes(a.detail) ? a : null;
}

function hoverTip(td, fill) {
  td.tabIndex = 0;
  const show = () => showTip(td, fill);
  td.addEventListener("pointerenter", show);
  td.addEventListener("focus", show);
  td.addEventListener("pointerleave", hideTip);
  td.addEventListener("blur", hideTip);
}

function cstdCell(r, c, feature) {
  const kind = cstdKind(feature, c, r);
  const td = el("td", { class: `res ${kind}` }, CSTD_MARK[kind] || "");
  if (r && r.status !== "ok") {
    const allowed = cstdAllowed(feature, c, r);
    hoverTip(td, (t) => {
      t.append(el("div", { class: "t-head" }, label(c)), el("div", {}, ...descNodes(feature.description)));
      if (allowed) t.append(el("div", { class: "t-why" }, allowed.note));
      else if (r.reason) t.append(el("div", { class: `t-why ${r.status}` }, r.reason));
      if (r.detail && r.detail.toLowerCase() !== (r.reason || "").toLowerCase()) t.append(el("div", {}, r.detail));
    });
  }
  return td;
}

// A feature checked manually says what the compiler did and the version that
// did it, since the check does not run again with each new one.
function cstdManualCell(m, c, feature) {
  const checked = cstdInfo.compilers?.[c];
  if (!m || !checked) return el("td", { class: "res" });
  const td = el("td", { class: `res ${m.result}` }, CSTD_MARK[m.result], el("span", { class: "manual-mark" }, "*"));
  hoverTip(td, (t) => {
    t.append(el("div", { class: "t-head" }, label(c)), el("div", {}, ...descNodes(feature.description)),
      el("div", { class: "t-manual" },
        `Checked manually on ${m.checked || checked.checked} with ${m.version || checked.version}`),
      el("div", {}, m.note));
  });
  return td;
}

// The features in cppstat's order: a probe's result comes from the run, and a
// feature checked manually carries its own. Without cstd.json, the run's probes.
function cstdRows() {
  if (!cstdInfo) {
    return Object.entries(run.benchmarks).filter(([, v]) => v.tier === "cstd")
      .map(([bench, v]) => ({ bench, check: "run", ...v }));
  }
  return cstdInfo.features.filter((f) => f.check === "manual" || (f.check === "run" && run.benchmarks[f.bench]));
}

// Every compiler's probes, whatever CPU is selected: each ran on its first.
// The table is built again only when the compilers shown change, and a
// standard folds by hiding its rows, so the columns and the page stay put.
let cstdShown = null;

function renderCstd() {
  const feats = cstdRows();
  $("cstd").hidden = !feats.length;
  if (!feats.length) return;
  const hidden = hiddenSet();
  const cs = runCompilers().filter((c) => !run.compilers[c].baseline && !hidden.has(c)
    && run.results.some((r) => r.compiler === c && tierOf(r.bench) === "cstd"));
  if (cstdShown === cs.join()) return;
  cstdShown = cs.join();
  const res = (c, b) => run.results.find((r) => r.compiler === c && r.bench === b);

  const table = $("cstd-table");
  table.replaceChildren();
  // The compilers share what the feature and paper columns leave, equally; a
  // long name breaks at its hyphen or space.
  const cols = el("colgroup", {}, el("col", { class: "c-feature" }), el("col", { class: "c-paper" }));
  for (const c of cs) cols.append(el("col"));
  table.append(cols);
  table.style.setProperty("--compilers", cs.length);

  const head = el("tr", {}, el("th", { scope: "col" }, "Feature"),
    el("th", { scope: "col", class: "papers" }, "Paper"));
  for (const c of cs) head.append(el("th", { scope: "col", class: "c" }, el("span", { class: "c-name" }, label(c))));
  table.append(el("thead", {}, head));

  const closed = cstdClosed();
  for (const std of STANDARDS) {
    const rows = feats.filter((f) => f.standard === std);
    if (!rows.length) continue;
    const body = el("tbody", { class: closed.has(std) ? "closed" : "" });
    const toggle = el("button", { type: "button", class: "cstd-toggle", "aria-expanded": String(!closed.has(std)) },
      el("span", { class: "chev", "aria-hidden": "true" }, "›"), std,
      el("span", { class: "cstd-count" }, `${rows.length} features`));
    toggle.addEventListener("click", () => {
      const open = body.classList.toggle("closed") === false;
      toggle.setAttribute("aria-expanded", String(open));
      const now = cstdClosed();
      if (open) now.delete(std);
      else now.add(std);
      store("cstd-closed", JSON.stringify([...now]));
    });
    const draft = STANDARD_DRAFT[std];
    const draftLink = () => (draft
      ? el("a", { href: `${WG14_DOCS}${draft.toLowerCase()}.pdf`, title: `The ${std} draft` }, draft) : "");
    // A phone has the papers under the name instead of in their own column.
    const group = el("tr", { class: "cstd-group" },
      el("th", { scope: "rowgroup" }, toggle, el("span", { class: "f-papers" }, draftLink())),
      el("td", { class: "papers" }, draftLink()));
    for (const c of cs) {
      const n = rows.filter((f) => cstdWorks(cstdKind(f, c, res(c, f.bench)))).length;
      // One hue, deeper the more of the standard works.
      const share = n / rows.length;
      group.append(el("td", { class: "cstd-sum", title: `${label(c)}: ${n} of ${rows.length} ${std} features work`,
        style: `--share:${Math.round(share * 100)}%` }, `${n}/${rows.length}`));
    }
    body.append(group);
    for (const f of rows) {
      const tr = el("tr", { class: "cstd-row" },
        el("th", { scope: "row" }, el("a", { class: "f-name", href: `#src/${f.bench}` }, ...descNodes(f.description)),
          el("span", { class: "f-papers" }, ...paperLinks(f.papers))),
        el("td", { class: "papers" }, ...paperLinks(f.papers)));
      for (const c of cs) {
        tr.append(f.check === "manual" ? cstdManualCell(f.results[c], c, f) : cstdCell(res(c, f.bench), c, f));
      }
      body.append(tr);
    }
    table.append(body);
  }
  renderCstdOthers();
  fitCstdNames();
}

// The compiler columns are all as wide; a name too long for one gets a
// smaller font, just enough to stay on one line, and wraps only below 9px.
function fitCstdNames() {
  for (const name of $("cstd-table").querySelectorAll("thead .c-name")) {
    name.style.fontSize = "";
    name.classList.remove("wrap");
    const th = name.parentElement;
    const style = getComputedStyle(th);
    const room = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const need = name.getBoundingClientRect().width;
    if (room <= 0 || need <= room) continue;
    const size = parseFloat(getComputedStyle(name).fontSize) * room / need;
    name.style.fontSize = `${Math.max(9, Math.floor(size * 10) / 10)}px`;
    if (size < 9) name.classList.add("wrap");
  }
}

function paperLinks(papers) {
  return Object.entries(papers || {}).map(([n, u]) => el("a", { href: u }, n));
}

// The features no probe or manual check covers, folded away under the table,
// each with the reason.
function renderCstdOthers() {
  const box = $("cstd-others");
  const others = (cstdInfo?.features || []).filter((f) => f.check === "none");
  box.hidden = !others.length;
  if (!others.length || box.dataset.built) return;
  box.dataset.built = "1";
  $("cstd-others-count").textContent = `${others.length} more features not checked`;
  const table = $("cstd-others-table");
  table.append(el("colgroup", {}, el("col", { class: "c-feature" }), el("col", { class: "c-paper" }), el("col")),
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Feature"), el("th", { scope: "col" }, "Paper"),
      el("th", { scope: "col" }, "Why"))));
  for (const std of STANDARDS) {
    const rows = others.filter((f) => f.standard === std);
    if (!rows.length) continue;
    const body = el("tbody", {}, el("tr", { class: "cstd-group" },
      el("th", { scope: "rowgroup", colspan: "3" }, std, el("span", { class: "cstd-count" }, `${rows.length} features`))));
    for (const f of rows) {
      body.append(el("tr", {}, el("th", { scope: "row" }, ...descNodes(f.description)),
        el("td", { class: "papers" }, ...paperLinks(f.papers)), el("td", { class: "why" }, ...descNodes(f.why))));
    }
    table.append(body);
  }
}

// Compilers and benchmarks

function renderCompilers() {
  const box = $("compiler-cards");
  box.replaceChildren();
  for (const name of runCompilers()) {
    const c = run.compilers[name];
    if (c.baseline) continue;
    const about = info[name] || {};
    const facts = el("dl", { class: "p-facts" });
    const fact = (k, v) => v && facts.append(el("dt", {}, k), el("dd", {}, v));
    fact("Language", about["language-url"] && about.language
      ? el("a", { href: about["language-url"] }, about.language) : about.language);
    fact("License", about.license);
    fact("Builds", c.nightly ? `Every day from ${about.branch || "its development branch"}`
      : c.latest ? "Its latest release, fetched every day" : "A fixed release");
    fact("Last commit", about.last_commit);
    const flags = el("dl", { class: "p-facts" });
    for (const t of ["z80", "sm83"]) {
      for (const p of PRESETS) {
        const f = c.flags?.[t]?.[p];
        if (f) flags.append(el("dt", {}, `${CPU_NAME[t]} ${PRESET_NAME[p]}`), el("dd", {}, el("code", {}, f.join(" ") || "(none)")));
      }
    }
    const options = el("details", { class: "p-options" }, el("summary", {}, "Compiler options"), flags);
    const host = about.homepage ? new URL(about.homepage).host + new URL(about.homepage).pathname.replace(/\/$/, "") : "";
    const logo = el("div", { class: "p-logo" });
    if (about.logo) logo.append(el("img", { src: about.logo, alt: "", class: about["pixel-art"] ? "pixel" : "" }));
    box.append(el("article", { class: "profile" }, logo, el("div", { class: "p-main" },
      el("header", { class: "p-head" },
        el("h3", {}, label(name)),
        el("span", { class: "p-ver" }, c.version),
        about.homepage ? el("a", { class: "p-link", href: about.homepage }, host) : null),
      el("div", { class: "p-body" },
        el("div", { class: "p-text" }, el("p", {}, about.description || ""),
          about.since ? el("p", { class: "p-since" }, `Since ${about.since}`) : null, badges(name, c),
          isOverfit(name) && about["overfit-why"] ? el("p", { class: "p-why" }, about["overfit-why"]) : null),
        el("div", { class: "p-side" }, facts, options)))));
  }
}

const BAR_TEXT = { cycles: compact, size: (n) => n.toLocaleString("en-US") };

// Each compiler's geometric mean over the benchmarks `bs` at every level,
// keyed "compiler:preset", scored as publish.py scores the core ones: its
// ratio to the baseline over the benchmarks both passed, times the
// baseline's own geometric mean. A benchmark it failed so counts as being
// as fast and as small, next to the baseline, as the ones it passed.
function levelMeans(cs, bs) {
  const geo = (xs) => Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);
  const ok = (r) => r?.status === "ok";
  const means = {};
  for (const p of PRESETS) {
    const base = bs.map((b) => resultFor(baseline(), b, p));
    for (const c of cs) {
      const rs = bs.map((b) => resultFor(c, b, p));
      const m = { ran: rs.some((r) => r && r.status !== "unsupported") };
      for (const [key] of HISTORY_METRICS) {
        const both = rs.map((r, k) => [r, base[k]]).filter(([r, b]) => ok(r) && ok(b));
        const score = both.length ? geo(both.map(([r, b]) => r[key] / b[key])) : null;
        m[key] = score && { score, value: Math.round(score * geo(base.filter(ok).map((b) => b[key]))) };
      }
      means[`${c}:${p}`] = m;
    }
  }
  return means;
}

// The card above the benchmarks: every compiler at every level, over all
// the tier's benchmarks, in cycles and in bytes.
function meanCard(cs) {
  const bs = benches();
  const means = levelMeans(cs, bs);
  const charts = el("div", { class: "bench-charts" });
  for (const [metric, title] of HISTORY_METRICS) {
    const rows = [];
    for (const c of cs) {
      for (const p of PRESETS) {
        const m = means[`${c}:${p}`];
        const v = m[metric]?.value ?? null;
        rows.push({
          c,
          name: el("span", { class: "row-name" }, resultName(c), failMark(c, p, state.tier), " ",
            el("span", { class: "preset" }, PRESET_NAME[p].toLowerCase())),
          first: p === PRESETS[0] && c !== cs[0],
          value: v,
          text: v == null ? "" : BAR_TEXT[metric](v),
          missing: el("span", { class: "ov-none" }, m.ran ? "nothing passed" : "not run"),
          note: el("div", { class: "ov-pass" }, v == null ? "" : ratio(m[metric].score)),
        });
      }
    }
    const bars = el("div", { class: "overall bars" });
    barRows(bars, rows);
    charts.append(el("div", { class: "bench-chart" }, el("h4", {}, title), bars));
  }
  // History has the geometric mean of the core benchmarks only.
  let histLink = null;
  if (state.tier === "core") {
    histLink = el("button", { type: "button", class: "bench-hist" }, "History");
    histLink.addEventListener("click", () => showBenchHistory(""));
  }
  return el("article", { class: "bench bench-mean", id: "bench-mean" },
    el("header", { class: "bench-head" }, el("h3", {}, "Geometric mean"), histLink),
    el("p", { class: "bench-text" }, `Each compiler's geometric mean over the ${bs.length} ${state.tier} benchmarks below, `
      + "at every level."),
    charts);
}

// The benchmarks whose charts were opened on a phone, where they start folded.
const openBenches = new Set();

// The button that folds a card's charts. Only a phone shows it.
function foldButton(b, card) {
  const button = el("button", { type: "button", class: "bench-fold" });
  const sync = () => {
    const open = openBenches.has(b);
    card.classList.toggle("folded", !open);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Hide results" : "Show results";
  };
  button.addEventListener("click", () => {
    if (!openBenches.delete(b)) openBenches.add(b);
    sync();
  });
  sync();
  return button;
}

// Every compiler with both presets, in cycles and in bytes, on the selected CPU.
function renderBenchmarks() {
  const box = $("bench-cards");
  box.replaceChildren();
  const cs = compilers();
  const base = baseline();
  if (cs.length) box.append(meanCard(cs));
  for (const b of benches()) {
    const about = benchInfo[b] || run.benchmarks[b];
    const charts = el("div", { class: "bench-charts" });
    for (const [metric, title] of [["cycles", "Cycles"], ["size", "Bytes"]]) {
      const rows = [];
      for (const c of cs) {
        for (const p of PRESETS) {
          const r = resultFor(c, b, p);
          const v = valueOf(r, metric);
          const bv = valueOf(resultFor(base, b, p), metric);
          rows.push({
            c,
            name: el("span", { class: "row-name" }, resultName(c), " ",
              el("span", { class: "preset" }, PRESET_NAME[p].toLowerCase())),
            first: p === PRESETS[0] && c !== cs[0],
            value: v,
            text: v == null ? "" : BAR_TEXT[metric](v),
            missing: el("span", { class: "fail-why", title: r?.detail || "" }, statusChip(r),
              r?.reason ? el("span", { class: "why" }, r.reason) : null),
            note: el("div", { class: "ov-pass" }, v != null && bv ? ratio(v / bv) : ""),
          });
        }
      }
      const bars = el("div", { class: "overall bars" });
      barRows(bars, rows);
      charts.append(el("div", { class: "bench-chart" }, el("h4", {}, title), bars));
    }
    const histLink = el("button", { type: "button", class: "bench-hist" }, "History");
    histLink.addEventListener("click", () => showBenchHistory(b));
    const card = el("article", { class: "bench", id: `bench-${b}` });
    card.append(
      el("header", { class: "bench-head" },
        el("h3", {}, el("a", { href: `#src/${b}` }, b)),
        about.url ? el("a", { class: "bench-origin", href: about.url }, about.origin) : null,
        histLink),
      el("p", { class: "bench-text" }, about.details || about.description),
      foldButton(b, card),
      charts);
    box.append(card);
  }
}

// Source viewer

const C_KEYWORDS = "auto break case const continue default do else enum extern for goto if inline register "
  + "restrict return sizeof static struct switch typedef union volatile while";
const C_TYPES = "void char short int long float double signed unsigned _Bool bool size_t uintptr_t "
  + "int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t";
const C_TOKEN = new RegExp([
  String.raw`(?<comment>\/\*[\s\S]*?\*\/|\/\/[^\n]*)`,
  String.raw`(?<pre>^[ \t]*#[^\n]*)`,
  String.raw`(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')`,
  String.raw`(?<number>\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?)[uUlLfF]*\b)`,
  `(?<keyword>\\b(?:${C_KEYWORDS.split(" ").join("|")})\\b)`,
  `(?<type>\\b(?:${C_TYPES.split(" ").join("|")})\\b)`,
].join("|"), "gm");

// Lines of highlighted code, built as DOM so file contents never reach innerHTML.
function highlight(text) {
  const code = $("viewer-code");
  code.replaceChildren();
  let line = el("span", { class: "l" });
  const add = (cls, str) => {
    const parts = str.split("\n");
    parts.forEach((part, i) => {
      if (i) {
        code.append(line, "\n");
        line = el("span", { class: "l" });
      }
      if (part) line.append(cls ? el("span", { class: "t-" + cls }, part) : part);
    });
  };
  let last = 0;
  for (const m of text.replace(/\n$/, "").matchAll(C_TOKEN)) {
    add(null, text.slice(last, m.index));
    add(Object.keys(m.groups).find((k) => m.groups[k] !== undefined), m[0]);
    last = m.index + m[0].length;
  }
  add(null, text.replace(/\n$/, "").slice(last));
  code.append(line);
}

async function showFile(bench, path) {
  for (const t of $("viewer-files").querySelectorAll("button")) {
    t.setAttribute("aria-current", String(t.dataset.path === path));
  }
  $("viewer-path").textContent = path;
  const res = await fetch(`src/${path}`);
  highlight(res.ok ? await res.text() : "// not found");
  document.querySelector(".v-code").scrollTop = 0;
  history.replaceState(null, "", `#src/${bench}/${path}`);
}

function openSource(bench, path) {
  const files = sources[bench];
  // A C feature checked manually is in no run.
  const info = benchInfo[bench] || run.benchmarks[bench] || cstdInfo?.features.find((f) => f.bench === bench);
  if (!files || !info) return;
  $("viewer-title").textContent = bench;
  const sub = $("viewer-sub");
  sub.replaceChildren(info.description);
  if (info.origin) sub.append(" \u00b7 ", info.url ? el("a", { href: info.url }, info.origin) : info.origin);
  // Files grouped by directory, in the order publish.py listed them.
  const list = $("viewer-files");
  list.replaceChildren();
  let dir = null;
  for (const f of files) {
    const d = f.slice(0, f.lastIndexOf("/"));
    if (d !== dir) {
      list.append(el("div", { class: "v-dir" }, d));
      dir = d;
    }
    const item = el("button", { type: "button", "data-path": f, title: f }, f.slice(d.length + 1));
    item.addEventListener("click", () => showFile(bench, f));
    list.append(item);
  }
  const dialog = $("viewer");
  if (!dialog.open) dialog.showModal();
  showFile(bench, files.includes(path) ? path : files[0]);
}

function routeHash() {
  const m = location.hash.match(/^#src\/([^/]+)(?:\/(.+))?$/);
  if (m) openSource(decodeURIComponent(m[1]), m[2] && decodeURIComponent(m[2]));
}

function setupViewer() {
  const dialog = $("viewer");
  dialog.querySelector(".v-close").addEventListener("click", () => dialog.close());
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    history.replaceState(null, "", location.pathname + location.search);
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && dialog.open) dialog.close();
  });
  window.addEventListener("hashchange", routeHash);
}

// Controls

// The LTO switch, and the pressed button of each of the others, with the dark
// pill behind it sliding over to it.
function syncControls() {
  $("lto").setAttribute("aria-checked", String(state.lto));
  for (const seg of document.querySelectorAll(".seg[data-key]")) {
    let on = null;
    for (const b of seg.querySelectorAll("button")) {
      const pressed = state[seg.dataset.key] === b.dataset.value;
      b.setAttribute("aria-pressed", String(pressed));
      if (pressed) on = b;
    }
    let pill = seg.querySelector(".seg-pill");
    if (!pill) {
      pill = el("span", { class: "seg-pill", "aria-hidden": "true" });
      seg.prepend(pill);
    }
    pill.hidden = !on;
    if (on) {
      pill.style.cssText = `left:${on.offsetLeft}px;top:${on.offsetTop}px;width:${on.offsetWidth}px;height:${on.offsetHeight}px`;
    }
    // Placed once without moving, it slides from then on.
    requestAnimationFrame(() => seg.classList.add("seg-ready"));
  }
}

// A switch of CPU, preset or measure animates the charts; showing or hiding
// a compiler does not.
function renderView({ animate = false } = {}) {
  syncControls();
  renderOverall();
  renderMatrix();
  renderHistory({ animate });
  renderBenchmarks();
  renderCstd();
}

function setupControls() {
  $("show-all").addEventListener("click", () => {
    setHidden(new Set());
    renderView();
  });
  $("lto").addEventListener("click", () => {
    state.lto = !state.lto;
    store("view", JSON.stringify(state));
    hideTip();
    renderView({ animate: true });
  });
  for (const seg of document.querySelectorAll(".seg[data-key]")) {
    seg.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      state[seg.dataset.key] = b.dataset.value;
      store("view", JSON.stringify(state));
      hideTip();
      if (seg.dataset.key === "hview") {
        syncControls();
        renderHistory({ animate: true });
      } else {
        renderView({ animate: true });
      }
    });
  }
  // What the four levels stand for, and what a compiler without them does.
  const hint = $("preset-hint");
  const showHint = () => showTip(hint, (t) => {
    t.append(el("div", { class: "t-head" }, "Optimization levels"),
      el("div", {}, "Minsize, Optsize, Optspeed and Aggressive stand for -Oz, -Os, -O2 and -O3."),
      el("div", { class: "t-step" }, "A compiler without a level uses its closest option, so two levels can show the same numbers. "
        + "Each compiler's flags are in the Compilers section."));
  });
  hint.addEventListener("pointerenter", showHint);
  hint.addEventListener("focus", showHint);
  hint.addEventListener("pointerleave", hideTip);
  hint.addEventListener("blur", hideTip);
  hoverTip($("lto-hint"), (t) => {
    t.append(el("div", { class: "t-head" }, "Link-time optimization"),
      el("div", {}, "Lets the compiler look at several files at the same time as it optimizes. "
        + "The compilers that can do this are currently LLVM-Z80 (LTO) and uc80."));
  });
  $("history-bench").addEventListener("change", (ev) => {
    state.hbench = ev.target.value;
    store("view", JSON.stringify(state));
    hideTip();
    renderHistory({ animate: true });
  });
  try {
    Object.assign(state, JSON.parse(load("view") || "{}"));
  } catch (_) { /* keep defaults */ }
}

function setupTheme() {
  const saved = load("theme");
  if (saved) document.documentElement.dataset.theme = saved;
  document.querySelector(".theme").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store("theme", next);
    renderHistory();
  });
  // The chart takes its colors once, so it follows the system's switch too.
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (index) renderHistory();
  });
}

// A data file, asked of the server every time: a copy the browser kept could
// be from before the last run.
async function getData(path) {
  const r = await fetch(`data/${path}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

async function main() {
  setupTheme();
  setupControls();
  setupViewer();
  index = await getData("index.json");
  run = await getData(`runs/${index.latest}.json`);
  sources = await getData("sources.json");
  info = await getData("compilers.json");
  benchInfo = await getData("benchmarks.json");
  // Older data has no list of C features beyond the run's probes.
  cstdInfo = await getData("cstd.json").catch(() => null);
  renderMeta();
  renderHistoryPicker();
  setupZoomButtons();
  renderView();
  renderCompilers();
  routeHash();
  // A tap leaves its tooltip open, so a scroll or the next tap closes it.
  if (matchMedia("(pointer: coarse)").matches) {
    for (const type of ["scroll", "pointerdown"]) document.addEventListener(type, hideTip, { capture: true, passive: true });
  }
  new ResizeObserver(placeGroups).observe($("matrix"));
  new ResizeObserver(fitCstdNames).observe($("cstd-table").parentElement);
  let width = window.innerWidth;
  window.addEventListener("resize", () => {
    syncControls();
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      renderHistory();
    }
  });
}

main();
