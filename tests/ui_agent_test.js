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
          }
          return { model: step.model || params.model, content: step.content, stop_reason: step.stop,
                   usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } };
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
    assert.strictEqual(client.calls[1].messages.length, 3, "second call carries the tool result");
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

  // ---- free mode: runPuter against a fake Puter.js that replays scripted stream parts
  function fakePuter(script) {
    const calls = [];
    return { calls, ai: { async chat(msgs, opts) {
      calls.push({ msgs: JSON.parse(JSON.stringify(msgs)), opts: { ...opts, signal: undefined } });
      const step = script.shift();
      if (step.throw) throw step.throw;
      return (async function* () { for (const p of step) yield p; })();
    } } };
  }
  const pbase = { model: "claude-haiku-5-5", effort: "medium", system: "SYS", tools, onText: () => {} };

  // 10. a tool round, then an answer; OpenAI-style messages; history not mutated; text joined across rounds
  {
    const history = [user];
    const puter = fakePuter([
      [{ type: "text", text: "先评分。" }, { type: "tool_use", id: "c1", name: "score_case", input: { case_id: "ming-late-1630" } }],
      [{ type: "reasoning_detail" }, { type: "text", text: "**危机**相位。" }, { type: "text", text: "见 [ZT-04]。" }]
    ]);
    const seen = [];
    const r = await A.runPuter({ ...pbase, puter, history, onText: t => seen.push(t) });
    assert.strictEqual(history.length, 1, "history must not be mutated");
    assert.strictEqual(r.text, "先评分。\n\n**危机**相位。见 [ZT-04]。");
    assert.strictEqual(seen[seen.length - 1], r.text);
    assert.deepStrictEqual(r.messages.map(m => m.role), ["user", "assistant", "tool", "assistant"]);
    assert.deepStrictEqual(r.messages[1].tool_calls, [{ id: "c1", type: "function", function: { name: "score_case", arguments: '{"case_id":"ming-late-1630"}' } }]);
    assert.strictEqual(r.messages[1].content, "先评分。");
    assert.strictEqual(r.messages[2].tool_call_id, "c1");
    assert.strictEqual(JSON.parse(r.messages[2].content).overall, sc.overall);
    assert.strictEqual(r.messages[3].content, "**危机**相位。见 [ZT-04]。");
    const c0 = puter.calls[0];
    assert.deepStrictEqual(c0.msgs[0], { role: "system", content: "SYS" });
    assert.strictEqual(c0.opts.model, "claude-haiku-5-5");
    assert.strictEqual(c0.opts.stream, true);
    assert.strictEqual(c0.opts.reasoning_effort, "medium");
    assert.strictEqual(c0.opts.tools.length, tools.length);
    assert.deepStrictEqual(Object.keys(c0.opts.tools[0]), ["type", "function"]);
    assert.deepStrictEqual(c0.opts.tools[0].function.parameters, tools[0].input_schema);
    assert.strictEqual(puter.calls[1].msgs.length, 4, "second call: system + user + assistant + tool");
  }

  // 11. a tool call with no text omits content; invalid input and unparseable JSON become ERROR results
  {
    const puter = fakePuter([
      [{ type: "tool_use", id: "a", name: "get_mechanisms", input: {} }, { type: "tool_use", id: "b", name: "get_case", input: "{not json" }],
      [{ type: "text", text: "ok" }]
    ]);
    const r = await A.runPuter({ ...pbase, puter, history: [user] });
    assert(!("content" in r.messages[1]), "no empty text in an assistant turn");
    assert.strictEqual(r.messages[1].tool_calls[1].function.arguments, "{}");
    assert(r.messages[2].content.startsWith("ERROR: ") && r.messages[2].content.includes("缺少参数 ids"));
    assert(r.messages[3].content.includes("INVALID_JSON"));
  }

  // 12. an error part is thrown (marked as a Puter error); a rejected reasoning_effort is retried once without it
  {
    await assert.rejects(A.runPuter({ ...pbase, puter: fakePuter([[{ type: "error", message: "insufficient funds", code: "insufficient_funds" }]]), history: [user] }),
      e => e.puter === true && e.code === "insufficient_funds");
    const puter = fakePuter([{ throw: { error: { code: "bad_request", message: "unsupported parameter: reasoning_effort", status: 400 } } }, [{ type: "text", text: "ok" }], [{ type: "text", text: "again" }]]);
    const r = await A.runPuter({ ...pbase, puter, history: [user] });
    assert.strictEqual(r.text, "ok");
    assert.strictEqual(puter.calls[0].opts.reasoning_effort, "medium");
    assert(!("reasoning_effort" in puter.calls[1].opts));
  }

  // 13. abort stops the loop with an AbortError; an empty answer leaves the history alone
  {
    const ctl = new AbortController();
    const puter = fakePuter([[{ type: "text", text: "partial" }, { type: "text", text: "more" }]]);
    const p = A.runPuter({ ...pbase, puter, history: [user], signal: ctl.signal, onText: () => ctl.abort() });
    await assert.rejects(p, e => e.name === "AbortError");
    const r = await A.runPuter({ ...pbase, puter: fakePuter([[]]), history: [user] });
    assert.strictEqual(r.messages, null);
    assert(r.note.err);
  }

  console.log("ui/agent.js: all checks passed");
}

main().catch(e => { console.error(e); process.exit(1); });
