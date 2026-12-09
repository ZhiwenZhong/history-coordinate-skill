/* app.js — the web UI. Runs in two places:
   - inside claude.ai (an artifact): Claude answers through the page's `sample` capability;
   - anywhere else (GitHub Pages), the visitor picks one of:
     · free (default, when config.json names a relay): Gemini 4 Hydrogen through the site's relay
       (relay/worker.js), which holds a free-tier key; the visitor needs no key and no sign-in;
     · their own Anthropic API key, kept in their browser and sent only to api.anthropic.com
       by the official SDK (ui/vendor/).
   Web search is on by default outside claude.ai: in free mode the relay searches (POST /search), with a key
   Claude's own web search is used. */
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
const RE_ID = /\b(SJ|ZT|WW|RL|TC)-\d{2}\b/g, RE_HAS = /\b(SJ|ZT|WW|RL|TC)-\d{2}\b/;
const A = window.HCSAgent;

let H = null, mode = null, sample = null, busy = false, ctrl = null, pending = null, sdkP = null;
let relay = "", freeModels = null; // the relay's base URL (config.json) and the models it offers (GET /models)
let freeSearch = ""; // what the relay's POST /search uses: "tavily" | "wikipedia"; "" for a relay without search
// api: Anthropic-format history (own key); fapi: OpenAI-format history (free mode). prov: "free" | "key".
// web: search the web (on by default; the switch under the question box).
let state = { msgs: [], api: [], fapi: [], prov: "free", tier: "complex", web: true, model: A.MODELS[0].id, fmodel: A.FREE_MODEL, analysis: null, pick: null };
const store = { get(k, s) { try { return (s || localStorage).getItem(k); } catch (e) { return null; } },
                set(k, v, s) { try { (s || localStorage).setItem(k, v); } catch (e) {} },
                del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} } };
try { Object.assign(state, JSON.parse(store.get(KEY) || "{}")); } catch (e) {}
if (!Array.isArray(state.fapi)) state.fapi = [];
if (typeof state.fapiModel !== "string") state.fapiModel = state.fmodel; // the model whose turns fapi holds
if (!state.spent || typeof state.spent !== "object") state.spent = {};  // free model id → when its daily quota resets
if (!A.MODELS.some(m => m.id === state.model)) state.model = A.MODELS[0].id;
const save = () => store.set(KEY, JSON.stringify(state));
const apiKey = () => store.get(APIKEY, sessionStorage) || store.get(APIKEY) || "";
if (state.prov !== "key" && state.prov !== "free") state.prov = apiKey() ? "key" : "free"; // returning key users stay on their key
const freeOk = () => !!(freeModels && freeModels.length);
const prov = () => (state.prov === "free" && freeOk() ? "free" : "key"); // free mode needs a working relay
const free = () => mode === "web" && prov() === "free";
// Free models in the order to try: the chosen one, then the others (each has its own free quota). A model whose
// daily quota ran out is skipped until Google resets it (midnight Pacific time), unless every one has run out.
const freeOrder = () => {
  const list = freeModels || [], now = Date.now();
  const first = list.find(x => x.id === state.fmodel) || list[0];
  const all = first ? [first, ...list.filter(x => x !== first)] : [];
  const fresh = all.filter(x => !(state.spent[x.id] > now));
  return fresh.length ? fresh : all;
};
function nextPacificMidnight(now = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(now));
    const v = t => +((parts.find(p => p.type === t) || {}).value || 0);
    return now - ((v("hour") % 24) * 3600 + v("minute") * 60 + v("second")) * 1000 + 86400000;
  } catch (e) { return now + 6 * 3600000; }
}
// Web search: free mode needs a relay with POST /search; with a key, Claude's own web search. Not inside claude.ai.
const webAvail = () => mode === "web" && (free() ? !!freeSearch : true);
const webOn = () => state.web !== false && webAvail();
const SEARCH_NAME = { tavily: "网页", wikipedia: "维基百科" };
// The conversation so far as plain text turns, for a provider or model that has not seen it (after switching).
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
// Free mode: config.json names the relay; the relay says which models it can serve.
const freeP = modeP.then(async m => {
  if (m !== "web") return [];
  try {
    const c = await (await fetch("config.json")).json();
    relay = typeof c.relay === "string" ? c.relay.trim().replace(/\/+$/, "") : "";
    if (!relay) return [];
    const r = await fetch(relay + "/models");
    if (!r.ok) return [];
    const j = await r.json();
    freeSearch = SEARCH_NAME[j.search] ? j.search : "";
    return (j.models || []).filter(x => x && x.id && x.name);
  } catch (e) { return []; }
}).then(ms => {
  freeModels = ms;
  if (ms.length && !ms.some(x => x.id === state.fmodel)) state.fmodel = ms[0].id;
  return ms;
});
modeP.then(m => {
  mode = m;
  document.body.dataset.mode = m;
  if (m === "claude" && !sample) banner("这个页面在这里无法调用 Claude。右侧的坐标读数和机制卡仍可浏览。");
  if (m === "web") { $("settings").hidden = false; freeP.then(renderHow); }
});
function banner(t) { const b = $("banner"); b.textContent = t; b.hidden = !t; }
function renderHow() {
  if (prov() === "free") {
    const [m] = freeOrder(), chosen = freeModels.find(x => x.id === state.fmodel) || m;
    $("how").textContent = `免费模式 · ${m.name}${m !== chosen ? `（${chosen.name} 今天的额度已用完）` : ""} · Google 免费层：问题可能被用于改进其产品`;
  } else {
    const m = A.MODELS.find(x => x.id === state.model);
    $("how").textContent = apiKey() ? `使用你的 API key · ${m.name}`
      : state.prov === "free" ? "免费模式暂不可用。可以在「设置」中填入自己的 Anthropic API key。" : "需要你自己的 Anthropic API key：点「设置」。";
  }
  const w = $("web");
  w.hidden = !webAvail();
  w.setAttribute("aria-pressed", String(webOn()));
  w.title = free() ? `由本站的中继搜索${SEARCH_NAME[freeSearch] || ""}` : "Claude 的网页搜索：每次约 $0.01，计入你的 API 账户";
  $("hint").textContent = webOn() ? "Enter 发送，Shift+Enter 换行。" : "Enter 发送，Shift+Enter 换行。不联网：当下数据会标注「未核实」。";
}

// ---------------------------------------------------------------- settings
function fillModels(p) {
  const list = p === "free" ? freeModels || [] : A.MODELS;
  $("model").innerHTML = list.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
  $("model").value = p === "free" ? state.fmodel : state.model;
  $("keybox").hidden = p !== "key";
  $("forget").hidden = p !== "key";
}
const chosenProv = () => (document.querySelector('input[name="prov"]:checked') || {}).value || "key";
function openSettings(q, p) {
  pending = q || null;
  const fr = document.querySelector('input[name="prov"][value="free"]');
  fr.disabled = !freeOk();
  $("freeoff").hidden = freeOk();
  document.querySelector(`input[name="prov"][value="${p || prov()}"]`).checked = true;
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
  const p = chosenProv(), k = $("apikey").value.trim(), was = prov() + ":" + state.fmodel;
  if (p === "key") {
    if (k && !k.startsWith("sk-ant-")) { $("keyerr").textContent = "Anthropic 的 API key 以 sk-ant- 开头。"; return; }
    store.del(APIKEY);
    if (k) store.set(APIKEY, k, $("remember").checked ? localStorage : sessionStorage);
    state.model = $("model").value;
  } else state.fmodel = $("model").value;
  state.prov = p;
  if (prov() + ":" + state.fmodel !== was) { state.api = textHistory(); state.fapi = textHistory(); state.fapiModel = state.fmodel; }
  save(); $("dlg").close(); renderHow(); banner("");
  if (pending && (p === "free" || k)) { const q = pending; pending = null; ask(q); }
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
  if (role !== "user" && !extra.pending) addFoot(d, text, extra.note, extra.meta, extra.sources);
  $("thread").append(d);
  return d;
}
// sources: the pages Claude's web search answer cites ([{url, title}], https only), shown under the answer.
function addFoot(d, text, note, meta, sources) {
  const foot = d.querySelector(".foot");
  foot.innerHTML = "";
  const src = (sources || []).filter(s => /^https:\/\//.test(s.url || ""));
  if (src.length) {
    const n = document.createElement("div"); n.className = "src"; n.append("来源：");
    src.forEach((s, i) => {
      if (i) n.append(" · ");
      const a = document.createElement("a"); a.href = s.url; a.target = "_blank"; a.rel = "noopener noreferrer";
      let host = s.url; try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) {}
      a.textContent = s.title || host; a.title = host; n.append(a);
    });
    foot.append(n);
  }
  if (note) { const n = document.createElement("div"); n.className = "note" + (note.err ? " err" : ""); n.textContent = note.text; foot.append(n); }
  if (meta) { const n = document.createElement("div"); n.className = "note"; n.textContent = meta; foot.append(n); }
  if (!text) return;
  const a = document.createElement("div"); a.className = "acts";
  const c = document.createElement("button"); c.type = "button"; c.textContent = "复制";
  c.onclick = () => navigator.clipboard.writeText(text).then(() => { c.textContent = "已复制"; setTimeout(() => c.textContent = "复制", 1500); }, () => { c.textContent = "无法复制"; });
  a.append(c); foot.append(a);
}
// The log follows new text only while the reader is at the bottom. Any move upwards (wheel or trackpad, however
// small; touch; keys; the scrollbar) stops it at once; scrolling back to the very end, or the button, resumes it.
// Sending a question always goes to the bottom.
let stick = true, lastTop = 0, touchY = null;
const logEl = $("log");
const gap = () => logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight;
const follow = on => { stick = on; $("jump").hidden = on; };
const toBottom = force => {
  if (force) stick = true;
  if (stick) logEl.scrollTop = logEl.scrollHeight;
  lastTop = logEl.scrollTop;
  $("jump").hidden = stick;
};
logEl.addEventListener("wheel", e => { if (e.deltaY < 0) follow(false); }, { passive: true });
logEl.addEventListener("touchstart", e => { touchY = e.touches[0].clientY; }, { passive: true });
logEl.addEventListener("touchmove", e => { if (touchY != null && e.touches[0].clientY > touchY + 2) follow(false); }, { passive: true });
document.addEventListener("keydown", e => { if (["PageUp", "ArrowUp", "Home"].includes(e.key) && !e.target.closest("textarea,input,select")) follow(false); });
logEl.addEventListener("scroll", () => {
  const t = logEl.scrollTop;
  if (t < lastTop - 1 && gap() > 2) follow(false);   // moved up (not just held at the end while the text re-renders)
  else if (t > lastTop && gap() <= 4) follow(true); // back down at the very end
  lastTop = t;
}, { passive: true });
$("jump").addEventListener("click", () => toBottom(true));

function renderThread() {
  [...$("thread").querySelectorAll(".msg")].forEach(n => n.remove());
  $("empty").hidden = state.msgs.length > 0;
  for (const m of state.msgs) addMsg(m.role, m.content, { tools: m.tools, note: m.note, meta: m.meta, sources: m.sources });
  toBottom(true);
}

// ---------------------------------------------------------------- ask
function sdk() { return sdkP || (sdkP = import(SDK_URL).then(m => m.default)); }
const today = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// Free mode's web search: the relay searches (Tavily or Wikipedia) and returns titles, links and extracts.
async function relaySearch(query, signal) {
  const r = await fetch(relay + "/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }), signal });
  let j = null;
  try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j) throw new Error("搜索失败：" + ((j && j.error && j.error.message) || `HTTP ${r.status}`));
  return j;
}

// Free mode: what an error from the relay or the model behind it (e.status: the HTTP status) means. "daily": the
// model's free quota for today is used up; "quota": a per-minute limit; "busy": overloaded or unavailable; null:
// anything else (another model would not help).
function quotaKind(e) {
  if (!e || !e.relay) return null;
  const all = `${e.code || ""} ${e.message || ""}`;
  if (e.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(all)) return /per.?day|daily|PerDay|requests per day/i.test(all) ? "daily" : "quota";
  if (e.status === 503 && /not set up/i.test(e.message || "")) return null;
  if (e.status >= 500 || /UNAVAILABLE|overloaded|high demand/i.test(all)) return "busy";
  return null;
}
function relayNote(e) {
  const k = quotaKind(e);
  if (k === "daily") return { err: true, setup: "key", text: "今天的免费额度已经用完（所有访问者共享）。明天再来，或在「设置」中填入自己的 Anthropic API key。" };
  if (k === "quota") return { err: true, text: "免费额度暂时用完了（所有访问者共享，按分钟和按天计算）。请稍后再试，或在「设置」中填入自己的 Anthropic API key。" };
  if (e.status === 403) return { err: true, text: "免费服务不接受来自这个网址的请求（中继的 ALLOWED_ORIGINS 里没有本站）。" };
  if (e.status === 503 && /not set up/i.test(e.message || "")) return { err: true, text: "免费模型暂未配置：" + e.message };
  if (k === "busy") return { err: true, text: "Google 的免费模型现在太忙（访问高峰，通常很快恢复）。请过一两分钟再问，或在「设置」中改用自己的 API key。" };
  return { err: true, text: "免费模式出错：" + (e.message || e.status) };
}

function errNote(e, Anthropic, isFree) {
  if (e && e.name === "AbortError") return { text: "已停止。" };
  if (e && e.relay) return relayNote(e);
  if (isFree && e instanceof TypeError) return { err: true, text: "无法连接免费服务，请检查网络后重试，或在「设置」中改用自己的 API key。" };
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
  if (mode === "web") await freeP;
  const isFree = free();
  if (mode === "web" && !isFree && !apiKey()) { openSettings(q, "key"); return; }
  busy = true; setBusy();
  const user = { role: "user", content: q };
  addMsg("user", q);
  const toolLog = [];
  const el = addMsg("assistant", "", { pending: true });
  toBottom(true);
  const body = el.querySelector(".body"), tl = el.querySelector(".tools");
  body.innerHTML = '<span class="note dots">正在定坐标</span>';
  let text = "", raf = 0, note = null, meta = null, sources = null, Anthropic = null;
  const onText = t => { text = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderMd(body, text || "…"); toBottom(); }); };
  const hooks = {
    log: t => { toolLog.push(t); const x = document.createElement("div"); x.textContent = "· " + t; tl.append(x); toBottom(); },
    onCase: id => { setPick(id); showReading(); },
    onAnalysis: (label, scores) => { state.analysis = { label, scores }; setPick("__analysis"); showReading(); }
  };
  ctrl = new AbortController();
  const web = webOn(), signal = ctrl.signal;
  try {
    const system = A.preface(H, { web, today: web ? today() : "" });
    const tools = A.tools(H, hooks, web && isFree ? { search: q => relaySearch(q, signal), source: SEARCH_NAME[freeSearch] } : {});
    if (mode === "claude") {
      const r = await A.runSample({ sample, system, msgs: [...state.msgs, user], tools, tier: state.tier, onText, signal: ctrl.signal });
      text = r.text || text; note = r.note;
    } else if (isFree) {
      // Out of free quota, or still busy after the usual retries: ask the next free model from the start (the
      // backup is much slower on the free tier, so the first choice gets its retries). A model sees its own earlier
      // tool turns; another model gets the conversation as plain text.
      const order = freeOrder();
      let r = null, m = null, why = "";
      for (let i = 0; !r; i++) {
        m = order[i];
        const next = order[i + 1];
        const history = [...(state.fapiModel === m.id ? state.fapi : textHistory()), user];
        try {
          r = await A.runRelay({ url: relay + "/chat", model: m.id, effort: A.FREE_EFFORT[state.tier], system, history, tools, onText, signal,
            onRetry: n => hooks.log(`${m.name} 繁忙，稍等后第 ${n} 次重试…`) });
        } catch (e) {
          const k = quotaKind(e);
          if (k === "daily") { state.spent[m.id] = nextPacificMidnight(); save(); }
          if (!next || !k || signal.aborted) throw e;
          why = k === "busy" ? "太忙" : k === "daily" ? "今天的免费额度用完了" : "额度暂时用完了";
          hooks.log(`${m.name} ${why}，改用备用模型 ${next.name}，回答可能要慢一些`);
          onText("");
        }
      }
      text = r.text || text; note = r.note;
      if (r.messages) { state.fapi = r.messages; state.fapiModel = m.id; }
      const u = r.usage;
      meta = `${m.name}${why ? "（自动切换）" : ""} · 免费模式` + (u.input || u.output ? ` · 输入 ${kfmt(u.input)} tokens · 输出 ${kfmt(u.output)}` : "");
    } else {
      Anthropic = await sdk();
      const m = A.MODELS.find(x => x.id === state.model);
      const client = new Anthropic({ apiKey: apiKey(), dangerouslyAllowBrowser: true });
      const r = await A.runSDK({ client, APIError: Anthropic.APIError, model: m.id, effort: A.EFFORT[state.tier], fallback: m.fallback,
        system, history: [...state.api, user], tools, onText, signal, web, onSearch: q => hooks.log(`联网搜索「${q}」`) });
      text = r.text || text; note = r.note || (r.webOff ? { text: "你的 Anthropic 组织关闭了网页搜索，这次没有联网。" } : null);
      sources = r.sources;
      if (r.messages) state.api = r.messages;
      const served = (A.MODELS.find(x => x.id === r.served) || { name: r.served }).name;
      const u = r.usage;
      meta = `${served}${r.served !== m.id ? "（回退）" : ""} · 输入 ${kfmt(u.input + u.cache_read + u.cache_write)} tokens（缓存读取 ${kfmt(u.cache_read)}）· 输出 ${kfmt(u.output)}` +
        (r.searches ? ` · 搜索 ${r.searches} 次` : "");
    }
  } catch (e) {
    text = (e && e.text) || text;
    note = ctrl.signal.aborted ? { text: "已停止。" } : errNote(e, Anthropic, isFree);
  }
  cancelAnimationFrame(raf);
  if (text) renderMd(body, text); else body.innerHTML = "";
  addFoot(el, text, note, meta, sources);
  state.msgs.push(user, { role: "assistant", content: text || "（无回答）", tools: toolLog, note, meta, ...(sources && sources.length ? { sources } : {}) });
  save(); busy = false; ctrl = null; setBusy(); toBottom();
  if (mode === "web") renderHow();
  if (note && (note.key || note.setup === "key")) openSettings(null, "key");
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
    <div class="lbl">被触发的机制卡（相关指标 ≥ 2）${trig.length > 10 ? `：前 10 / ${trig.length}` : ""}</div><div class="chips">${chips}</div>
    <p class="gap"><button type="button" class="lnk" data-guide="g-read">这些数字怎么读？</button></p>`;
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
  for (const t of ["guide", "read", "mech"]) { $("t-" + t).setAttribute("aria-selected", t === which); $("p-" + t).hidden = t !== which; }
}
// When an answer scores something, show the readings (unless the reader is browsing the cards).
const showReading = () => { if (!$("p-guide").hidden) tab("read"); };
// The guide, scrolled to a section (an element id) or to the top.
function showGuide(at) {
  tab("guide"); openPanel(true);
  const pane = $("p-guide"), el = at && $(at);
  pane.scrollTop = el ? pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8 : 0;
}
function openPanel(on) { $("panel").classList.toggle("open", on); }

// ---------------------------------------------------------------- events
const grow = () => { const t = $("q"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 200) + "px"; };
const syncDepth = () => $("depth").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.tier === state.tier));
$("form").addEventListener("submit", e => { e.preventDefault(); if (busy) { if (ctrl) ctrl.abort(); return; } const v = $("q").value; $("q").value = ""; grow(); ask(v); });
$("q").addEventListener("input", grow);
$("q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) $("form").requestSubmit(); } });
$("depth").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; state.tier = b.dataset.tier; save(); syncDepth(); });
$("web").addEventListener("click", () => { state.web = state.web === false; save(); renderHow(); });
$("reset").addEventListener("click", () => { state.msgs = []; state.api = []; state.fapi = []; save(); renderThread(); $("q").focus(); });
$("sugg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) ask(b.textContent); });
document.addEventListener("click", e => { const b = e.target.closest("[data-mech]"); if (b && H) showMech(b.dataset.mech); });
document.addEventListener("click", e => {
  const g = e.target.closest("[data-guide]");
  if (g) showGuide(g.dataset.guide);
  const p = e.target.closest("[data-pick]");
  if (p && H && H.caseById[p.dataset.pick]) { setPick(p.dataset.pick); tab("read"); $("p-read").scrollTop = 0; }
});
$("t-guide").addEventListener("click", () => tab("guide"));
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
tab(state.msgs.length ? "read" : "guide"); // first visit: the guide; returning: the readings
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
