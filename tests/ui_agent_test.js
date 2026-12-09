// Tests for ui/agent.js with a fake Anthropic client (no network, no API key). Run: node tests/ui_agent_test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ui = path.join(__dirname, "..", "ui");
const H = require(path.join(ui, "hcs.js")).make(JSON.parse(fs.readFileSync(path.join(ui, "data.json"), "utf8")));
const A = require(path.join(ui, "agent.js"));

class APIError extends Error {}

// A fake client whose beta.messages.stream() replays scripted responses and records the params it got.
function fakeClient(script) {
  const calls = [];
  return {
    calls,
    beta: { messages: { stream(params, opts) {
      calls.push(JSON.parse(JSON.stringify(params)));
      const step = script.shift();
      const handlers = {};
      return {
        on(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); return this; },
        async finalMessage() {
          if (step.throw) throw step.throw;
          for (const b of step.content) {
            if (b.type === "text") {
              (handlers.streamEvent || []).forEach(f => f({ type: "content_block_start", content_block: { type: "text", text: "" } }));
              (handlers.text || []).forEach(f => f(b.text));
            }
            (handlers.contentBlock || []).forEach(f => f(b));
          }
          return { model: step.model || params.model, content: step.content, stop_reason: step.stop,
                   usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0, ...step.usage } };
        }
      };
    } } }
  };
}

const log = [];
const tools = A.tools(H, { log: t => log.push(t) });
const user = { role: "user", content: "明末 1630 处在什么相位？" };
const base = { APIError, model: "claude-opus-5-5", effort: "high", fallback: true, system: A.preface(H), tools, onText: () => {} };

async function main() {
  // preface: deterministic (cacheable) and complete
  assert.strictEqual(A.preface(H), A.preface(H));
  for (const m of H.data.mechanisms) assert(A.preface(H).includes(m.id), m.id);
  assert(A.preface(H).includes("=== SKILL ==="));
  // with web search: told to search (with today's date), not that it is offline; still deterministic
  const pw = A.preface(H, { web: true, today: "2026-12-08" });
  assert(pw.includes("web_search") && pw.includes("今天是 2026-12-08") && !pw.includes("你没有联网"));
  assert(A.preface(H).includes("你没有联网") && !A.preface(H).includes("web_search"));
  assert.strictEqual(pw, A.preface(H, { web: true, today: "2026-12-08" }));

  // schema checks on tool input
  const get = n => tools.find(t => t.name === n);
  assert.strictEqual(A.checkInput(get("get_mechanisms").input_schema, {}), "缺少参数 ids");
  assert.strictEqual(A.checkInput(get("get_mechanisms").input_schema, { ids: "ZT-05" }), "参数 ids 应为 array");
  assert.match(A.checkInput(get("read_doc").input_schema, { name: "nope" }), /必须是/);
  assert.strictEqual(A.checkInput(get("get_case").input_schema, { id: "qing-1860" }), null);

  // tools give the same numbers as hcs.js
  const sc = get("score_case").run({ case_id: "ming-late-1630" });
  assert.strictEqual(sc.overall, +H.profile(H.caseById["ming-late-1630"].scores)._overall.toFixed(2));
  const cmp = get("compare_case").run({ label: "测试", scores: { "D1.arrears": { value: 3, confidence: "high" }, "D2.army_effectiveness": { value: 3 }, "D4.subsistence_shock": { value: 2, confidence: "low" } } });
  assert.strictEqual(cmp.label, "测试");
  assert(cmp.matches.length > 0);
  assert.throws(() => get("score_case").run({ scores: { "D9.nope": { value: 1 } } }), /不在注册表/);

  // 1. a tool round, then an answer
  {
    const history = [user];
    const client = fakeClient([
      { stop: "tool_use", content: [{ type: "thinking", thinking: "", signature: "sig" },
                                    { type: "tool_use", id: "tu1", name: "score_case", input: { case_id: "ming-late-1630" } }] },
      { stop: "end_turn", content: [{ type: "text", text: "**危机**相位，见 [ZT-04]。" }] }
    ]);
    const r = await A.runSDK({ ...base, client, history });
    assert.strictEqual(history.length, 1, "history must not be mutated");
    assert.strictEqual(r.text, "**危机**相位，见 [ZT-04]。");
    assert.deepStrictEqual(r.messages.map(m => m.role), ["user", "assistant", "user", "assistant"]);
    assert.strictEqual(r.messages[1].content[0].type, "thinking", "thinking blocks are passed back unchanged");
    const res = r.messages[2].content[0];
    assert.strictEqual(res.tool_use_id, "tu1");
    assert.strictEqual(JSON.parse(res.content).overall, sc.overall);
    assert.deepStrictEqual(r.usage, { input: 200, output: 20, cache_read: 2000, cache_write: 0 });
    const p = client.calls[0];
    assert.strictEqual(p.model, "claude-opus-5-5");
    assert.deepStrictEqual(p.output_config, { effort: "high" });
    assert.deepStrictEqual(p.cache_control, { type: "ephemeral" });
    assert.strictEqual(p.fallbacks, "default");
    assert.deepStrictEqual(p.betas, [A.FALLBACK_BETA]);
    assert(p.tools.every(t => t.eager_input_streaming === true));
    assert(!p.tools.some(t => t.name === "web_search"), "no web search unless asked");
    assert.strictEqual(client.calls[1].messages.length, 3, "second call carries the tool result");
    assert.deepStrictEqual([r.searches, r.sources, r.webOff], [0, [], false]);
  }

  // 2. no fallback parameters for a model without server-side fallback
  {
    const client = fakeClient([{ stop: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    await A.runSDK({ ...base, client, history: [user], model: "claude-haiku-5-5", fallback: false });
    assert(!("fallbacks" in client.calls[0]) && !("betas" in client.calls[0]));
  }

  // 3. refusal: history is not extended
  {
    const client = fakeClient([{ stop: "refusal", content: [{ type: "text", text: "" }] }]);
    const r = await A.runSDK({ ...base, client, history: [user] });
    assert.strictEqual(r.messages, null);
    assert(r.note.err);
  }

  // 4. an unparseable tool input (non-API error) is re-issued; streamed text from the failed try is dropped
  {
    const client = fakeClient([{ throw: new SyntaxError("bad json") }, { stop: "end_turn", content: [{ type: "text", text: "second" }] }]);
    const r = await A.runSDK({ ...base, client, history: [user] });
    assert.strictEqual(r.text, "second");
    assert.strictEqual(client.calls.length, 2);
  }

  // 5. API errors (auth, abort, network...) go to the caller
  {
    const client = fakeClient([{ throw: new APIError("401") }]);
    await assert.rejects(A.runSDK({ ...base, client, history: [user] }), APIError);
  }

  // 6. mid-output fallback: blocks before the boundary are echoed as text only; only later tool_use runs
  {
    const client = fakeClient([
      { stop: "tool_use", model: "claude-opus-4-8", content: [
        { type: "thinking", thinking: "", signature: "a" },
        { type: "text", text: "部分" },
        { type: "tool_use", id: "old", name: "list_cases", input: {} },
        { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" } },
        { type: "tool_use", id: "new", name: "list_cases", input: {} }] },
      { stop: "end_turn", content: [{ type: "text", text: "完" }] }
    ]);
    const r = await A.runSDK({ ...base, client, history: [user] });
    assert.deepStrictEqual(r.messages[1].content.map(b => b.type), ["text", "fallback", "tool_use"]);
    assert.deepStrictEqual(r.messages[2].content.map(b => b.tool_use_id), ["new"]);
    assert.strictEqual(r.served, "claude-opus-4-8");
  }

  // 7. invalid tool input becomes an is_error result, not a crash
  {
    const client = fakeClient([
      { stop: "tool_use", content: [{ type: "tool_use", id: "bad", name: "get_mechanisms", input: {} }] },
      { stop: "end_turn", content: [{ type: "text", text: "ok" }] }
    ]);
    const r = await A.runSDK({ ...base, client, history: [user] });
    assert.strictEqual(r.messages[2].content[0].is_error, true);
  }

  // 8. a tool input cut off at max_tokens is never run
  {
    const client = fakeClient([{ stop: "max_tokens", content: [{ type: "tool_use", id: "t", name: "list_cases", input: {} }] }]);
    await assert.rejects(A.runSDK({ ...base, client, history: [user] }), /max_tokens/);
  }

  // 8b. Claude's web search: the server tool is added; searches are reported; cited https pages come back once
  //     each; search results are echoed unchanged; a long search turn (pause_turn) counts as a round
  {
    const searched = [];
    const client = fakeClient([
      { stop: "end_turn", usage: { server_tool_use: { web_search_requests: 2 } }, content: [
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "2026 关税" } },
        { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://a.example/x", title: "A", encrypted_content: "E" }] },
        { type: "text", text: "关税上升。", citations: [
          { type: "web_search_result_location", url: "https://a.example/x", title: "A", cited_text: "…", encrypted_index: "I" },
          { type: "web_search_result_location", url: "https://a.example/x", title: "A" },
          { type: "web_search_result_location", url: "http://plain.example/", title: "B" }] }] }
    ]);
    const r = await A.runSDK({ ...base, client, history: [user], web: true, onSearch: q => searched.push(q) });
    const ts = client.calls[0].tools;
    assert.deepStrictEqual(ts.at(-1), A.WEB_SEARCH);
    assert(ts.slice(0, -1).every(t => t.eager_input_streaming === true) && !("eager_input_streaming" in ts.at(-1)));
    assert.deepStrictEqual(searched, ["2026 关税"]);
    assert.strictEqual(r.searches, 2);
    assert.deepStrictEqual(r.sources, [{ url: "https://a.example/x", title: "A" }]);
    assert.strictEqual(r.messages[1].content[1].content[0].encrypted_content, "E");
    assert.strictEqual(r.messages[1].content[2].citations[0].encrypted_index, "I");

    const paused = () => ({ stop: "pause_turn", content: [{ type: "server_tool_use", id: "p", name: "web_search", input: { query: "q" } }] });
    const r2 = await A.runSDK({ ...base, client: fakeClient([paused(), paused(), paused()]), history: [user], web: true, maxRounds: 3 });
    assert.strictEqual(r2.messages.length, 4);
    assert(/上限/.test(r2.note.text));
  }

  // 8c. web search turned off for the visitor's organization: asked again without it; other 400s still throw
  {
    const off = Object.assign(new APIError('400 {"type":"error","error":{"type":"invalid_request_error","message":"Web search is not enabled for this organization."}}'), { status: 400 });
    const client = fakeClient([{ throw: off }, { stop: "end_turn", content: [{ type: "text", text: "ok" }] }]);
    const r = await A.runSDK({ ...base, client, history: [user], web: true });
    assert(r.webOff && r.text === "ok");
    assert(client.calls[0].tools.some(t => t.name === "web_search") && !client.calls[1].tools.some(t => t.name === "web_search"));
    const other = Object.assign(new APIError("400 messages.1: bad block"), { status: 400 });
    await assert.rejects(A.runSDK({ ...base, client: fakeClient([{ throw: other }]), history: [user], web: true }), APIError);
  }

  // 9. the sample (claude.ai) path: system prompt goes into the first user message, tools are wrapped
  {
    let got;
    const sample = async (input, opts) => { got = { input, opts }; opts.onText({ text: "hi" }); return { text: "hi", truncated: false }; };
    const r = await A.runSample({ sample, system: "SYS", msgs: [user], tools, tier: "complex", onText: () => {} });
    assert.strictEqual(r.text, "hi");
    assert(got.input[0].content.startsWith("SYS"));
    assert.strictEqual(got.opts.tools.length, tools.length);
    assert.throws(() => got.opts.tools.find(t => t.name === "get_case").execute({}), /缺少参数/);
  }

  // ---- free mode: runRelay against a fake fetch that streams OpenAI-style server-sent events
  const sseBody = evs => evs.map(e => (typeof e === "string" ? e : "data: " + JSON.stringify(e)) + "\n\n").join("");
  const chunk = (delta, finish = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }] });
  function fakeFetch(script) {
    const calls = [];
    const f = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      const step = script.shift();
      if (step.status) return new Response(JSON.stringify(step.body), { status: step.status, headers: { "Content-Type": "application/json" } });
      const text = sseBody(step), enc = new TextEncoder();
      // deliver in small pieces, so events are split across reads
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < text.length; i += 7) c.enqueue(enc.encode(text.slice(i, i + 7))); c.close(); } }),
                          { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };
    f.calls = calls;
    return f;
  }
  const rbase = { url: "https://relay.example/chat", model: "gemini-4-hydrogen", effort: "xhigh", system: "SYS", tools, onText: () => {} };

  // 10. a tool round (call streamed in pieces, with a thought signature), then an answer
  {
    const history = [user];
    const sig = { google: { thought_signature: "SIG-1" } };
    const f = fakeFetch([
      [chunk({ role: "assistant", content: "先评分。" }),
       chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "score_case", arguments: '{"case_' }, extra_content: sig }] }),
       chunk({ tool_calls: [{ index: 0, function: { arguments: 'id":"ming-late-1630"}' } }] }, "tool_calls"),
       { choices: [], usage: { prompt_tokens: 7000, completion_tokens: 40 } }, "data: [DONE]"],
      [{ ...chunk({ content: "**危机**相位。" }), usage: { prompt_tokens: 8000, completion_tokens: 5 } }, { ...chunk({ content: "见 [ZT-04]。" }, "stop"), usage: { prompt_tokens: 8000, completion_tokens: 60 } }]
    ]);
    const seen = [];
    const r = await A.runRelay({ ...rbase, fetch: f, history, onText: t => seen.push(t) });
    assert.strictEqual(history.length, 1, "history must not be mutated");
    assert.strictEqual(r.text, "先评分。\n\n**危机**相位。见 [ZT-04]。");
    assert.strictEqual(seen[seen.length - 1], r.text);
    assert.deepStrictEqual(r.messages.map(m => m.role), ["user", "assistant", "tool", "assistant"]);
    assert.deepStrictEqual(r.messages[1].tool_calls, [{ id: "c1", type: "function", function: { name: "score_case", arguments: '{"case_id":"ming-late-1630"}' }, extra_content: sig }],
      "tool calls are echoed with every field, thought signature included");
    assert.strictEqual(r.messages[1].content, "先评分。");
    assert.strictEqual(r.messages[2].tool_call_id, "c1");
    assert.strictEqual(JSON.parse(r.messages[2].content).overall, sc.overall);
    assert.deepStrictEqual(r.usage, { input: 15000, output: 100 });
    const b0 = f.calls[0].body;
    assert.strictEqual(f.calls[0].url, "https://relay.example/chat");
    assert.deepStrictEqual(b0.messages[0], { role: "system", content: "SYS" });
    assert.strictEqual(b0.model, "gemini-4-hydrogen");
    assert.strictEqual(b0.reasoning_effort, "xhigh");
    assert.strictEqual(b0.tools.length, tools.length);
    assert.deepStrictEqual(Object.keys(b0.tools[0]), ["type", "function"]);
    assert(!JSON.stringify(b0.tools).includes("additionalProperties"), "schemas are reduced for Gemini");
    assert.deepStrictEqual(b0.tools.find(t => t.function.name === "get_case").function.parameters, get("get_case").input_schema);
    assert.strictEqual(f.calls[1].body.messages.length, 4, "second call: system + user + assistant + tool");
  }

  // 11. other assistant fields (e.g. reasoning_content) are kept on a tool turn; no empty content;
  //     invalid input and unparseable arguments become ERROR results
  {
    const f = fakeFetch([
      [chunk({ reasoning_content: "想" }), chunk({ reasoning_content: "一想" }),
       chunk({ tool_calls: [{ index: 0, id: "a", type: "function", function: { name: "get_mechanisms", arguments: "{}" } },
                            { index: 1, id: "b", type: "function", function: { name: "get_case", arguments: "{not json" } }] }, "tool_calls")],
      [chunk({ content: "ok" }, "stop")]
    ]);
    const r = await A.runRelay({ ...rbase, fetch: f, history: [user] });
    assert.strictEqual(r.messages[1].reasoning_content, "想一想");
    assert(!("content" in r.messages[1]), "no empty text in an assistant turn");
    assert.strictEqual(r.messages[1].tool_calls[1].function.arguments, "{}");
    assert(r.messages[2].content.startsWith("ERROR: ") && r.messages[2].content.includes("缺少参数 ids"));
    assert(r.messages[3].content.includes("INVALID_JSON"));
  }

  // 12. HTTP errors carry the status; a rejected reasoning_effort is retried once without it; in-stream errors throw
  {
    await assert.rejects(A.runRelay({ ...rbase, fetch: fakeFetch([{ status: 429, body: [{ error: { code: 429, message: "Quota exceeded for requests per day", status: "RESOURCE_EXHAUSTED" } }] }]), history: [user] }),
      e => e.relay === true && e.status === 429 && /per day/.test(e.message) && e.code === "RESOURCE_EXHAUSTED");
    const f = fakeFetch([{ status: 400, body: { error: { code: 400, message: "Invalid value for reasoning_effort" } } }, [chunk({ content: "ok" }, "stop")]]);
    const r = await A.runRelay({ ...rbase, fetch: f, history: [user] });
    assert.strictEqual(r.text, "ok");
    assert.strictEqual(f.calls[0].body.reasoning_effort, "xhigh");
    assert(!("reasoning_effort" in f.calls[1].body));
    await assert.rejects(A.runRelay({ ...rbase, fetch: fakeFetch([[{ error: { message: "overloaded", code: 503 } }]]), history: [user], retryDelays: [] }), e => e.relay && /overloaded/.test(e.message));
    await assert.rejects(A.runRelay({ ...rbase, fetch: fakeFetch([[{ error: { message: "quota", code: 429 } }]]), history: [user] }), e => e.relay && /quota/.test(e.message), "in-stream errors throw");
  }

  // 12b. an overloaded model (503) is retried after a pause; after the last retry the error goes to the caller
  {
    const busy = { status: 503, body: [{ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }] };
    const retries = [];
    let r = await A.runRelay({ ...rbase, fetch: fakeFetch([busy, busy, [chunk({ content: "ok" }, "stop")]]), history: [user], retryDelays: [1, 1], onRetry: n => retries.push(n) });
    assert.strictEqual(r.text, "ok");
    assert.deepStrictEqual(retries, [1, 2]);
    await assert.rejects(A.runRelay({ ...rbase, fetch: fakeFetch([busy, busy, busy]), history: [user], retryDelays: [1, 1] }), e => e.status === 503);
    const f = fakeFetch([{ status: 400, body: { error: { message: "bad" } } }, { status: 400, body: { error: { message: "bad" } } }]);
    await assert.rejects(A.runRelay({ ...rbase, fetch: f, history: [user], retryDelays: [1, 1] }), e => e.status === 400);
    assert.strictEqual(f.calls.length, 2, "a bad request is not retried as overload (only once, without effort)");
    // tool calls without an index field (as Gemini sends them) are separate calls
    r = await A.runRelay({ ...rbase, history: [user], fetch: fakeFetch([
      [chunk({ tool_calls: [{ id: "x1", type: "function", function: { name: "list_cases", arguments: "{}" }, extra_content: { google: { thought_signature: "S" } } }] }),
       chunk({ tool_calls: [{ id: "x2", type: "function", function: { name: "get_case", arguments: '{"id":"qing-1860"}' } }] }, "tool_calls")],
      [chunk({ content: "done" }, "stop")]]) });
    assert.deepStrictEqual(r.messages[1].tool_calls.map(c => c.id), ["x1", "x2"]);
    assert.deepStrictEqual(r.messages.slice(2, 4).map(m => m.tool_call_id), ["x1", "x2"]);
  }

  // 13. abort stops the loop with an AbortError; an empty or filtered answer leaves the history alone;
  //     a tool call cut off by the length limit is never run
  {
    const ctl = new AbortController();
    const p = A.runRelay({ ...rbase, fetch: fakeFetch([[chunk({ content: "partial" }), chunk({ content: "more" }, "stop")]]), history: [user], signal: ctl.signal, onText: () => ctl.abort() });
    await assert.rejects(p, e => e.name === "AbortError");
    let r = await A.runRelay({ ...rbase, fetch: fakeFetch([[chunk({}, "stop")]]), history: [user] });
    assert.strictEqual(r.messages, null);
    r = await A.runRelay({ ...rbase, fetch: fakeFetch([[chunk({}, "content_filter")]]), history: [user] });
    assert(r.messages === null && /安全/.test(r.note.text));
    await assert.rejects(A.runRelay({ ...rbase, fetch: fakeFetch([[chunk({ tool_calls: [{ index: 0, id: "t", function: { name: "list_cases", arguments: "{" } }] }, "length")]]), history: [user] }), /截断/);
  }

  // 14. free mode's web_search tool: present only with a searcher; it searches, logs, and its results (or its
  //     failure, as an ERROR result) go back to the model
  {
    assert(!tools.some(t => t.name === "web_search"));
    const asked = [], wlog = [];
    const page = { title: "明末民变", url: "https://zh.wikipedia.org/wiki/A", text: "……" };
    const wt = A.tools(H, { log: t => wlog.push(t) }, { search: async q => { asked.push(q); return { provider: "wikipedia", results: [page] }; }, source: "维基百科" });
    const ws = wt.find(t => t.name === "web_search");
    assert(ws.description.includes("维基百科"));
    const f = fakeFetch([
      [chunk({ tool_calls: [{ index: 0, id: "w1", type: "function", function: { name: "web_search", arguments: '{"query":" 明末民变 "}' } }] }, "tool_calls")],
      [chunk({ content: "见 [维基百科](https://zh.wikipedia.org/wiki/A)。" }, "stop")]
    ]);
    const r = await A.runRelay({ ...rbase, tools: wt, fetch: f, history: [user] });
    assert.deepStrictEqual(asked, ["明末民变"]);
    assert(wlog.includes("联网搜索「明末民变」"));
    assert.deepStrictEqual(JSON.parse(r.messages[2].content).results, [page]);
    assert(f.calls[0].body.tools.some(t => t.function.name === "web_search"));
    const broken = A.tools(H, {}, { search: async () => { throw new Error("搜索失败：HTTP 502"); } });
    const r2 = await A.runRelay({ ...rbase, tools: broken, history: [user], fetch: fakeFetch([
      [chunk({ tool_calls: [{ index: 0, id: "w2", type: "function", function: { name: "web_search", arguments: '{"query":"x"}' } }] }, "tool_calls")],
      [chunk({ content: "没搜到，标注未核实。" }, "stop")]]) });
    assert.strictEqual(r2.messages[2].content, "ERROR: 搜索失败：HTTP 502");
    // at most maxSearches a question; Wikipedia gets plain-keyword advice
    assert(ws.description.includes("不支持 site:"));
    const capped = A.tools(H, {}, { search: async () => ({ provider: "wikipedia", results: [] }), maxSearches: 2 }).find(t => t.name === "web_search");
    await capped.run({ query: "a" }); await capped.run({ query: "b" });
    await assert.rejects(capped.run({ query: "c" }), /上限/);
    assert.strictEqual(r2.text, "没搜到，标注未核实。");
  }

  console.log("ui/agent.js: all checks passed");
}

main().catch(e => { console.error(e); process.exit(1); });
