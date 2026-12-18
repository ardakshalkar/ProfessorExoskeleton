/**
 * The Bot API, for the harness's own chat with the professor (TGC, E47).
 *
 * The token rides in the URL — the Bot API offers no other place — so every
 * error that leaves this file has it scrubbed out first: `fetch` puts the URL
 * in its messages, and a log line or a pane error carrying the token would
 * hand the bot to whoever reads it.
 *
 * The transport has the shape `@ainar/core`'s (lms/http.ts) has, so tests
 * replay canned answers with its `RecordedTransport`, and nothing here ever
 * reaches Telegram from a test.
 */

import { json } from "@ainar/core/src/lms/http.ts";

/**
 * Plain `fetch`, and nothing else. Not `FetchTransport`: that one notes every
 * contact in `~/.ainar/contacts.json`, a failure with its whole URL — and this
 * URL holds the bot's token. It would also write that file every 25 seconds.
 */
export const plainTransport = (timeout = 60_000) => ({
  async request(method, url, { headers, body }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { method, headers, body: body ?? undefined, signal: controller.signal });
      return { status: response.status, body: await response.text(), headers: {} };
    } finally {
      clearTimeout(timer);
    }
  },
});

/** Telegram refuses a message over 4096 characters; leave room for "(1/3)". */
export const MAX_TEXT = 4000;

/** `text` cut into pieces Telegram accepts, at line breaks where it can. */
export const pieces = (text) => {
  const whole = String(text ?? "").trim() || "…";
  if (whole.length <= MAX_TEXT) return [whole];
  const out = [];
  let rest = whole;
  while (rest.length > MAX_TEXT) {
    let cut = rest.lastIndexOf("\n", MAX_TEXT);
    if (cut < MAX_TEXT / 2) cut = MAX_TEXT;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out.map((piece, at) => `${piece}\n(${at + 1}/${out.length})`);
};

export class TelegramError extends Error {}

/**
 * A bot, by its token. `call(method, params)` posts JSON and returns
 * `result`, or throws a `TelegramError` that never names the token.
 */
export const botApi = (token, transport = plainTransport()) => {
  const scrub = (text) => String(text ?? "").split(token).join("<token>");
  const call = async (method, params = {}) => {
    let response;
    try {
      response = await transport.request("POST", `https://api.telegram.org/bot${token}/${method}`, {
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: new TextEncoder().encode(JSON.stringify(params)),
      });
    } catch (error) {
      throw new TelegramError(scrub(error?.message ?? error));
    }
    const payload = json(response) ?? {};
    if (payload.ok !== true) {
      const error = new TelegramError(scrub(`Telegram ${method}: ${payload.description ?? response.status}`));
      error.status = response.status;
      error.retryAfter = payload.parameters?.retry_after ?? null;
      throw error;
    }
    return payload.result;
  };
  return {
    call,
    scrub,
    me: () => call("getMe"),
    /** Long poll: waits up to `timeout` seconds for anything new after `offset`. */
    updates: (offset, timeout = 25) =>
      call("getUpdates", { offset, timeout, allowed_updates: ["message", "callback_query"] }),
    /** Send `text`, split if long; `buttons` (rows of {text, data}) go on the last piece. */
    send: async (chatId, text, buttons = null) => {
      const all = pieces(text);
      let last = null;
      for (const [at, piece] of all.entries()) {
        const markup =
          buttons && at === all.length - 1
            ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } }
            : {};
        last = await call("sendMessage", { chat_id: chatId, text: piece, disable_web_page_preview: true, ...markup });
      }
      return last;
    },
    typing: (chatId) => call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => null),
    answer: (callbackId, text = "") => call("answerCallbackQuery", { callback_query_id: callbackId, text }).catch(() => null),
    /** Take a card's buttons away once pressed, so it cannot be pressed twice. */
    clearButtons: (chatId, messageId) =>
      call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => null),
  };
};
