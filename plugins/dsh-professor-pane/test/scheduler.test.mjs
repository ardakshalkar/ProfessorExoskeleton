/**
 * POL-9 (the harness's schedule), POL-6 (standing orders) and POL-7 ("What I
 * did"), as the harness acts on them. A course in memory, a fake CLI and a
 * fake Telegram; nothing is sent anywhere.
 *
 *     node --test test/scheduler.test.mjs
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { didOf } from "@ainar/core/src/did.ts";
import { giveOrder } from "@ainar/core/src/orders.ts";
import { ainarHome } from "@ainar/core/src/press.ts";

import { undoArgv } from "../server/assistant.js";
import { createScheduler, triggerState } from "../server/scheduler.js";
import { createControl } from "../server/telegram/control.js";
import { ownerStore, pairing } from "../server/telegram/state.js";

const RUN = "CSS-4008-2026-FALL";
const HOUR = 3_600_000;
const DUE = "2026-09-10T23:59:00+05:00";
const due = Date.parse(DUE);

const bundle = (assessments) => ({
  course: { course_id: "CSS-4008", title: "AI Course" },
  outcomes: [],
  concepts: [],
  concept_edges: [],
  capabilities: [],
  modules: [],
  users: [],
  versions: [{ course_version_id: RUN, course_id: "CSS-4008", term: "2026-FALL", start_date: "2026-09-01", end_date: "2026-10-12", instructors: [], timezone: "Asia/Almaty" }],
  enrollments: [],
  activities: [],
  documents: [],
  resources: [],
  assessments: assessments.map((extra) => ({ course_version_id: RUN, maximum_score: 10, outcomes: [], type: "assignment", ...extra })),
  rubrics: [],
  items: [],
  item_models: [],
  submissions: [],
  responses: [],
  evaluations: [],
  decisions: [],
  evidence: [],
  concept_states: [],
  signals: [],
  interventions: [],
  action_items: [],
});

/** Fresh ~/.ainar folders for one test, and a scheduler over `course` at `at`. */
const setup = (course, at, cli = { ok: true, output: "sent message 4242 to -100123" }) => {
  const home = join(ainarHome(), `test-schedule-${randomBytes(4).toString("hex")}`);
  for (const [name, sub] of [["AINAR_TRIGGERS_DIR", "triggers"], ["AINAR_ORDERS_DIR", "orders"], ["AINAR_DID_DIR", "did"]]) {
    process.env[name] = join(home, sub);
  }
  const ran = [];
  const told = { notes: [], commands: [], prompts: [] };
  let now = at;
  const scheduler = createScheduler({
    roots: () => ["ROOT"],
    runsOf: () => [{ root: "ROOT", bundle: course, run: course.versions[0], courseTitle: "AI Course" }],
    run: async (argv) => {
      ran.push(argv);
      return cli;
    },
    telegram: {
      notify: async (text) => told.notes.push(text),
      offerCommand: async (offer) => told.commands.push(offer),
      offerPrompt: async (offer) => told.prompts.push(offer),
    },
    now: () => now,
  });
  return {
    scheduler,
    ran,
    told,
    later: (ms) => (now += ms),
    done: () => {
      rmSync(home, { recursive: true, force: true });
      for (const name of ["AINAR_TRIGGERS_DIR", "AINAR_ORDERS_DIR", "AINAR_DID_DIR"]) delete process.env[name];
    },
  };
};

test("under a standing order the harness sends the reminder from the professor's template, once, and notes it with Undo", async () => {
  const course = bundle([{ assessment_id: "HW-1", title: "Homework 1", due_at: DUE }]);
  const t = setup(course, due - 47 * HOUR);
  try {
    giveOrder({ action: "reminder.deadline", run: RUN, template: "Срок «{title}»: {due}, осталось {hours} ч.", hours: [48, 24], until: "2026-10-12" });
    await t.scheduler.tick();
    assert.equal(t.ran.length, 1);
    const argv = t.ran[0];
    assert.deepEqual(argv.slice(0, 4), ["publish", "telegram", RUN, "--message"]);
    assert.equal(argv.at(-1), "--confirm");
    assert.match(argv[4], /^Срок «Homework 1»: .*10 сентября.*23:59, осталось 48 ч\.$/);
    const [line] = didOf(RUN);
    assert.equal(line.action, "reminder.deadline");
    assert.ok(line.by.order);
    assert.deepEqual(line.undo.argv, ["publish", "telegram", RUN, "--delete", "4242", "--confirm"]);
    assert.match(t.told.notes[0], /По вашему поручению/);
    assert.equal(triggerState(RUN).sent[`reminder:HW-1:48h:${due}`], "4242");

    // The next tick, and a restart: nothing twice.
    await t.scheduler.tick();
    assert.equal(t.ran.length, 1);
    // A day on, the 24-hour one.
    t.later(24 * HOUR);
    await t.scheduler.tick();
    assert.equal(t.ran.length, 2);
    assert.match(t.ran[1][4], /осталось 24 ч/);
  } finally {
    t.done();
  }
});

test("without an order a reminder is a card for the professor, and nothing is sent", async () => {
  const course = bundle([{ assessment_id: "HW-1", title: "Homework 1", due_at: DUE }]);
  const t = setup(course, due - 47 * HOUR);
  try {
    await t.scheduler.tick();
    assert.equal(t.ran.length, 0, "nothing reaches students without their word");
    assert.equal(t.told.commands.length, 1);
    const offer = t.told.commands[0];
    assert.equal(offer.argv.at(-1), "--confirm");
    assert.match(offer.argv[4], /Напоминание: срок сдачи «Homework 1»/);
    assert.equal(didOf(RUN).length, 0);
    // Their Confirm notes it as sent.
    await offer.onDone({ ok: true, output: "sent message 7 to -100" });
    assert.equal(triggerState(RUN).sent[`reminder:HW-1:48h:${due}`], "7");
  } finally {
    t.done();
  }
});

test("a harness that was off sends only the reminder that still stands, and none after the deadline", async () => {
  const course = bundle([{ assessment_id: "HW-1", title: "Homework 1", due_at: DUE }]);
  const t = setup(course, due - 10 * HOUR);
  try {
    giveOrder({ action: "reminder.deadline", run: RUN, template: "{title} {hours}", hours: [48, 24], until: "2026-10-12" });
    await t.scheduler.tick();
    assert.deepEqual(t.ran.map((argv) => argv[4]), ["Homework 1 24"]);
  } finally {
    t.done();
  }
  const late = setup(course, due + HOUR);
  try {
    giveOrder({ action: "reminder.deadline", run: RUN, template: "{title} {hours}", hours: [48, 24], until: "2026-10-12" });
    await late.scheduler.tick();
    assert.equal(late.ran.length, 0);
  } finally {
    late.done();
  }
});

test("an order for 24 hours only leaves the 48-hour reminder to the professor", async () => {
  const course = bundle([{ assessment_id: "HW-1", title: "Homework 1", due_at: DUE }]);
  const t = setup(course, due - 47 * HOUR);
  try {
    giveOrder({ action: "reminder.deadline", run: RUN, template: "{title}", hours: [24], until: "2026-10-12" });
    await t.scheduler.tick();
    assert.equal(t.ran.length, 0);
    assert.equal(t.told.commands.length, 1);
  } finally {
    t.done();
  }
});

test("the assistant's work is only proposed: a prompt for the professor to start, nothing run", async () => {
  const closes = Date.parse("2026-09-12T23:59:00+05:00");
  const course = bundle([{ assessment_id: "HW-1", title: "Homework 1", due_at: DUE, closes_at: "2026-09-12T23:59:00+05:00" }]);
  const t = setup(course, closes + HOUR);
  try {
    await t.scheduler.tick();
    assert.equal(t.ran.length, 0);
    const prompts = t.told.prompts.map((offer) => offer.prompt);
    assert.ok(prompts.includes(`/grade-batch HW-1 ${RUN}`));
    assert.ok(prompts.some((prompt) => /defend/.test(prompt)));
  } finally {
    t.done();
  }
});

test("Telegram's Prepare puts the prompt into the course's open session as a harness-made message, and only there", async () => {
  const sent = [];
  const api = { send: async (chatId, text, buttons) => sent.push({ chatId, text, buttons }), typing: async () => null, answer: async () => null, clearButtons: async () => null };
  const owner = ownerStore(mkdtempSync(join(tmpdir(), "sched-")));
  owner.write({ id: 111, name: "Ardak" });
  const inbox = [];
  const agent = { id: "s-1", status: "idle", session: { id: "s-1", events: [] }, followup: (message) => inbox.push(message) };
  const made = [];
  const control = createControl({
    api,
    owner,
    pairing,
    agents: () => [agent],
    placeOf: () => "AI Course",
    rootOf: (id) => (id === "s-1" ? "ROOT-A" : null),
    userMessage: (text) => {
      const message = { id: `m-${made.length + 1}`, content: [{ type: "text", text }], source: { kind: "user" } };
      made.push(message.id);
      return message;
    },
  });
  await control.offerPrompt({ root: "ROOT-B", run: RUN, title: "Week 6 has no slides yet", detail: "", prompt: "/make-materials week 6" });
  let nonce = sent.at(-1).buttons[0][0].data.slice(3);
  await control.handleUpdate({ callback_query: { id: "q", from: { id: 111 }, data: `go:${nonce}`, message: { chat: { id: 111 }, message_id: 1 } } });
  assert.equal(inbox.length, 0, "another course's session is not this course's");
  assert.match(sent.at(-1).text, /Нет открытой сессии этого курса/);

  await control.offerPrompt({ root: "ROOT-A", run: RUN, title: "Week 6 has no slides yet", detail: "", prompt: "/make-materials week 6" });
  nonce = sent.at(-1).buttons[0][0].data.slice(3);
  await control.handleUpdate({ callback_query: { id: "q", from: { id: 111 }, data: `go:${nonce}`, message: { chat: { id: 111 }, message_id: 2 } } });
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].content[0].text, "/make-materials week 6");
  assert.deepEqual(made, [inbox[0].id], "made by the harness (userMessage), so POL-5 does not read it as the professor's order");

  // Spent: a second tap does nothing.
  await control.handleUpdate({ callback_query: { id: "q", from: { id: 111 }, data: `go:${nonce}`, message: { chat: { id: 111 }, message_id: 2 } } });
  assert.equal(inbox.length, 1);
});

test("Undo runs only the one inverse, rebuilt from the message id: a forged line cannot carry another command into a press", () => {
  const line = (argv) => ({ undo: { argv, label: "Delete the message" } });
  assert.deepEqual(undoArgv(RUN, line(["publish", "telegram", RUN, "--delete", "42", "--confirm"])), ["publish", "telegram", RUN, "--delete", "42", "--confirm"]);
  assert.equal(undoArgv(RUN, line(["lms", "push", RUN, "--target", "canvas-api", "--confirm"])), null);
  assert.equal(undoArgv(RUN, line(["publish", "telegram", "OTHER-RUN", "--delete", "42", "--confirm"])), null, "another run");
  assert.equal(undoArgv(RUN, line(["publish", "telegram", RUN, "--delete", "42; rm", "--confirm"])), null);
  assert.equal(undoArgv(RUN, line(["publish", "telegram", RUN, "--message", "hi", "--confirm"])), null);
});
