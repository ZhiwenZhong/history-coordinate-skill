// Relay for the web UI's free mode (a Cloudflare Worker).
// It keeps API keys out of the page: the site POSTs OpenAI-style chat requests to /chat, and the relay forwards
// them to the chosen model's OpenAI-compatible endpoint with that provider's key (a Worker secret), streaming the
// answer back. A model is offered only when its key secret is set; GET /models lists those.
// Use free-tier keys with billing OFF, so the relay can never cost anything and abuse can at worst use up the
// day's free quota. Only the site's own origins (ALLOWED_ORIGINS) are let through.
// To offer another model, add an entry: its OpenAI-compatible chat completions URL, the secret holding its key,
// and the reasoning_effort values it accepts (a higher one is lowered to the highest it accepts; unknown ones are
// dropped). The first entry is the default; the page switches to the next when one is busy or out of free quota
// (each model has its own free quota). Check that the provider's free terms allow a
// public site: NVIDIA's free API access, for one, is for prototyping only.
//
// POST /search {query} is the model's web search in free mode (Google's own search grounding is not on the free
// tier). It searches the web with Tavily when the TAVILY_API_KEY secret is set (free plan: 1,000 searches a month,
// no card), and Wikipedia otherwise, or when Tavily fails or its month is used up. Wikipedia asks for a contact in
// the User-Agent: the CONTACT var, else the first https origin in ALLOWED_ORIGINS (the site).
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
export const MODELS = {
  "gemini-4-hydrogen": { name: "Gemini 4 Hydrogen", secret: "GEMINI_API_KEY", efforts: ["low", "medium", "high", "xhigh"], url: GEMINI },
  "gemini-3.8-flash": { name: "Gemini 3.8 Flash", secret: "GEMINI_API_KEY", efforts: ["low", "medium", "high"], url: GEMINI }
};
const EFFORTS = ["minimal", "low", "medium", "high", "xhigh"];
// The requested effort, or the highest the model accepts below it; undefined for an unknown value.
function effortFor(m, want) {
  const i = EFFORTS.indexOf(want);
  if (i < 0) return undefined;
  for (let j = i; j >= 0; j--) if (m.efforts.includes(EFFORTS[j])) return EFFORTS[j];
  return undefined;
}
const MAX_BODY = 1024 * 1024; // characters of request JSON
const MAX_TOKENS = 32000;
const MAX_TOOLS = 32;
const MAX_QUERY = 300;
const RESULTS = 5;

function reply(status, obj, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
const fail = (status, message, headers) => reply(status, { error: { code: status, message } }, headers);
const enabled = env => Object.entries(MODELS).filter(([, m]) => env[m.secret]).map(([id, m]) => ({ id, name: m.name }));
const searcher = env => (env.TAVILY_API_KEY ? "tavily" : "wikipedia");
const clip = (s, n = 900) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };

async function tavily(query, key) {
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, search_depth: "basic", max_results: RESULTS, include_answer: false })
  });
  if (!r.ok) throw new Error(`Tavily ${r.status}`); // 432: the month's free searches are used up
  const j = await r.json();
  return (j.results || []).filter(x => x && /^https?:\/\//.test(x.url || ""))
    .map(x => ({ title: clip(x.title, 200), url: x.url, ...(x.published_date ? { date: x.published_date } : {}), text: clip(x.content) }));
}

// Chinese queries go to the Chinese Wikipedia (in simplified characters), others to the English one.
async function wikipedia(query, contact) {
  const zh = /[㐀-鿿]/.test(query);
  const u = new URL(`https://${zh ? "zh" : "en"}.wikipedia.org/w/api.php`);
  const p = { action: "query", generator: "search", gsrsearch: query, gsrlimit: RESULTS, prop: "extracts|info", exintro: 1, explaintext: 1,
              exlimit: RESULTS, inprop: "url", format: "json", formatversion: 2, ...(zh ? { variant: "zh-cn" } : {}) };
  for (const [k, v] of Object.entries(p)) u.searchParams.set(k, String(v));
  const ua = `history-coordinate-relay/1.0${contact ? ` (${contact})` : ""}`;
  const r = await fetch(u, { headers: { "User-Agent": ua, Accept: "application/json" }, cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) throw new Error(`Wikipedia ${r.status}`);
  const j = await r.json();
  return ((j.query && j.query.pages) || []).slice().sort((a, b) => a.index - b.index)
    .map(x => ({ title: x.title, url: x.fullurl || x.canonicalurl, text: clip(x.extract) }));
}

async function search(req, env, allowed, h) {
  const raw = await req.text();
  if (raw.length > 8 * MAX_QUERY) return fail(413, "request too large", h);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return fail(400, "request is not JSON", h); }
  const query = body && typeof body.query === "string" ? body.query.trim() : "";
  if (!query) return fail(400, "query must be a non-empty string", h);
  if (query.length > MAX_QUERY) return fail(400, `query longer than ${MAX_QUERY} characters`, h);
  if (env.TAVILY_API_KEY) {
    try { return reply(200, { provider: "tavily", results: await tavily(query, env.TAVILY_API_KEY) }, h); } catch (e) { /* fall back to Wikipedia */ }
  }
  const contact = env.CONTACT || allowed.find(o => o.startsWith("https://")) || "";
  try { return reply(200, { provider: "wikipedia", results: await wikipedia(query, contact) }, h); }
  catch (e) { return fail(502, `search failed: ${e.message}`, h); }
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const h = ok ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
    const path = new URL(req.url).pathname;

    if (req.method === "OPTIONS") {
      if (!ok || !["/chat", "/models", "/search"].includes(path)) return new Response(null, { status: 403, headers: h });
      return new Response(null, { status: 204, headers: { ...h, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
    }
    if (req.method === "GET" && path === "/") return new Response("history-coordinate relay: GET /models, POST /chat, POST /search\n", { headers: { "Content-Type": "text/plain" } });
    if (req.method === "GET" && path === "/models") return reply(200, { models: enabled(env), search: searcher(env) }, h);
    if (path !== "/chat" && path !== "/search") return fail(404, "not found", h);
    if (req.method !== "POST") return fail(405, "use POST", h);
    if (!ok) return fail(403, `origin not allowed: ${origin || "(none)"}`, h);
    if (path === "/search") return search(req, env, allowed, h);

    const raw = await req.text();
    if (raw.length > MAX_BODY) return fail(413, "request too large", h);
    let body;
    try { body = JSON.parse(raw); } catch (e) { return fail(400, "request is not JSON", h); }
    if (!body || !Array.isArray(body.messages) || !body.messages.length) return fail(400, "messages must be a non-empty array", h);
    const id = body.model || "gemini-4-hydrogen", m = MODELS[id];
    if (!m) return fail(400, `unknown model: ${id}`, h);
    const key = env[m.secret];
    if (!key) return fail(503, `${m.name} is not set up on this relay`, h);

    // The model, streaming and the output cap are fixed here, whatever the page sends.
    const out = { model: id, messages: body.messages, stream: true, stream_options: { include_usage: true },
                  max_tokens: Math.min(Math.max(Number(body.max_tokens) || MAX_TOKENS, 1), MAX_TOKENS) };
    if (Array.isArray(body.tools) && body.tools.length) {
      if (body.tools.length > MAX_TOOLS) return fail(400, "too many tools", h);
      out.tools = body.tools;
    }
    const effort = effortFor(m, body.reasoning_effort);
    if (effort) out.reasoning_effort = effort;

    let up;
    try {
      up = await fetch(m.url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${key}` }, body: JSON.stringify(out) });
    } catch (e) {
      return fail(502, `could not reach ${m.name}`, h);
    }
    return new Response(up.body, { status: up.status, headers: { ...h, "Content-Type": up.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" } });
  }
};
