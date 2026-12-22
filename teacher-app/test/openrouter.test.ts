import assert from "node:assert/strict";
import { test } from "node:test";

import { costOf } from "../src/allowance.ts";
import { messageOf, openRouterModel, requestOf } from "../src/openrouter.ts";

const MODEL = "meta/muse-glimmer-1.5";
const usage = { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } };
const answer = (message: any, finish_reason = "stop") => ({ choices: [{ message, finish_reason }], usage });
const call = { id: "c1", type: "function", function: { name: "propose_class", arguments: '{"title":"7А"}' } };
const params = (messages: any[]) =>
  ({
    model: MODEL,
    max_tokens: 500,
    system: [{ type: "text", text: "rules", cache_control: { type: "ephemeral" } }],
    output_config: { effort: "low" },
    tools: [{ name: "propose_class", description: "d", strict: true, input_schema: { type: "object" } }],
    messages,
  }) as any;

test("a tool call goes there and back, with the reasoning it came with", () => {
  const thought = [{ type: "reasoning.text", text: "hm" }];
  const message = messageOf(answer({ content: "Предлагаю", tool_calls: [call], reasoning_details: thought }));
  assert.equal(message.stop_reason, "tool_use"); // though the host said "stop"
  const request = requestOf(
    params([
      { role: "user", content: "hi" },
      { role: "assistant", content: message.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", is_error: true, content: "no" }] },
    ]),
  );
  assert.deepEqual(request.messages, [
    { role: "system", content: "rules" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "Предлагаю", tool_calls: [call], reasoning_details: thought },
    { role: "tool", tool_call_id: "c1", content: "Error: no" },
  ]);
  assert.deepEqual(request.provider, { data_collection: "deny", require_parameters: true, max_price: { prompt: 0.3, completion: 1.2 } });
});

test("cached input is counted once, and at its own price", () => {
  const { usage: counted } = messageOf(answer({ content: "да" }));
  assert.deepEqual([counted.input_tokens, counted.cache_read_input_tokens, counted.output_tokens], [600, 400, 200]);
  assert.equal(costOf(MODEL, counted as any), Math.ceil((600 * 0.3 + 400 * 0.04 + 200 * 1.2) / 4));
});

test("an answer cut short runs no tools, and broken arguments reach no card", () => {
  assert.equal(messageOf(answer({ content: "", tool_calls: [call] }, "length")).stop_reason, "max_tokens");
  const broken = messageOf(answer({ content: null, tool_calls: [{ ...call, function: { name: "propose_class", arguments: '{"tit' } }] }));
  assert.deepEqual((broken.content[0] as any).input, {});
});

test("a passing failure is tried once more, a refusal of the key is not, and neither says what was asked", async () => {
  const run = async (statuses: number[]) => {
    let asked = 0;
    const send = async () => new Response(JSON.stringify(answer({ content: "ok" })), { status: statuses[asked++]! });
    const result = await openRouterModel("k", send as any)(params([{ role: "user", content: "тайна" }])).catch((error) => error);
    return { asked, result };
  };
  assert.equal((await run([503, 200])).result.stop_reason, "end_turn");
  const refused = await run([401, 200]);
  assert.deepEqual([refused.asked, refused.result.name], [1, "OpenRouter 401"]);
  assert.doesNotMatch(String(refused.result), /тайна/);
  // An error inside a 200 is an error too, not an empty answer to pay for.
  assert.throws(() => messageOf({ error: { code: 502, message: "x" } }), { name: "OpenRouter 502" });
});
