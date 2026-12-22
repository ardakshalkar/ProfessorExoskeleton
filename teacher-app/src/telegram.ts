/** Telegram as a `Messenger`, and its updates as `Incoming`. */

import type { BotApi } from "@ainar/core/src/integrations/telegram-bot.ts";

import { Blocked, type Incoming, type Messenger, type Person } from "./messenger.ts";
import { cut } from "./texts.ts";

export const CHANNEL = "telegram";

export const telegramMessenger = (api: BotApi, username: string): Messenger => ({
  channel: CHANNEL,
  send: async (chat, text, buttons) => {
    try {
      await api.send(chat, text, buttons ?? null);
    } catch (error) {
      if ((error as { status?: number }).status === 403) throw new Blocked((error as Error).message);
      throw error;
    }
  },
  typing: async (chat) => {
    await api.typing(chat);
  },
  tapped: async ({ id, chat, message }) => {
    await api.answer(id);
    if (message) await api.clearButtons(chat, Number(message));
  },
  groupLink: async (code) => `https://t.me/${username}?startgroup=${code}`,
  startLink: (code) => `https://t.me/${username}?start=${code}`,
});

const personOf = (from: any): Person => ({
  id: String(from.id),
  name: cut([from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || String(from.id), 100),
});

/** An update as the app reads it, or null for what is not for it. */
export const incomingOf = (update: any, username: string): Incoming | null => {
  const tap = update.callback_query;
  if (tap) {
    if (!tap.message?.chat || typeof tap.data !== "string") return null;
    const chat = String(tap.message.chat.id);
    return {
      kind: "tap",
      person: personOf(tap.from),
      chat,
      private: tap.message.chat.type === "private",
      data: tap.data,
      tap: { id: tap.id, chat, message: String(tap.message.message_id) },
    };
  }
  const message = update.message;
  if (!message?.chat) return null;
  if (message.migrate_to_chat_id) {
    return { kind: "moved", from: String(message.chat.id), to: String(message.migrate_to_chat_id) };
  }
  if (!message.from || message.from.is_bot || typeof message.text !== "string") return null;
  // In a group a command names its bot: `/start@this_bot CODE`. Another bot's is not ours.
  const named = /^(\/\w+)@(\w+)/.exec(message.text);
  if (named && named[2]!.toLowerCase() !== username.toLowerCase()) return null;
  return {
    kind: "text",
    person: personOf(message.from),
    chat: String(message.chat.id),
    private: message.chat.type === "private",
    text: named ? named[1] + message.text.slice(named[0].length) : message.text,
  };
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Read updates until stopped. The offset is kept before an update is handled:
 * one that crashes the program is lost, and not met again on every start.
 */
export const readUpdates = async (deps: {
  api: Pick<BotApi, "updates">;
  offsets: { read(): Promise<number>; write(offset: number): Promise<unknown> };
  handle: (update: any) => void;
  say: (line: string) => void;
  signal: AbortSignal;
}): Promise<void> => {
  let backoff = 2_000;
  while (!deps.signal.aborted) {
    try {
      const updates = await deps.api.updates(await deps.offsets.read());
      backoff = 2_000;
      for (const update of updates ?? []) {
        await deps.offsets.write(update.update_id + 1);
        deps.handle(update);
      }
    } catch (error) {
      const { status, retryAfter, message } = error as { status?: number; retryAfter?: number; message: string };
      deps.say(status === 409 ? "telegram: another program reads this bot's updates" : `telegram: ${message}`);
      await sleep(retryAfter ? retryAfter * 1000 : backoff, deps.signal);
      backoff = Math.min(backoff * 2, 60_000);
    }
  }
};
