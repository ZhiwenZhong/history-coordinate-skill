// Relay for the web UI's free mode (a Cloudflare Worker).
// It keeps API keys out of the page: the site POSTs OpenAI-style chat requests to /chat, and the relay forwards
// them to the chosen model's OpenAI-compatible endpoint with that provider's key (a Worker secret), streaming the
// answer back. A model is offered only when its key secret is set; GET /models lists those.
// Use free-tier keys with billing OFF, so the relay can never cost anything and abuse can at worst use up the
// day's free quota. Only the site's own origins (ALLOWED_ORIGINS) are let through.
// To offer another model, add an entry: its OpenAI-compatible chat completions URL, the secret holding its key,
// and the reasoning_effort values it accepts (others are dropped). Check that the provider's free terms allow a
// public site: NVIDIA's free API access, for one, is for prototyping only.
export const MODELS = {
  "gemini-4-hydrogen": {
    name: "Gemini 4 Hydrogen", secret: "GEMINI_API_KEY", efforts: ["low", "medium", "high", "xhigh"],
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
  }
};
const MAX_BODY = 1024 * 1024; // characters of request JSON
const MAX_TOKENS = 32000;
const MAX_TOOLS = 32;

function reply(status, obj, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
const fail = (status, message, headers) => reply(status, { error: { code: status, message } }, headers);
const enabled = env => Object.entries(MODELS).filter(([, m]) => env[m.secret]).map(([id, m]) => ({ id, name: m.name }));

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const h = ok ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
    const path = new URL(req.url).pathname;

    if (req.method === "OPTIONS") {
      if (!ok || (path !== "/chat" && path !== "/models")) return new Response(null, { status: 403, headers: h });
      return new Response(null, { status: 204, headers: { ...h, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
    }
    if (req.method === "GET" && path === "/") return new Response("history-coordinate relay: GET /models, POST /chat\n", { headers: { "Content-Type": "text/plain" } });
    if (req.method === "GET" && path === "/models") return reply(200, { models: enabled(env) }, h);
    if (path !== "/chat") return fail(404, "not found", h);
    if (req.method !== "POST") return fail(405, "use POST", h);
    if (!ok) return fail(403, `origin not allowed: ${origin || "(none)"}`, h);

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
    if (m.efforts.includes(body.reasoning_effort)) out.reasoning_effort = body.reasoning_effort;

    let up;
    try {
      up = await fetch(m.url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${key}` }, body: JSON.stringify(out) });
    } catch (e) {
      return fail(502, `could not reach ${m.name}`, h);
    }
    return new Response(up.body, { status: up.status, headers: { ...h, "Content-Type": up.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" } });
  }
};
