/* app.js — the web UI. Runs in two places:
   - inside claude.ai (an artifact): Claude answers through the page's `sample` capability;
   - anywhere else (GitHub Pages), the visitor picks one of:
     · free (default): Claude through Puter.js — the visitor signs in to Puter (a temporary account works)
       and the usage counts against their own Puter allowance; the site needs no key and pays nothing;
     · their own Anthropic API key, kept in their browser and sent only to api.anthropic.com
       by the official SDK (ui/vendor/). */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const f2 = x => x == null ? "—" : x.toFixed(2);
const kfmt = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
const OUT = { collapse: "崩溃", dissolved: "解体", survived: "存续", reformed: "改革", transformed: "转型", ongoing: "进行中", unknown: "未知" };
const SUGG = [
  "晚清 1860 年的压力信号和明末一样强，为什么多撑了 52 年？",
  "苏联 1985 年处在周期的哪个相位？最像历史上哪个案例，反例是什么？",
  "暴力外包（藩镇、湘军）短期救命、长期分权：这条机制的边界在哪里？",
  "Is today's US–China rivalry closer to Britain–Germany before 1914 or to the Cold War?",
  "如果我的资产、工作和居住地都绑在同一个地方，该怎样降低集中度风险？"
];
const KEY = "hcs-chat-v2", APIKEY = "hcs-api-key";
const SDK_URL = "./vendor/anthropic-sdk-1.12.0.mjs";
const PUTER_JS = "https://js.puter.com/v2/";
const RE_ID = /\b(SJ|ZT|WW|RL|TC)-\d{2}\b/g, RE_HAS = /\b(SJ|ZT|WW|RL|TC)-\d{2}\b/;
const A = window.HCSAgent;

let H = null, mode = null, sample = null, busy = false, ctrl = null, pending = null, sdkP = null, puterP = null;
// api: Anthropic-format history (own key); papi: OpenAI-format history (Puter). prov: "puter" | "key".
let state = { msgs: [], api: [], papi: [], prov: "puter", tier: "complex", model: A.MODELS[0].id, pmodel: A.PUTER_MODELS[0].id, analysis: null, pick: null };
const store = { get(k, s) { try { return (s || localStorage).getItem(k); } catch (e) { return null; } },
                set(k, v, s) { try { (s || localStorage).setItem(k, v); } catch (e) {} },
                del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} } };
try { Object.assign(state, JSON.parse(store.get(KEY) || "{}")); } catch (e) {}
if (!Array.isArray(state.papi)) state.papi = [];
if (state.prov !== "key" && state.prov !== "puter") state.prov = "puter";
if (!A.MODELS.some(m => m.id === state.model)) state.model = A.MODELS[0].id;
if (!A.PUTER_MODELS.some(m => m.id === state.pmodel)) state.pmodel = A.PUTER_MODELS[0].id;
const save = () => store.set(KEY, JSON.stringify(state));
const apiKey = () => store.get(APIKEY, sessionStorage) || store.get(APIKEY) || "";
const free = () => mode === "web" && state.prov === "puter";
// The conversation so far as plain text turns, for a provider that has not seen it (after switching).
const textHistory = () => {
  const out = [];
  for (let i = 0; i + 1 < state.msgs.length; i += 2) {
    const u = state.msgs[i], a = state.msgs[i + 1];
    if (u.role === "user" && a.role === "assistant" && a.content && a.content !== "（无回答）") out.push({ role: "user", content: u.content }, { role: "assistant", content: a.content });
  }
  return out;
};

// ---------------------------------------------------------------- where are we running?
// In claude.ai the page sits in a frame and window.claude appears; anywhere else, free mode or the visitor's key.
const modeP = (async () => {
  if (window.top === window) return "web";
  for (let i = 0; i < 20 && !(window.claude && window.claude.use); i++) await new Promise(r => setTimeout(r, 150));
  if (!(window.claude && window.claude.use)) return "web";
  try { sample = await window.claude.use("sample"); } catch (e) { sample = null; }
  return "claude";
})();
modeP.then(m => {
  mode = m;
  document.body.dataset.mode = m;
  if (m === "claude" && !sample) banner("这个页面在这里无法调用 Claude。右侧的坐标读数和机制卡仍可浏览。");
  if (m === "web") { $("settings").hidden = false; renderHow(); if (free()) loadPuter().catch(() => {}); }
});
function banner(t) { const b = $("banner"); b.textContent = t; b.hidden = !t; }
function renderHow() {
  if (state.prov === "puter") {
    const m = A.PUTER_MODELS.find(x => x.id === state.pmodel);
    const signedIn = window.puter && window.puter.auth && window.puter.auth.isSignedIn();
    $("how").textContent = `免费模式 · ${m.name} · ` + (signedIn ? "已登录 Puter" : "首次提问时登录 Puter（可用临时账号）");
  } else {
    const m = A.MODELS.find(x => x.id === state.model);
    $("how").textContent = apiKey() ? `使用你的 API key · ${m.name}` : "需要你自己的 Anthropic API key：点「设置」。";
  }
}

// Puter.js is loaded only for free mode (preloaded, so that signing in still happens within the visitor's click).
function loadPuter() {
  return puterP || (puterP = new Promise((res, rej) => {
    if (window.puter) return res(window.puter);
    const s = document.createElement("script");
    s.src = PUTER_JS; s.async = true;
    s.onload = () => (window.puter ? res(window.puter) : rej(new Error("Puter.js 载入后不可用")));
    s.onerror = () => { puterP = null; s.remove(); rej(Object.assign(new Error("无法载入 Puter.js（js.puter.com）。请检查网络或广告拦截插件。"), { code: "load_failed" })); };
    document.head.append(s);
  }));
}
// Puter rejects with Error objects, {code, message}, {error: {code, message}} or {error: "code", msg}.
function perr(e) {
  const x = e && typeof e === "object" && e.error && typeof e.error === "object" ? e.error : e;
  const code = x && typeof x === "object" ? String(x.code || (typeof x.error === "string" ? x.error : "") || "") : "";
  const message = x && typeof x === "object" ? String(x.message || x.msg || "") : String(x || "");
  return { code, message, all: `${code} ${message}` };
}
function signInNote(e) {
  const { code, all } = perr(e);
  if (code === "load_failed") return perr(e).message;
  if (/popup_blocked/i.test(all)) return "浏览器拦截了 Puter 的登录窗口。请再按一次「问」，或允许本站弹出窗口。";
  if (/auth_window_closed|auth_canceled|closed|cancel/i.test(all)) return "免费模式需要登录 Puter（会自动创建临时账号）。也可以在「设置」中改用自己的 Anthropic API key。";
  return "无法登录 Puter：" + (perr(e).message || code || "未知错误") + "。也可以在「设置」中改用自己的 API key。";
}

// ---------------------------------------------------------------- settings
function fillModels(prov) {
  const list = prov === "puter" ? A.PUTER_MODELS : A.MODELS;
  $("model").innerHTML = list.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
  $("model").value = prov === "puter" ? state.pmodel : state.model;
  $("keybox").hidden = prov !== "key";
  $("forget").hidden = prov !== "key";
  $("pfine").hidden = prov !== "puter";
}
const chosenProv = () => (document.querySelector('input[name="prov"]:checked') || {}).value || "puter";
function openSettings(q, prov) {
  pending = q || null;
  document.querySelector(`input[name="prov"][value="${prov || state.prov}"]`).checked = true;
  fillModels(chosenProv());
  $("apikey").value = apiKey();
  $("remember").checked = !!store.get(APIKEY);
  $("keyerr").textContent = "";
  $("dlg").showModal();
  (chosenProv() === "key" ? $("apikey") : document.querySelector('input[name="prov"]:checked')).focus();
}
$("keyform").addEventListener("change", e => { if (e.target.name === "prov") fillModels(e.target.value); });
$("keyform").addEventListener("submit", e => {
  e.preventDefault();
  const prov = chosenProv(), k = $("apikey").value.trim();
  if (prov === "key") {
    if (k && !k.startsWith("sk-ant-")) { $("keyerr").textContent = "Anthropic 的 API key 以 sk-ant- 开头。"; return; }
    store.del(APIKEY);
    if (k) store.set(APIKEY, k, $("remember").checked ? localStorage : sessionStorage);
    state.model = $("model").value;
  } else state.pmodel = $("model").value;
  if (prov !== state.prov) { state.prov = prov; state.api = textHistory(); state.papi = textHistory(); }
  save(); $("dlg").close(); renderHow(); banner("");
  if (prov === "puter") loadPuter().catch(() => {});
  if (pending && (prov === "puter" || k)) { const q = pending; pending = null; ask(q); }
});
$("forget").addEventListener("click", () => { store.del(APIKEY); $("apikey").value = ""; renderHow(); });
$("cancel").addEventListener("click", () => { pending = null; $("dlg").close(); });
$("settings").addEventListener("click", () => openSettings());

// ---------------------------------------------------------------- rendering answers
function renderMd(el, text) {
  if (!window.marked || !window.DOMPurify) { el.classList.add("plain"); el.textContent = text; return; }
  el.innerHTML = DOMPurify.sanitize(marked.parse(text, { gfm: true }), { FORBID_TAGS: ["style", "img", "form", "input", "iframe", "svg"], FORBID_ATTR: ["style"] });
  el.querySelectorAll("a").forEach(a => { if (!/^https:\/\//.test(a.getAttribute("href") || "")) a.removeAttribute("href"); else { a.target = "_blank"; a.rel = "noopener noreferrer"; } });
  el.querySelectorAll("table").forEach(t => { const w = document.createElement("div"); w.className = "scroll"; t.replaceWith(w); w.appendChild(t); });
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest("a,code,pre") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walk.nextNode()) if (RE_HAS.test(walk.currentNode.nodeValue)) nodes.push(walk.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment(); let last = 0; const s = n.nodeValue;
    s.replace(RE_ID, (m, _p, at) => {
      frag.append(s.slice(last, at)); last = at + m.length;
      if (H && H.mech[m]) { const b = document.createElement("button"); b.type = "button"; b.className = "mid"; b.textContent = m; b.title = H.mech[m].name; b.dataset.mech = m; frag.append(b); }
      else frag.append(m);
      return m;
    });
    frag.append(s.slice(last)); n.replaceWith(frag);
  }
}

function addMsg(role, text, extra = {}) {
  $("empty").hidden = true;
  const d = document.createElement("div");
  d.className = "msg " + (role === "user" ? "q" : "a");
  d.innerHTML = `<div class="seal" aria-hidden="true">${role === "user" ? "问" : "答"}</div><div><div class="tools"></div><div class="body"></div><div class="foot"></div></div>`;
  const body = d.querySelector(".body"), tl = d.querySelector(".tools");
  if (role === "user") body.textContent = text;
  else { body.classList.add("md"); renderMd(body, text); }
  (extra.tools || []).forEach(t => { const x = document.createElement("div"); x.textContent = "· " + t; tl.append(x); });
  if (role !== "user" && !extra.pending) addFoot(d, text, extra.note, extra.meta);
  $("thread").append(d);
  return d;
}
function addFoot(d, text, note, meta) {
  const foot = d.querySelector(".foot");
  foot.innerHTML = "";
  if (note) { const n = document.createElement("div"); n.className = "note" + (note.err ? " err" : ""); n.textContent = note.text; foot.append(n); }
  if (meta) { const n = document.createElement("div"); n.className = "note"; n.textContent = meta; foot.append(n); }
  if (!text) return;
  const a = document.createElement("div"); a.className = "acts";
  const c = document.createElement("button"); c.type = "button"; c.textContent = "复制";
  c.onclick = () => navigator.clipboard.writeText(text).then(() => { c.textContent = "已复制"; setTimeout(() => c.textContent = "复制", 1500); }, () => { c.textContent = "无法复制"; });
  a.append(c); foot.append(a);
}
const toBottom = () => { const l = $("log"); l.scrollTop = l.scrollHeight; };

function renderThread() {
  [...$("thread").querySelectorAll(".msg")].forEach(n => n.remove());
  $("empty").hidden = state.msgs.length > 0;
  for (const m of state.msgs) addMsg(m.role, m.content, { tools: m.tools, note: m.note, meta: m.meta });
  toBottom();
}

// ---------------------------------------------------------------- ask
function sdk() { return sdkP || (sdkP = import(SDK_URL).then(m => m.default)); }

function puterNote(e) {
  const { code, message, all } = perr(e);
  if (/auth|sign.?in|unauthori[sz]ed|401/i.test(code) || /unauthori[sz]ed/i.test(message)) return { err: true, text: "Puter 登录已失效或被取消。请再问一次以重新登录，或在「设置」中改用自己的 API key。" };
  if (/insufficient|funds|balance|credit|quota|allowance|usage.?limit|limit.?(reached|exceeded)|upgrade|402/i.test(all)) return { err: true, setup: true, text: "你的 Puter 免费额度不够了。可在「设置」中换用 Claude Haiku 5.5（最省），或改用自己的 Anthropic API key。" };
  if (/rate.?limit|429|too many/i.test(all)) return { err: true, text: "模型服务暂时繁忙（限流），请稍后再试。" };
  if (/network|timeout/i.test(code)) return { err: true, text: "无法连接 Puter，请检查网络后重试。" };
  return { err: true, text: "Puter 返回错误：" + (message || code || String(e)) };
}

function errNote(e, Anthropic) {
  if (e && e.name === "AbortError") return { text: "已停止。" };
  if (e && e.puter) return puterNote(e);
  if (Anthropic) {
    if (e instanceof Anthropic.APIUserAbortError) return { text: "已停止。" };
    if (e instanceof Anthropic.AuthenticationError) return { err: true, key: true, text: "API key 无效。请在「设置」中检查。" };
    if (e instanceof Anthropic.PermissionDeniedError) return { err: true, text: "这个 API key 没有权限使用所选模型。可在「设置」中换一个模型。" };
    if (e instanceof Anthropic.RateLimitError) return { err: true, text: "请求太频繁或已达到额度上限，请稍后再试。" };
    if (e instanceof Anthropic.BadRequestError) return { err: true, text: "请求被拒绝：" + (e.message || "") };
    if (e instanceof Anthropic.APIConnectionError) return { err: true, text: "无法连接 api.anthropic.com，请检查网络。" };
    if (e instanceof Anthropic.APIError) return { err: true, text: `Anthropic 服务暂时不可用（${e.status || "?"}），请稍后再试。` };
  }
  if (e && e.code === "rate_limited") return { err: true, text: "请求太频繁，请稍等再问。" };
  if (e && e.code === "not_granted") return { err: true, text: "这个页面没有获准调用 Claude。" };
  return { err: true, text: "出错了：" + ((e && e.message) || e) };
}

async function ask(q) {
  q = q.trim(); if (!q || busy || !H) return;
  if (!mode) await modeP;
  if (mode === "claude" && !sample) { banner("这个页面在这里无法调用 Claude。"); return; }
  if (mode === "web" && state.prov === "key" && !apiKey()) { openSettings(q); return; }
  let puter = null;
  if (free()) {
    // Sign in first, while this click still counts as the visitor's action (browsers block other popups).
    busy = true; setBusy();
    try {
      puter = await loadPuter();
      if (!puter.auth.isSignedIn()) await puter.auth.signIn({ attempt_temp_user_creation: true });
    } catch (e) {
      busy = false; setBusy();
      banner(signInNote(e));
      if (!$("q").value.trim()) { $("q").value = q; grow(); }
      return;
    }
    banner(""); renderHow();
  }
  busy = true; setBusy();
  const user = { role: "user", content: q };
  addMsg("user", q);
  const toolLog = [];
  const el = addMsg("assistant", "", { pending: true });
  const body = el.querySelector(".body"), tl = el.querySelector(".tools");
  body.innerHTML = '<span class="note dots">正在定坐标</span>';
  let text = "", raf = 0, note = null, meta = null, Anthropic = null;
  const onText = t => { text = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderMd(body, text || "…"); toBottom(); }); };
  const hooks = {
    log: t => { toolLog.push(t); const x = document.createElement("div"); x.textContent = "· " + t; tl.append(x); toBottom(); },
    onCase: id => setPick(id),
    onAnalysis: (label, scores) => { state.analysis = { label, scores }; setPick("__analysis"); }
  };
  ctrl = new AbortController();
  try {
    const system = A.preface(H), tools = A.tools(H, hooks);
    if (mode === "claude") {
      const r = await A.runSample({ sample, system, msgs: [...state.msgs, user], tools, tier: state.tier, onText, signal: ctrl.signal });
      text = r.text || text; note = r.note;
    } else if (puter) {
      const m = A.PUTER_MODELS.find(x => x.id === state.pmodel);
      const r = await A.runPuter({ puter, model: m.id, effort: A.EFFORT[state.tier], system, history: [...state.papi, user], tools, onText, signal: ctrl.signal });
      text = r.text || text; note = r.note;
      if (r.messages) state.papi = r.messages;
      const u = r.usage;
      meta = `${m.name} · 免费模式（Puter，计入你的 Puter 额度）` + (u.input || u.output ? ` · 输入 ${kfmt(u.input)} tokens · 输出 ${kfmt(u.output)}` : "");
    } else {
      Anthropic = await sdk();
      const m = A.MODELS.find(x => x.id === state.model);
      const client = new Anthropic({ apiKey: apiKey(), dangerouslyAllowBrowser: true });
      const r = await A.runSDK({ client, APIError: Anthropic.APIError, model: m.id, effort: A.EFFORT[state.tier], fallback: m.fallback,
        system, history: [...state.api, user], tools, onText, signal: ctrl.signal });
      text = r.text || text; note = r.note;
      if (r.messages) state.api = r.messages;
      const served = (A.MODELS.find(x => x.id === r.served) || { name: r.served }).name;
      const u = r.usage;
      meta = `${served}${r.served !== m.id ? "（回退）" : ""} · 输入 ${kfmt(u.input + u.cache_read + u.cache_write)} tokens（缓存读取 ${kfmt(u.cache_read)}）· 输出 ${kfmt(u.output)}`;
    }
  } catch (e) {
    text = (e && e.text) || text;
    note = ctrl.signal.aborted ? { text: "已停止。" } : errNote(e, Anthropic);
  }
  cancelAnimationFrame(raf);
  if (text) renderMd(body, text); else body.innerHTML = "";
  addFoot(el, text, note, meta);
  state.msgs.push(user, { role: "assistant", content: text || "（无回答）", tools: toolLog, note, meta });
  save(); busy = false; ctrl = null; setBusy(); toBottom();
  if (note && note.key) openSettings(null, "key");
  if (note && note.setup) openSettings();
}
function setBusy() {
  const b = $("send");
  b.textContent = busy ? "停" : "问";
  b.setAttribute("aria-label", busy ? "停止" : "发送");
  $("reset").disabled = busy;
}

// ---------------------------------------------------------------- panel: readings
function setPick(id) { state.pick = id; save(); renderPick(); renderReading(); }
function renderPick() {
  const opts = [];
  if (state.analysis) opts.push(`<option value="__analysis">本次分析：${esc(state.analysis.label)}</option>`);
  for (const c of H.data.cases) opts.push(`<option value="${esc(c.id)}">${esc(c.name)}</option>`);
  $("pick").innerHTML = opts.join("");
  if (!state.pick || (state.pick === "__analysis" && !state.analysis) || (state.pick !== "__analysis" && !H.caseById[state.pick])) state.pick = state.analysis ? "__analysis" : H.data.cases[0].id;
  $("pick").value = state.pick;
}
function renderReading() {
  const isA = state.pick === "__analysis";
  const c = isA ? null : H.caseById[state.pick];
  const scores = isA ? state.analysis.scores : c.scores;
  const r = H.compare(isA ? "__analysis" : c.id, scores);
  const p = r.profile, trig = H.triggered(scores);
  const bars = H.dims.map(d => {
    const x = p[d], nm = H.data.dimensions[d].name;
    return x ? `<div class="bar"><span>${d} ${esc(nm)}</span><span class="v">${f2(x.score)} · ${x.n}/${x.n_total}</span><div class="tr"><div class="fl" style="width:${(x.score / 3 * 100).toFixed(1)}%"></div></div></div>`
             : `<div class="bar none"><span>${d} ${esc(nm)}</span><span class="v">无评分</span><div class="tr"></div></div>`;
  }).join("");
  const yrs = c ? H.yearsToOutcome(c) : null;
  const outc = c && c.outcome && c.outcome.type ? `已知结局：${OUT[c.outcome.type] || esc(c.outcome.type)}（${esc(c.outcome.year ?? "—")}${yrs != null ? `，快照后 ${yrs} 年` : ""}）` : "结局未知：这是对一个新情境的分析。";
  const an = r.matches.map(m => `<div class="an"><span>${esc(m.name.split("——")[0])}</span><span class="v">${f2(m.sim)}</span><span>${OUT[(m.outcome || {}).type] || "—"}${m.years_to_outcome != null ? " · " + m.years_to_outcome + "年" : ""}</span><div class="tr"><div class="fl" style="width:${(m.sim * 100).toFixed(1)}%"></div></div></div>`).join("") || '<p class="small">共享维度不足 3 个，无法类比。</p>';
  const chips = trig.slice(0, 10).map(t => `<button type="button" class="chip" data-mech="${esc(t.id)}"><b>${esc(t.id)}</b>${esc(t.name)}</button>`).join("") || '<p class="small">没有指标达到 2 分。</p>';
  $("reading").innerHTML = `
    <div class="big"><b>${f2(p._overall)}</b><span>/ 3 加权总压力</span></div>
    <div class="phase">${esc(H.phaseHint(p))}</div>
    <p class="small">${outc}${c ? ` 快照 ${esc(c.snapshot_year)}，${c.status === "verified" ? "已核实" : "未核实（provisional）"}。` : ""}</p>
    <div class="lbl">七个维度的压力（0–3 · 覆盖指标数）</div><div class="bars">${bars}</div>
    <div class="lbl">最相似的历史案例（案例库 n=${r.library_n}）</div>${an}
    <p class="small gap">样本很小：只是启发，不是基准率。请看反例的机制差异。</p>
    <div class="lbl">被触发的机制卡（相关指标 ≥ 2）${trig.length > 10 ? `：前 10 / ${trig.length}` : ""}</div><div class="chips">${chips}</div>`;
}

// ---------------------------------------------------------------- panel: mechanism cards
let srcFilter = "", openId = null;
function renderCards() {
  const q = $("mq").value.trim();
  const list = H.findMechanisms({ source: srcFilter || undefined, query: q || undefined });
  $("cards").innerHTML = list.map(m => `<details class="card" data-id="${esc(m.id)}"${m.id === openId ? " open" : ""}><summary><b>${esc(m.id)}</b>${esc(m.name)}</summary><div class="cb">
    ${m.quote ? `<q>${esc(m.quote)}</q>` : ""}
    <p>${esc(m.statement)}</p>
    ${m.signals.length ? `<p><span class="k">可观测信号</span><br>${m.signals.map(esc).join("；")}</p>` : ""}
    ${m.indicators.length ? `<p><span class="k">对应指标</span><br>${m.indicators.map(i => esc(i + " " + (H.ind[i] ? H.ind[i].name : ""))).join("<br>")}</p>` : ""}
    ${m.cases.length ? `<span class="k">案例</span><ul>${m.cases.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${m.counter ? `<p><span class="k">边界 / 反例</span><br>${esc(m.counter)}</p>` : ""}
    <p class="k">${esc(H.data.sources[m.source].title)} · ${esc(m.locus)} · 置信度 ${esc(m.confidence)}</p></div></details>`).join("") || '<p class="small">没有匹配的机制卡。</p>';
}
function showMech(id) {
  openId = id; srcFilter = ""; $("mq").value = "";
  renderSrc(); renderCards(); tab("mech"); openPanel(true);
  const el = $("cards").querySelector(`[data-id="${CSS.escape(id)}"]`);
  const pane = $("p-mech");  // scroll the panel only: scrollIntoView would also move the page
  if (el) pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
}
function renderSrc() {
  const items = [["", "全部"], ...Object.entries(H.data.sources).map(([k, v]) => [k, v.title])];
  $("srcf").innerHTML = items.map(([k, t]) => `<button type="button" class="chip" data-src="${esc(k)}" aria-pressed="${k === srcFilter}">${esc(t)}</button>`).join("");
}
function tab(which) {
  for (const [t, p] of [["read", "p-read"], ["mech", "p-mech"]]) { $("t-" + t).setAttribute("aria-selected", t === which); $(p).hidden = t !== which; }
}
function openPanel(on) { $("panel").classList.toggle("open", on); }

// ---------------------------------------------------------------- events
const grow = () => { const t = $("q"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 200) + "px"; };
const syncDepth = () => $("depth").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.tier === state.tier));
$("form").addEventListener("submit", e => { e.preventDefault(); if (busy) { if (ctrl) ctrl.abort(); return; } const v = $("q").value; $("q").value = ""; grow(); ask(v); });
$("q").addEventListener("input", grow);
$("q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) $("form").requestSubmit(); } });
$("depth").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; state.tier = b.dataset.tier; save(); syncDepth(); });
$("reset").addEventListener("click", () => { state.msgs = []; state.api = []; state.papi = []; save(); renderThread(); $("q").focus(); });
$("sugg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) ask(b.textContent); });
document.addEventListener("click", e => { const b = e.target.closest("[data-mech]"); if (b && H) showMech(b.dataset.mech); });
$("t-read").addEventListener("click", () => tab("read"));
$("t-mech").addEventListener("click", () => tab("mech"));
$("openPanel").addEventListener("click", () => openPanel(true));
$("closePanel").addEventListener("click", () => openPanel(false));
$("pick").addEventListener("change", e => setPick(e.target.value));
$("mq").addEventListener("input", () => { openId = null; renderCards(); });
$("srcf").addEventListener("click", e => { const b = e.target.closest("[data-src]"); if (!b) return; srcFilter = b.dataset.src; renderSrc(); renderCards(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("dlg").open) openPanel(false); });

// ---------------------------------------------------------------- boot
$("sugg").innerHTML = SUGG.map(s => `<button type="button">${esc(s)}</button>`).join("");
syncDepth();
fetch("data.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(data => {
  H = HCSLib.make(data);
  const prov = data.cases.filter(c => c.status !== "verified").length;
  $("libmeta").textContent = `机制卡 ${data.mechanisms.length} 张 · 指标 ${data.indicators.length} 项 · 案例库 ${data.cases.length} 个（${prov} 个未核实）。右侧可直接浏览。`;
  renderPick(); renderReading(); renderSrc(); renderCards(); renderThread();
}).catch(err => {
  $("libmeta").textContent = "数据载入失败（" + err.message + "）。";
  $("reading").innerHTML = '<p class="small">数据载入失败。</p>';
});
}
