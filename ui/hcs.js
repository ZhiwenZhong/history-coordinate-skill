/* hcs.js — the scoring logic of hcs/cases.py and hcs/mechanisms.py, ported for the web UI.
   Keep in step with the Python: tests/test_ui.py checks both give the same numbers. */
(function (root) {
  "use strict";
  const MIN_SHARED_DIMS = 3;
  const OUTCOMES = ["collapse", "dissolved", "survived", "reformed", "transformed", "ongoing"];

  function make(data) {
    const dims = Object.keys(data.dimensions);
    const ind = Object.fromEntries(data.indicators.map(i => [i.id, i]));
    const byDim = Object.fromEntries(dims.map(d => [d, data.indicators.filter(i => i.dim === d)]));
    const mech = Object.fromEntries(data.mechanisms.map(m => [m.id, m]));
    const caseById = Object.fromEntries(data.cases.map(c => [c.id, c]));
    const cw = data.confidence_weights;

    function weight(conf) {
      let k = String(conf || "medium").toLowerCase();
      k = ({ med: "medium", mid: "medium" })[k] || k;
      return Number(cw[k] ?? cw.medium ?? 0.6);
    }

    // cases.profile: confidence-weighted mean per dimension, with coverage
    function profile(scores) {
      const out = {};
      let totW = 0, totWV = 0;
      for (const d of dims) {
        let w = 0, wv = 0, n = 0;
        for (const i of byDim[d]) {
          const s = scores[i.id];
          if (!s || typeof s !== "object" || !("value" in s)) continue;
          const x = weight(s.confidence);
          w += x; wv += x * s.value; n++;
        }
        if (n) { out[d] = { score: wv / w, n, n_total: byDim[d].length, weight: w / n }; totW += w; totWV += wv; }
      }
      out._overall = totW ? totWV / totW : null;
      return out;
    }

    // cases.phase_hint
    function phaseHint(p) {
      const s = p._overall;
      if (s == null) return "无法判定（无评分）";
      const d2 = p.D2 ? p.D2.score : 0, d3 = p.D3 ? p.D3.score : 0;
      if (s < 0.75) return "扩张/稳定";
      if (s < 1.5) return "饱和/滞胀";
      if (Math.max(d2, d3) >= 2) return "危机（单一时点无法区分危机与萧条-重组）";
      return "饱和（高压）";
    }

    // cases.similarity
    function similarity(p1, p2) {
      const shared = Object.keys(p1).filter(d => !d.startsWith("_") && d in p2);
      if (shared.length < MIN_SHARED_DIMS) return { sim: null, shared };
      let num = 0, den = 0;
      for (const d of shared) {
        const w = Math.min(p1[d].weight, p2[d].weight);
        num += w * Math.abs(p1[d].score - p2[d].score);
        den += w;
      }
      return { sim: den ? 1 - num / (3 * den) : null, shared };
    }

    function yearsToOutcome(c) {
      const y = (c.outcome || {}).year;
      return y == null || c.snapshot_year == null ? null : Number(y) - Number(c.snapshot_year);
    }

    // cases.compare
    function compare(targetId, scores, top = 5, threshold = 0.75) {
      const pt = profile(scores);
      const rows = [];
      for (const c of data.cases) {
        if (c.id === targetId) continue;
        const { sim, shared } = similarity(pt, profile(c.scores));
        if (sim != null) rows.push({ id: c.id, name: c.name, sim, shared, outcome: c.outcome, years_to_outcome: yearsToOutcome(c) });
      }
      rows.sort((a, b) => b.sim - a.sim);
      const close = rows.filter(r => r.sim >= threshold);
      const tally = {};
      for (const r of close) { const t = (r.outcome || {}).type || "unknown"; tally[t] = (tally[t] || 0) + 1; }
      return { profile: pt, matches: rows.slice(0, top), close_n: close.length, close_outcomes: tally, library_n: data.cases.length, threshold };
    }

    // mechanisms.triggered
    function triggered(scores, minValue = 2) {
      const hot = new Set(Object.entries(scores).filter(([, s]) => s && typeof s === "object" && (s.value || 0) >= minValue).map(([k]) => k));
      const out = [];
      for (const m of data.mechanisms) {
        const hit = m.indicators.filter(i => hot.has(i));
        if (hit.length) out.push({ id: m.id, name: m.name, via: hit });
      }
      out.sort((a, b) => b.via.length - a.via.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return out;
    }

    // mechanisms.Canon.filter, plus a plain-text search over the card
    function findMechanisms({ source, indicator, dim, query } = {}) {
      const q = query ? String(query).toLowerCase() : "";
      return data.mechanisms.filter(m =>
        (!source || m.source === source) &&
        (!indicator || m.indicators.includes(indicator)) &&
        (!dim || m.indicators.some(i => i.startsWith(dim + "."))) &&
        (!q || [m.name, m.statement, m.quote, m.counter, ...m.cases, ...m.signals].join(" ").toLowerCase().includes(q)));
    }

    // cases.validate (errors only), for scores Claude makes up for a new situation
    function checkScores(scores) {
      const errors = [];
      if (!scores || typeof scores !== "object") return ["scores 必须是 {指标id: {value, confidence}}"];
      for (const [k, s] of Object.entries(scores)) {
        if (!ind[k]) { errors.push(`${k}: 指标不在注册表中`); continue; }
        if (!s || typeof s !== "object" || !("value" in s)) { errors.push(`${k}: 需要 value 字段`); continue; }
        if (!Number.isInteger(s.value) || s.value < 0 || s.value > 3) errors.push(`${k}: value 必须是 0–3 的整数`);
        const c = String(s.confidence || "medium").toLowerCase();
        if (!["high", "medium", "med", "low"].includes(c)) errors.push(`${k}: confidence 必须是 high/medium/low`);
      }
      return errors;
    }

    return { data, dims, ind, byDim, mech, caseById, weight, profile, phaseHint, similarity, compare, triggered, findMechanisms, checkScores, yearsToOutcome, OUTCOMES };
  }

  const api = { make };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HCSLib = api;
})(typeof self !== "undefined" ? self : this);
