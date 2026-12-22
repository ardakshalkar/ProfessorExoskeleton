/**
 * The assistant's model through OpenRouter, for a model named `maker/model`.
 *
 * assistant.ts speaks the Anthropic Messages shape; this puts its one call
 * into OpenRouter's chat-completions shape and the answer back, so the loop,
 * the allowance and the cards are the same whichever model answers.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { PRICES } from "./allowance.ts";
import type { Model } from "./assistant.ts";

const URL = "https://openrouter.ai/api/v1/chat/completions";
/** As the other client: two tries of four minutes, inside what a reservation counts for. */
const TIMEOUT = 4 * 60_000;

/** Only its name is logged: an error's own text can quote the request. */
const failure = (status: string | number) => Object.assign(new Error("OpenRouter did not answer"), { name: `OpenRouter ${status}` });

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : ((content ?? []) as any[]).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

const messagesOf = (params: Anthropic.MessageCreateParamsNonStreaming): any[] => [
  { role: "system", content: textOf(params.system) },
  ...params.messages.flatMap((message): any[] => {
    if (typeof message.content === "string") return [{ role: message.role, content: message.content }];
    const blocks = message.content as any[];
    if (message.role === "user") {
      return blocks.map((block) =>
        block.type === "tool_result"
          ? { role: "tool", tool_call_id: block.tool_use_id, content: block.is_error ? `Error: ${textOf(block.content)}` : textOf(block.content) }
          : { role: "user", content: block.text },
      );
    }
    const calls = blocks.filter((block) => block.type === "tool_use");
    const thought = blocks.find((block) => block.type === "redacted_thinking");
    return [
      {
        role: "assistant",
        content: textOf(blocks) || null,
        ...(calls.length && {
          tool_calls: calls.map((block) => ({ id: block.id, type: "function", function: { name: block.name, arguments: JSON.stringify(block.input) } })),
        }),
        ...(thought && { reasoning_details: JSON.parse(thought.data) }),
      },
    ];
  }),
];

export const requestOf = (params: Anthropic.MessageCreateParamsNonStreaming) => {
  const price = PRICES[params.model]!;
  return {
    model: params.model,
    max_tokens: params.max_tokens,
    reasoning: { effort: params.output_config?.effort ?? "low" },
    messages: messagesOf(params),
    ...(params.tools && {
      tools: (params.tools as Anthropic.Tool[]).map(({ name, description, input_schema }) => ({
        type: "function",
        function: { name, description, parameters: input_schema },
      })),
    }),
    provider: {
      // Only hosts that say they do not keep or train on what they are sent.
      data_collection: "deny",
      require_parameters: true,
      // Hosts set their own prices; a dearer one would cost more than was reserved.
      max_price: { prompt: price.input, completion: price.output },
    },
  };
};

/** Arguments that are not JSON come back empty, and the tool's own check then says what is missing. */
const inputOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
};

export const messageOf = (answer: any): Anthropic.Message => {
  const choice = answer?.choices?.[0];
  if (!choice?.message || !answer.usage) throw failure(answer?.error?.code ?? "empty");
  if (choice.finish_reason === "error") throw failure(choice.error?.code ?? "error");
  const { content, tool_calls: calls = [], reasoning_details: thought } = choice.message;
  const cached = answer.usage.prompt_tokens_details?.cached_tokens ?? 0;
  const stop =
    choice.finish_reason === "length" ? "max_tokens"
    : choice.finish_reason === "content_filter" ? "refusal"
    : calls?.length ? "tool_use" // some hosts say "stop" here
    : "end_turn";
  return {
    content: [
      // Goes back as it came on the next call of the same turn.
      ...(thought?.length ? [{ type: "redacted_thinking", data: JSON.stringify(thought) }] : []),
      ...(content ? [{ type: "text", text: content }] : []),
      ...(calls ?? []).map((call: any) => ({ type: "tool_use", id: call.id, name: call.function.name, input: inputOf(call.function.arguments) })),
    ],
    stop_reason: stop,
    usage: {
      input_tokens: answer.usage.prompt_tokens - cached,
      output_tokens: answer.usage.completion_tokens, // reasoning included
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: 0,
    },
  } as unknown as Anthropic.Message;
};

export const openRouterModel = (key: string, send: typeof fetch = fetch): Model => async (params) => {
  const body = JSON.stringify(requestOf(params));
  for (let attempt = 1; ; attempt += 1) {
    let status: string | number;
    try {
      const response = await send(URL, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT),
      });
      if (response.ok) return messageOf(await response.json());
      status = response.status;
    } catch (error) {
      if ((error as Error).name.startsWith("OpenRouter")) throw error;
      status = (error as Error).name;
    }
    const passing = typeof status === "string" || status === 429 || status >= 500;
    if (attempt === 2 || !passing) throw failure(status);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
};
