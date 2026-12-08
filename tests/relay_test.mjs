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
  // the backup model: same key; an effort it does not accept is lowered to the highest it does
  await call("/chat", { body: { ...chat, model: "gemini-3.8-flash", reasoning_effort: "xhigh" } });
  assert.strictEqual(upstream.at(-1).body.model, "gemini-3.8-flash");
  assert.strictEqual(upstream.at(-1).body.reasoning_effort, "high");
  assert.strictEqual(upstream.at(-1).init.headers.Authorization, "Bearer test-key");
  await call("/chat", { body: { ...chat, model: "gemini-3.8-flash", reasoning_effort: "minimal" } });
  assert(!("reasoning_effort" in upstream.at(-1).body), "nothing lower to fall back to: dropped");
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
  assert.deepStrictEqual(m, { models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }, { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }], search: "wikipedia" });
  const none = { ALLOWED_ORIGINS: SITE };
  assert.deepStrictEqual(await (await call("/models", { method: "GET", e: none })).json(), { models: [], search: "wikipedia" });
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

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

// /search without a Tavily key: Wikipedia, in rank order, Chinese queries on the Chinese one in simplified
// characters, a contact (the site) in the User-Agent, extracts clipped
{
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: new URL(String(url)), init });
    return json({ batchcomplete: true, query: { pages: [
      { pageid: 2, title: "王二起义", index: 2, extract: "这次起义揭开了明末民变的序幕。", fullurl: "https://zh.wikipedia.org/wiki/B" },
      { pageid: 1, title: "明末民变", index: 1, extract: "明末\n\n民变" + "长".repeat(2000), fullurl: "https://zh.wikipedia.org/wiki/A" }] } });
  };
  const r = await call("/search", { body: { query: " 明末农民起义 " } });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get("Access-Control-Allow-Origin"), SITE);
  const j = await r.json();
  assert.strictEqual(j.provider, "wikipedia");
  assert.deepStrictEqual(j.results.map(x => [x.title, x.url]), [["明末民变", "https://zh.wikipedia.org/wiki/A"], ["王二起义", "https://zh.wikipedia.org/wiki/B"]]);
  assert(j.results[0].text.startsWith("明末 民变") && j.results[0].text.length === 901 && j.results[0].text.endsWith("…"));
  const u = seen[0].url;
  assert.strictEqual(u.host, "zh.wikipedia.org");
  assert.strictEqual(u.searchParams.get("gsrsearch"), "明末农民起义");
  assert.strictEqual(u.searchParams.get("variant"), "zh-cn");
  assert.strictEqual(seen[0].init.headers["User-Agent"], `history-coordinate-relay/1.0 (${SITE})`);
  await call("/search", { body: { query: "Treaty of Versailles" }, e: { ...env, CONTACT: "https://example.org/contact" } });
  assert.strictEqual(seen[1].url.host, "en.wikipedia.org");
  assert(!seen[1].url.searchParams.has("variant"));
  assert.strictEqual(seen[1].init.headers["User-Agent"], "history-coordinate-relay/1.0 (https://example.org/contact)");
}

// /search with a Tavily key: the web; when Tavily fails (432: the month's free searches are used up), Wikipedia;
// when both fail, 502
{
  const tenv = { ...env, TAVILY_API_KEY: "tvly-test" };
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), init });
    return json({ results: [{ title: "T", url: "https://news.example/a", content: "c", published_date: "2026-12-01", score: 0.9 },
                            { title: "bad", url: "javascript:alert(1)", content: "x" }] });
  };
  let j = await (await call("/search", { body: { query: "tariffs 2026" }, e: tenv })).json();
  assert.strictEqual(j.provider, "tavily");
  assert.deepStrictEqual(j.results, [{ title: "T", url: "https://news.example/a", date: "2026-12-01", text: "c" }]);
  assert.strictEqual(seen[0].url, "https://api.tavily.com/search");
  assert.strictEqual(seen[0].init.headers.Authorization, "Bearer tvly-test");
  assert.deepStrictEqual(JSON.parse(seen[0].init.body), { query: "tariffs 2026", search_depth: "basic", max_results: 5, include_answer: false });
  assert.strictEqual((await (await call("/models", { method: "GET", e: tenv })).json()).search, "tavily");
  globalThis.fetch = async url => String(url).startsWith("https://api.tavily.com/") ? json({ detail: { error: "limit" } }, 432)
    : json({ query: { pages: [{ title: "W", index: 1, extract: "e", fullurl: "https://en.wikipedia.org/wiki/W" }] } });
  j = await (await call("/search", { body: { query: "x" }, e: tenv })).json();
  assert.deepStrictEqual(j, { provider: "wikipedia", results: [{ title: "W", url: "https://en.wikipedia.org/wiki/W", text: "e" }] });
  globalThis.fetch = async () => new Response("down", { status: 503 });
  const bad = await call("/search", { body: { query: "x" }, e: tenv });
  assert.strictEqual(bad.status, 502);
  assert.strictEqual(bad.headers.get("Access-Control-Allow-Origin"), SITE);
}

// /search refuses other origins and bad queries before searching anything
{
  let n = 0;
  globalThis.fetch = async () => { n++; return json({}); };
  assert.strictEqual((await call("/search", { origin: "https://evil.example", body: { query: "x" } })).status, 403);
  assert.strictEqual((await call("/search", { body: { query: "   " } })).status, 400);
  assert.strictEqual((await call("/search", { body: { query: 5 } })).status, 400);
  assert.strictEqual((await call("/search", { body: { query: "x".repeat(301) } })).status, 400);
  assert.strictEqual((await call("/search", { body: "x".repeat(5000) })).status, 413);
  assert.strictEqual((await call("/search", { body: "nope" })).status, 400);
  assert.strictEqual((await call("/search", { method: "GET" })).status, 405);
  assert.strictEqual(n, 0);
  assert.strictEqual((await call("/search", { method: "OPTIONS" })).status, 204);
}

console.log("relay/worker.js: all checks passed");
