// Tests for relay/worker.js (the free-mode Cloudflare Worker) with Google's endpoint faked. Run: node tests/relay_test.mjs
import assert from "node:assert";
import worker from "../relay/worker.js";

const SITE = "https://zhiwenzhong.github.io";
const env = { ALLOWED_ORIGINS: `${SITE},http://localhost:8000`, GEMINI_API_KEY: "test-key" };
const upstream = [];
globalThis.fetch = async (url, init) => {
  upstream.push({ url, init, body: JSON.parse(init.body) });
  return new Response("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: [DONE]\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
};
const call = (path, { method = "POST", origin = SITE, body, e = env } = {}) =>
  worker.fetch(new Request("https://relay.example" + path, { method, headers: origin ? { Origin: origin, "Content-Type": "application/json" } : {}, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), e);
const chat = { messages: [{ role: "user", content: "hi" }], tools: [{ type: "function", function: { name: "t", parameters: { type: "object" } } }] };

// forwards to Gemini with the key; fixes the model, streaming and the output cap; keeps allowed effort only
{
  const r = await call("/chat", { body: { ...chat, model: "gemini-4-hydrogen", max_tokens: 10 ** 9, reasoning_effort: "xhigh", temperature: 2 } });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.match(await r.text(), /"hi"/);
  const u = upstream.at(-1);
  assert.strictEqual(u.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.strictEqual(u.init.headers.Authorization, "Bearer test-key");
  assert.deepStrictEqual(Object.keys(u.body).sort(), ["max_tokens", "messages", "model", "reasoning_effort", "stream", "stream_options", "tools"]);
  assert.strictEqual(u.body.model, "gemini-4-hydrogen");
  assert.strictEqual(u.body.stream, true);
  assert.strictEqual(u.body.max_tokens, 32000);
  assert.strictEqual(u.body.reasoning_effort, "xhigh");
  await call("/chat", { body: { ...chat, reasoning_effort: "turbo" } });
  assert(!("reasoning_effort" in upstream.at(-1).body), "unknown effort values are dropped");
}

// refuses other origins, unknown models, bad bodies, and works only on /chat and /models
{
  const n = upstream.length;
  let r = await call("/chat", { origin: "https://evil.example", body: chat });
  assert.strictEqual(r.status, 403);
  assert.strictEqual(r.headers.get("Access-Control-Allow-Origin"), null);
  assert.strictEqual((await call("/chat", { origin: null, body: chat })).status, 403);
  assert.strictEqual((await call("/chat", { body: { ...chat, model: "gpt-x" } })).status, 400);
  assert.strictEqual((await call("/chat", { body: "not json" })).status, 400);
  assert.strictEqual((await call("/chat", { body: { messages: [] } })).status, 400);
  assert.strictEqual((await call("/chat", { body: "x".repeat(1024 * 1024 + 1) })).status, 413);
  assert.strictEqual((await call("/other", { body: chat })).status, 404);
  assert.strictEqual((await call("/chat", { method: "GET" })).status, 405);
  assert.strictEqual(upstream.length, n, "nothing refused reaches Google");
}

// CORS preflight; /models lists only models whose key is set; no key → 503
{
  const pre = await call("/chat", { method: "OPTIONS" });
  assert.strictEqual(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.strictEqual((await call("/chat", { method: "OPTIONS", origin: "https://evil.example" })).status, 403);
  const m = await (await call("/models", { method: "GET" })).json();
  assert.deepStrictEqual(m, { models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }] });
  const none = { ALLOWED_ORIGINS: SITE };
  assert.deepStrictEqual(await (await call("/models", { method: "GET", e: none })).json(), { models: [] });
  assert.strictEqual((await call("/chat", { body: chat, e: none })).status, 503);
}

// upstream errors pass through with their status (e.g. quota exhausted)
{
  globalThis.fetch = async () => new Response(JSON.stringify([{ error: { code: 429, message: "quota", status: "RESOURCE_EXHAUSTED" } }]), { status: 429, headers: { "Content-Type": "application/json" } });
  const r = await call("/chat", { body: chat });
  assert.strictEqual(r.status, 429);
  assert.strictEqual(r.headers.get("Access-Control-Allow-Origin"), SITE);
  globalThis.fetch = async () => { throw new TypeError("network"); };
  assert.strictEqual((await call("/chat", { body: chat })).status, 502);
}

console.log("relay/worker.js: all checks passed");
