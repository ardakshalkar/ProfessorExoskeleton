import assert from "node:assert/strict";
import { test } from "node:test";

import { botApi } from "@ainar/core/src/integrations/telegram-bot.ts";

import { Blocked } from "../src/messenger.ts";
import { incomingOf, readUpdates, telegramMessenger } from "../src/telegram.ts";

const from = { id: 7, first_name: "Анна", is_bot: false };
const message = (text: string, type = "private") => ({ update_id: 1, message: { chat: { id: -5, type }, from, text } });

test("updates become what the app reads", () => {
  assert.deepEqual(incomingOf(message("/start@My_Bot code", "group"), "my_bot"), {
    kind: "text", person: { id: "7", name: "Анна" }, chat: "-5", private: false, text: "/start code",
  });
  assert.equal(incomingOf(message("/start@other_bot code", "group"), "my_bot"), null);
  assert.equal(incomingOf({ update_id: 1, message: { chat: { id: 1, type: "private" }, from, photo: [] } }, "my_bot"), null);
  assert.deepEqual(incomingOf({ update_id: 1, message: { chat: { id: -5, type: "group" }, migrate_to_chat_id: -1005 } }, "my_bot"), {
    kind: "moved", from: "-5", to: "-1005",
  });
});

test("a chat closed to the bot is told apart, and the token is never in an error", async () => {
  const transport = (status: number, body: unknown) => ({ request: async () => ({ status, body: JSON.stringify(body), headers: {} }) as any });
  const at = (status: number, description: string) =>
    telegramMessenger(botApi("SECRET", transport(status, { ok: false, description })), "b").send("1", "x");
  await assert.rejects(at(403, "bot was blocked"), Blocked);
  await assert.rejects(at(400, "bad SECRET"), (error: Error) => !(error instanceof Blocked) && !error.message.includes("SECRET"));
});

test("the offset is kept before an update is handled", async () => {
  const stop = new AbortController();
  const steps: string[] = [];
  let offset = 5;
  await readUpdates({
    api: { updates: async (after) => (steps.push(`read ${after}`), [{ update_id: 5 }, { update_id: 6 }]) },
    offsets: { read: async () => offset, write: async (next) => void (steps.push(`keep ${next}`), (offset = next)) },
    handle: (update) => {
      steps.push(`handle ${update.update_id}`);
      if (update.update_id === 6) stop.abort();
    },
    say: () => {},
    signal: stop.signal,
  });
  assert.deepEqual(steps, ["read 5", "keep 6", "handle 5", "keep 7", "handle 6"]);
});
