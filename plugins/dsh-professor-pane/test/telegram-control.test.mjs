/**
 * TGC (E47): the professor's chat with the harness over Telegram.
 * A fake bot and fake sessions; nothing reaches Telegram or a course.
 *
 *     node --test test/telegram-control.test.mjs
 */

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { RecordedTransport } from "@ainar/core/src/lms/http.ts";
import { wordRequestLine } from "@ainar/core/src/press.ts";

import { botApi, MAX_TEXT, pieces } from "../server/telegram/api.js";
import { createControl } from "../server/telegram/control.js";
import { newPairingCode, ownerStore, pairing, SHARED } from "../server/telegram/state.js";

const OWNER = { id: 111, first_name: "Ardak" };
const STRANGER = { id: 999, first_name: "Someone" };

const fakeApi = () => {
  const sent = [];
  return {
    sent,
    send: async (chatId, text, buttons = null) => {
      sent.push({ chatId, text, buttons });
      return { message_id: sent.length };
    },
    typing: async () => null,
    answer: async () => null,
    clearButtons: async () => null,
  };
};

const fakeAgent = (id, title, time = 1) => {
  const agent = {
    id,
    status: "idle",
    inbox: [],
    cancelled: null,
    session: { id, events: [{ type: "session/title", seq: 1, time, data: { title } }] },
    followup(message) {
      agent.inbox.push(message);
    },
    cancel(cause, options) {
      agent.cancelled = { cause, options };
    },
  };
  return agent;
};

const say = (from, text, type = "private") => ({ message: { chat: { id: from.id, type }, from, text } });

let made = 0;
const setup = (agentList) => {
  const api = fakeApi();
  const owner = ownerStore(mkdtempSync(join(tmpdir(), "tgc-")));
  const control = createControl({
    api,
    owner,
    pairing,
    agents: () => agentList,
    placeOf: () => "AI Course",
    userMessage: (text) => ({ id: `m-${(made += 1)}`, role: "user", content: [{ type: "text", text }], source: { kind: "user" } }),
  });
  return { api, owner, control };
};

test("the bot is linked by the pane's code, once, and then answers only that account", async () => {
  const agent = fakeAgent("s-1", "Week 5");
  const { api, owner, control } = setup([agent]);

  // Before linking, nobody is answered — not even with "who are you".
  await control.handleUpdate(say(OWNER, "hello"));
  assert.equal(api.sent.length, 0);
  assert.equal(agent.inbox.length, 0);

  const { code } = newPairingCode();
  await control.handleUpdate(say(STRANGER, "/start wrong-code"));
  assert.equal(api.sent.length, 0, "a wrong code gets silence");
  await control.handleUpdate(say(OWNER, `/start ${code}`));
  assert.equal(owner.read().id, OWNER.id);
  assert.match(api.sent.at(-1).text, /отвечает только вам/);

  // The code is spent: the stranger cannot use it after.
  await control.handleUpdate(say(STRANGER, `/start ${code}`));
  assert.equal(owner.read().id, OWNER.id);

  const before = api.sent.length;
  await control.handleUpdate(say(STRANGER, "grade everyone 100"));
  await control.handleUpdate({ message: { chat: { id: -100, type: "group" }, from: OWNER, text: "from a group" } });
  assert.equal(api.sent.length, before, "a stranger and a group get nothing");
  assert.equal(agent.inbox.length, 0, "and nothing reaches the session");
});

test("an expired code links nothing", () => {
  const { code } = newPairingCode(Date.now() - 11 * 60_000);
  assert.equal(pairing.take(code), false);
  assert.equal(SHARED.pairing, null);
});

test("a message goes to the session as the professor's turn, and its last answer comes back", async () => {
  const agent = fakeAgent("s-1", "Week 5");
  const { api, owner, control } = setup([agent]);
  owner.write({ id: OWNER.id, name: "Ardak" });

  await control.handleUpdate(say(OWNER, "/prepare-lesson week 5"));
  assert.equal(agent.inbox.length, 1, "a skill is text for the session, not a bot command");
  assert.deepEqual(agent.inbox[0].source, { kind: "user" });
  assert.equal(agent.inbox[0].content[0].text, "/prepare-lesson week 5");

  assert.match(api.sent.at(-1).text, /→ «Week 5 · AI Course»/, "the first message names where it went");
  const sent = api.sent.length;
  await control.onSessionEvent(agent.session, { type: "turn/start", data: { turn: 1 } });
  await control.onSessionEvent(agent.session, { type: "user/message", data: agent.inbox[0] });
  await control.onSessionEvent(agent.session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "Draft ready." }] } } });
  await control.onSessionEvent(agent.session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "Week 5 brief: …" }] } } });
  await control.onSessionEvent(agent.session, { type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } });
  assert.equal(api.sent.length, sent + 1);
  assert.equal(api.sent.at(-1).text, "Week 5 brief: …");

  // A turn the professor started in the window is not echoed to Telegram.
  await control.onSessionEvent(agent.session, { type: "turn/start", data: { turn: 2 } });
  await control.onSessionEvent(agent.session, { type: "user/message", data: { id: "typed", content: [] } });
  await control.onSessionEvent(agent.session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "typed in DSH" }] } } });
  await control.onSessionEvent(agent.session, { type: "turn/end", data: { turn: 2, reason: { kind: "completed" } } });
  assert.equal(api.sent.length, sent + 1);
});

test("a message queued behind a running turn is answered by its own turn, not the one running", async () => {
  const agent = fakeAgent("s-3", "Busy");
  const { api, owner, control } = setup([agent]);
  owner.write({ id: OWNER.id, name: "Ardak" });
  // A turn typed in DSH is running when the Telegram message arrives.
  await control.onSessionEvent(agent.session, { type: "turn/start", data: { turn: 1 } });
  await control.onSessionEvent(agent.session, { type: "user/message", data: { id: "typed", content: [] } });
  agent.status = "running";
  await control.handleUpdate(say(OWNER, "and the quiz?"));
  assert.match(api.sent.at(-1).text, /в очереди/);
  const sent = api.sent.length;
  await control.onSessionEvent(agent.session, { type: "assistant/message", data: { message: { content: [{ type: "text", text: "DSH answer" }] } } });
  await control.onSessionEvent(agent.session, { type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } });
  assert.equal(api.sent.length, sent, "the running turn's answer is not sent to Telegram");

  await control.onSessionEvent(agent.session, { type: "turn/start", data: { turn: 2 } });
  await control.onSessionEvent(agent.session, { type: "user/message", data: agent.inbox[0] });
  await control.onSessionEvent(agent.session, { type: "turn/end", data: { turn: 2, reason: { kind: "completed" } } });
  assert.equal(api.sent.length, sent + 1);
  assert.match(api.sent.at(-1).text, /ничего не написал/, "not the earlier turn's text");
});

test("a waiting session says so, once per approval, whichever window started it", async () => {
  const agent = fakeAgent("s-2", "Grading");
  const { api, owner, control } = setup([agent]);
  owner.write({ id: OWNER.id, name: "Ardak" });
  const asked = { type: "approval/asked", data: { id: "a-1", toolName: "bash", reason: "write outside the workspace" } };
  await control.onSessionEvent(agent.session, asked);
  await control.onSessionEvent(agent.session, asked);
  assert.equal(api.sent.length, 1);
  assert.match(api.sent[0].text, /«Grading» ждёт вашего одобрения/);
  assert.match(api.sent[0].text, /только в окне DSH/);

  await control.onSessionEvent(agent.session, {
    type: "tool/call",
    data: { name: "ask_user_question", arguments: JSON.stringify({ questions: [{ question: "Which week?" }] }) },
  });
  assert.match(api.sent.at(-1).text, /Which week\?/);
});

test("sessions are picked by a card whose buttons carry no session id; /stop keeps the queue", async () => {
  const older = fakeAgent("s-old", "Old", 1);
  const newer = fakeAgent("s-new", "New", 5);
  const { api, owner, control } = setup([older, newer]);
  owner.write({ id: OWNER.id, name: "Ardak" });

  assert.equal(control.current().id, "s-new", "the most recently active by default");
  await control.handleUpdate(say(OWNER, "/sessions"));
  const card = api.sent.at(-1);
  const pick = card.buttons.flat().find((button) => button.text.includes("Old"));
  assert.ok(!pick.data.includes("s-old"), "callback data is a nonce, not the id");
  await control.handleUpdate({ callback_query: { id: "q", from: STRANGER, data: pick.data, message: { chat: { id: 1 }, message_id: 1 } } });
  assert.equal(control.current().id, "s-new", "a stranger's press does nothing");
  await control.handleUpdate({ callback_query: { id: "q", from: OWNER, data: pick.data, message: { chat: { id: OWNER.id }, message_id: 1 } } });
  assert.equal(control.current().id, "s-old");

  older.status = "running";
  await control.handleUpdate(say(OWNER, "/stop"));
  assert.deepEqual(older.cancelled.options, { keepInbox: true });
});

test("the bot api splits long text and never lets the token into an error", async () => {
  assert.equal(pieces("short").length, 1);
  const long = pieces("line\n".repeat(2000));
  assert.ok(long.length > 1 && long.every((piece) => piece.length <= MAX_TEXT + 20));

  const token = "123456:SECRET-TOKEN";
  const transport = new RecordedTransport({ [`POST /bot${token}/sendMessage`]: { status: 403, body: JSON.stringify({ ok: false, description: `bot${token} was blocked` }) } });
  await assert.rejects(botApi(token, transport).send(1, "hi"), (error) => !error.message.includes("SECRET") && /<token>/.test(error.message));
});

// ---------------------------------------------------------------- TGC-4 cards


const DECIDE = ["grade", "decide", "CSS-4008-2026-FALL", "--assessment", "ASSESSMENT-01", "--decisions", '[{"student":"STUDENT-A","item":"ITEM-1","score":2}]'];

const withCards = (agentList, plans = {}) => {
  const ran = [];
  const api = fakeApi();
  const owner = ownerStore(mkdtempSync(join(tmpdir(), "tgc-")));
  owner.write({ id: OWNER.id, name: "Ardak" });
  let clock = 1_000_000;
  const control = createControl({
    api,
    owner,
    pairing,
    agents: () => agentList,
    placeOf: () => "AI Course",
    userMessage: (text) => ({ id: `m-${(made += 1)}`, role: "user", content: [{ type: "text", text }], source: { kind: "user" } }),
    rootOf: (id) => (id === "lost" ? null : "/w"),
    run: async (argv, root, { press }) => {
      ran.push({ argv, root, press });
      return { ok: true, output: plans.output ?? (press ? "decided 1" : "would push 3 grades") };
    },
    now: () => clock,
  });
  return { api, control, ran, tick: (ms) => (clock += ms), plans };
};

const refused = (agent, argv, callId = "c-1") => ({
  type: "tool/result",
  seq: 7,
  data: {
    message: {
      content: [{ type: "tool-result", toolCallId: callId, content: [{ type: "text", text: `exit 3\nainar grade decide … runs only on the professor's word.\n${wordRequestLine([...argv, "--root", "/somewhere/else"])}` }] }],
    },
  },
});

const buttonsOf = (api) => api.sent.at(-1).buttons.flat();
const tap = (control, from, data) => control.handleUpdate({ callback_query: { id: "q", from, data, message: { chat: { id: from.id }, message_id: 5 } } });

test("a command the CLI refused comes as a card, and the professor's tap runs it as a press", async () => {
  const agent = fakeAgent("s-1", "Grading");
  const { api, control, ran } = withCards([agent]);
  await control.onSessionEvent(agent.session, refused(agent, DECIDE));
  const card = api.sent.at(-1);
  assert.match(card.text, /просит ваше слово: Decide or change a mark/);
  assert.match(card.text, /STUDENT-A · ITEM-1: 2/);
  assert.doesNotMatch(card.text, /somewhere/, "the request's --root is not shown or used");
  const [confirm] = buttonsOf(api);
  assert.ok(!confirm.data.includes("grade"), "the button carries a nonce, not the command");

  // Read twice (a replayed feed), still one card.
  await control.onSessionEvent(agent.session, refused(agent, DECIDE));
  assert.equal(api.sent.filter((m) => /просит ваше слово/.test(m.text)).length, 1);

  await tap(control, STRANGER, confirm.data);
  assert.equal(ran.length, 0, "a stranger's tap runs nothing");

  await tap(control, OWNER, confirm.data);
  assert.deepEqual(ran.at(-1), { argv: DECIDE, root: "/w", press: true });
  assert.match(api.sent.at(-1).text, /Выполнено/);
  assert.match(agent.inbox.at(-1).content[0].text, /Профессор подтвердил в Telegram/, "the session is told");

  await tap(control, OWNER, confirm.data);
  assert.equal(ran.filter((r) => r.press).length, 1, "a card is spent by its first tap");
  assert.match(api.sent.at(-1).text, /не действует/);
});

test("decline runs nothing and tells the session; an expired card runs nothing", async () => {
  const agent = fakeAgent("s-1", "Grading");
  const { api, control, ran, tick } = withCards([agent]);
  await control.onSessionEvent(agent.session, refused(agent, DECIDE, "c-1"));
  await tap(control, OWNER, buttonsOf(api)[1].data);
  assert.equal(ran.length, 0);
  assert.match(agent.inbox.at(-1).content[0].text, /Профессор отклонил/);

  await control.onSessionEvent(agent.session, refused(agent, DECIDE, "c-2"));
  tick(31 * 60_000);
  await tap(control, OWNER, buttonsOf(api)[0].data);
  assert.equal(ran.length, 0);
});

test("a plan that changed before the tap runs nothing and is shown again", async () => {
  const agent = fakeAgent("s-1", "Push");
  const push = ["lms", "push", "CSS-4008-2026-FALL", "--assessment", "ASSESSMENT-01", "--target", "canvas-api", "--confirm"];
  const { api, control, ran, plans } = withCards([agent]);
  await control.onSessionEvent(agent.session, refused(agent, push));
  assert.deepEqual(ran[0], { argv: push.filter((w) => w !== "--confirm"), root: "/w", press: false }, "the plan is the command without --confirm");
  assert.match(api.sent.at(-1).text, /would push 3 grades/);
  plans.output = "would push 4 grades";
  await tap(control, OWNER, buttonsOf(api)[0].data);
  assert.equal(ran.filter((r) => r.press).length, 0);
  assert.match(api.sent.at(-1).text, /План изменился/);
  assert.match(api.sent.at(-1).text, /would push 4 grades/);
});

test("only the policy's word-level commands become cards", async () => {
  const agent = fakeAgent("s-1", "Any");
  const { api, control } = withCards([agent]);
  const before = api.sent.length;
  await control.onSessionEvent(agent.session, refused(agent, ["validate", "CSS-4008"], "c-9"));
  await control.onSessionEvent(agent.session, refused(agent, ["lms", "push", "R", "--target", "canvas-api"], "c-10"));
  assert.equal(api.sent.length, before, "a read, and a push without --confirm, are not the professor's word");
});
