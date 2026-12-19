/**
 * POL-5: which messages the harness reads as the professor's word from chat
 * (server/words.js).
 */

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { ainarHome } from "@ainar/core/src/press.ts";

mkdirSync(ainarHome(), { recursive: true });
const SCRATCH = mkdtempSync(join(ainarHome(), "test-words-"));
process.env.AINAR_PRESS_DIR = join(SCRATCH, "press");
process.env.AINAR_WORDS_DIR = join(SCRATCH, "words");
process.on("exit", () => rmSync(SCRATCH, { recursive: true, force: true }));

const { currentGrant, recordIndex } = await import("@ainar/core/src/word.ts");
const { createWords } = await import("../server/words.js");

const ROOT = resolve("/courses/ai");
const records = () => ({ runs: ["RUN-1"], index: recordIndex([{ assessment_id: "ASSESSMENT-03", title: "Homework 3" }]) });

const setup = () => {
  const skip = new Set();
  const words = createWords({ rootOf: (id) => (id.startsWith("lost") ? null : ROOT), isRoot: (id) => !id.startsWith("child"), skip, records });
  const say = (sessionId, text, source = { kind: "user" }, id = `m-${Math.random()}`) =>
    words.onSessionEvent({ id: sessionId }, { type: "user/message", data: { id, role: "user", content: [{ type: "text", text }], source } });
  const granted = (sessionId) => !("why" in currentGrant(sessionId));
  return { words, skip, say, granted };
};

const ORDER = "Отправь оценки по HW3 в Canvas";

test("the professor's message in a root session grants; its turn's end takes it away", () => {
  const { words, say, granted } = setup();
  say("root-1", ORDER);
  assert.equal(granted("root-1"), true);
  words.onSessionEvent({ id: "root-1" }, { type: "turn/end", data: {} });
  assert.equal(granted("root-1"), false);
});

test("a subagent's prompt, a plugin's message and a session outside a course grant nothing", () => {
  const { say, granted } = setup();
  say("child-1", ORDER);
  assert.equal(granted("child-1"), false);
  say("root-2", ORDER, { kind: "plugin", plugin: "professor-pane", form: "notice", summary: "x" });
  assert.equal(granted("root-2"), false);
  say("lost-1", ORDER);
  assert.equal(granted("lost-1"), false);
});

test("text the harness made — a Telegram relay — grants nothing, and ends the last grant", () => {
  const { skip, say, granted } = setup();
  say("root-3", ORDER);
  assert.equal(granted("root-3"), true);
  skip.add("from-telegram");
  say("root-3", ORDER, { kind: "user" }, "from-telegram");
  assert.equal(granted("root-3"), false);
  assert.equal(skip.has("from-telegram"), false, "read once and forgotten");
});

test("a command run on a grant is noted in the ledger by the harness, which can write it", async () => {
  const { readFileSync } = await import("node:fs");
  const { wordUsedLine } = await import("@ainar/core/src/word.ts");
  const { words } = setup();
  const line = wordUsedLine({ event: "used", via: "grant", command: "lms push --confirm", message: "m-1" });
  words.onSessionEvent({ id: "root-4" }, { type: "tool/result", data: { message: { content: [{ type: "text", text: `ok\n${line}\n` }] } } });
  const ledger = readFileSync(join(process.env.AINAR_WORDS_DIR, "ledger.jsonl"), "utf-8");
  assert.match(ledger, /"noted_by":"harness"/);
  assert.match(ledger, /"session":"root-4"/);
});
