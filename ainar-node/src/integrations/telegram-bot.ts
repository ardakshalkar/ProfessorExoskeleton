/**
 * The Bot API, for any program here that talks through a bot: the harness's
 * chat with the professor (TGC, E47) and the teachers' app (APP, E48).
 *
 * The token rides in the URL — the Bot API offers no other place — so every
 * error that leaves this file has it scrubbed out first: `fetch` puts the URL
 * in its messages, and a log line or a pane error carrying the token would
 * hand the bot to whoever reads it.
 *
 * The transport has the shape lms/http.ts has, so tests replay canned answers
 * with its `RecordedTransport`, and nothing here ever reaches Telegram from a
 * test.
 */

import { json, type Response } from "../lms/http.ts";

export interface BotTransport {
  request(
    method: string,
    url: string,
    options: { headers: Record<string, string>; body?: Uint8Array | null },
  ): Promise<Response>;
}

export interface BotButton {
  text: string;
  data: string;
  /** A page to open inside Telegram (a Mini App) instead of a tap: https, private chats only. */
  webApp?: string;
}

/**
 * Plain `fetch`, and nothing else. Not `FetchTransport`: that one notes every
 * contact in `~/.ainar/contacts.json`, a failure with its whole URL — and this
 * URL holds the bot's token. It would also write that file every 25 seconds.
 */
export const plainTransport = (timeout = 60_000): BotTransport => ({
  async request(method, url, { headers, body }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { method, headers, body: (body ?? undefined) as any, signal: controller.signal });
      return { status: response.status, body: await response.text(), headers: {} } as Response;
    } finally {
      clearTimeout(timer);
    }
  },
});

/** Telegram refuses a message over 4096 characters; leave room for "(1/3)". */
export const MAX_TEXT = 4000;

/** `text` cut into pieces Telegram accepts, at line breaks where it can. */
export const pieces = (text: unknown): string[] => {
  const whole = String(text ?? "").trim() || "…";
  if (whole.length <= MAX_TEXT) return [whole];
  const out: string[] = [];
  let rest = whole;
  while (rest.length > MAX_TEXT) {
    let cut = rest.lastIndexOf("\n", MAX_TEXT);
    if (cut < MAX_TEXT / 2) cut = MAX_TEXT;
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1]!)) cut -= 1; // not through the middle of an emoji
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out.map((piece, at) => `${piece}\n(${at + 1}/${out.length})`);
};

export class TelegramError extends Error {
  status: number | null = null;
  retryAfter: number | null = null;
}

/**
 * A bot, by its token. `call(method, params)` posts JSON and returns
 * `result`, or throws a `TelegramError` that never names the token.
 */
export const botApi = (token: string, transport: BotTransport = plainTransport()) => {
  const scrub = (text: unknown): string => String(text ?? "").split(token).join("<token>");
  const call = async (method: string, params: Record<string, unknown> = {}): Promise<any> => {
    let response: Response;
    try {
      response = await transport.request("POST", `https://api.telegram.org/bot${token}/${method}`, {
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: new TextEncoder().encode(JSON.stringify(params)),
      });
    } catch (error) {
      throw new TelegramError(scrub((error as Error)?.message ?? error));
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
    updates: (offset: number, timeout = 25): Promise<any[]> =>
      call("getUpdates", { offset, timeout, allowed_updates: ["message", "callback_query"] }),
    /** Send `text`, split if long; `buttons` (rows of {text, data} or {text, webApp}) go on the last piece. */
    send: async (chatId: number | string, text: unknown, buttons: BotButton[][] | null = null) => {
      const all = pieces(text);
      let last: any = null;
      for (const [at, piece] of all.entries()) {
        const markup =
          buttons && at === all.length - 1
            ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, ...(b.webApp ? { web_app: { url: b.webApp } } : { callback_data: b.data }) }))) } }
            : {};
        last = await call("sendMessage", { chat_id: chatId, text: piece, disable_web_page_preview: true, ...markup });
      }
      return last;
    },
    typing: (chatId: number | string) => call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => null),
    answer: (callbackId: string, text = "") => call("answerCallbackQuery", { callback_query_id: callbackId, text }).catch(() => null),
    /** Take a card's buttons away once pressed, so it cannot be pressed twice. */
    clearButtons: (chatId: number | string, messageId: number) =>
      call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => null),
  };
};

export type BotApi = ReturnType<typeof botApi>;
