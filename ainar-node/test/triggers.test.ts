/**
 * POL-9 triggers, POL-6 standing orders and POL-7 "What I did", in the core.
 *
 * The harness half (the scheduler acting on these) is tested in
 * plugins/dsh-professor-pane/test/scheduler.test.mjs.
 */

import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { CourseBundle } from "../src/bundle.ts";
import { didById, didOf, noteDid, noteUndone } from "../src/did.ts";
import { giveOrder, listOrders, revokeOrder, standingOrder } from "../src/orders.ts";
import { ainarHome } from "../src/press.ts";
import { DEFAULT_REMINDER_TEMPLATE, reminderText, standingTriggers, triggersOf } from "../src/triggers.ts";

const RUN = "CSS-4008-2026-FALL";
const HOUR = 3_600_000;
const DUE = "2026-09-10T23:59:00+05:00";

const assessment = (id: string, extra: object) => ({
  assessment_id: id,
  course_version_id: RUN,
  title: id,
  type: "assignment",
  maximum_score: 10,
  outcomes: [],
  ...extra,
});

const fixture = (assessments: object[], extra: Record<string, unknown> = {}): CourseBundle =>
  ({
    course: { course_id: "CSS-4008", title: "Test", language: "en" },
    outcomes: [],
    concepts: [],
    concept_edges: [],
    capabilities: [],
    modules: [
      { module_id: "M-1", course_id: "CSS-4008", week: 1, title: "Intro", concepts: [], outcomes: [] },
      { module_id: "M-2", course_id: "CSS-4008", week: 2, title: "Search", concepts: [], outcomes: [] },
    ],
    users: [],
    versions: [
      {
        course_version_id: RUN,
        course_id: "CSS-4008",
        term: "2026-FALL",
        start_date: "2026-09-01",
        end_date: "2026-10-12",
        instructors: [],
        status: "running",
        timezone: "Asia/Almaty",
      },
    ],
    enrollments: [],
    activities: [
      {
        activity_id: "ACT-2",
        course_version_id: RUN,
        module_id: "M-2",
        type: "lecture",
        title: "Lecture 2",
        scheduled_at: "2026-09-09T10:00:00+05:00",
        outcomes: [],
        concepts: [],
        resources: [],
      },
    ],
    documents: [],
    resources: [],
    assessments,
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
    ...extra,
  }) as unknown as CourseBundle;

const due = Date.parse(DUE);
const keys = (bundle: CourseBundle, at: number) => standingTriggers(bundle, RUN, at).map((trigger) => trigger.key).sort();

test("a reminder stands 48 h and then 24 h before the deadline, and never after it", () => {
  const bundle = fixture([assessment("HW-1", { due_at: DUE })]);
  const reminders = (at: number) => keys(bundle, at).filter((key) => key.startsWith("reminder:"));
  assert.deepEqual(reminders(due - 49 * HOUR), []);
  assert.deepEqual(reminders(due - 47 * HOUR), [`reminder:HW-1:48h:${due}`]);
  // The 48-hour window ends where the 24-hour one begins: a harness that was
  // off for both sends only the later one.
  assert.deepEqual(reminders(due - 23 * HOUR), [`reminder:HW-1:24h:${due}`]);
  assert.deepEqual(reminders(due + HOUR), []);
});

test("a moved deadline is reminded of again: the deadline is in the key", () => {
  const moved = "2026-09-17T23:59:00+05:00";
  const before = triggersOf(fixture([assessment("HW-1", { due_at: DUE })]), RUN, due).find((trigger) => trigger.hours === 24)!;
  const after = triggersOf(fixture([assessment("HW-1", { due_at: moved })]), RUN, due).find((trigger) => trigger.hours === 24)!;
  assert.notEqual(before.key, after.key);
});

test("students are reminded only of an accepted assessment", () => {
  const bundle = fixture([assessment("HW-1", { due_at: DUE, approval: "draft" })]);
  assert.deepEqual(
    keys(bundle, due - 23 * HOUR).filter((key) => key.startsWith("reminder:")),
    [],
  );
});

test("after hand-ins close: a proposal to pull and suggest marks, and for homework the defence sample", () => {
  const bundle = fixture([
    assessment("HW-1", { due_at: DUE, closes_at: "2026-09-12T23:59:00+05:00" }),
    assessment("QZ-1", { type: "quiz", due_at: DUE }),
  ]);
  const closes = Date.parse("2026-09-12T23:59:00+05:00");
  // Due, but not closed: late hand-ins still come.
  assert.ok(!keys(bundle, due + HOUR).includes("after_deadline:HW-1"));
  assert.ok(keys(bundle, due + HOUR).includes("after_deadline:QZ-1"));
  const after = keys(bundle, closes + HOUR);
  assert.ok(after.includes("after_deadline:HW-1"));
  assert.ok(after.includes("defence_sample:HW-1"));
  assert.ok(!after.includes("defence_sample:QZ-1"), "a quiz is not defended");
  // Offered for a week, then gone.
  assert.ok(!keys(bundle, closes + 8 * 24 * HOUR).includes("after_deadline:HW-1"));
  const proposal = standingTriggers(bundle, RUN, closes + HOUR).find((trigger) => trigger.key === "after_deadline:HW-1")!;
  assert.equal(proposal.prompt, `/grade-batch HW-1 ${RUN}`);
});

test("an assessment with no questions is proposed 14 days before it opens; one with questions is not", () => {
  const opens = "2026-09-20T09:00:00+05:00";
  const at = Date.parse(opens) - 13 * 24 * HOUR;
  const bare = fixture([assessment("QZ-2", { type: "quiz", opens_at: opens, due_at: "2026-09-21T09:00:00+05:00" })]);
  assert.ok(keys(bare, at).includes("assessment_draft:QZ-2"));
  assert.ok(!keys(bare, Date.parse(opens) - 15 * 24 * HOUR).includes("assessment_draft:QZ-2"));
  const written = fixture([assessment("QZ-2", { type: "quiz", opens_at: opens })], {
    items: [{ item_id: "IT-1", assessment_id: "QZ-2" }],
  });
  assert.ok(!keys(written, at).includes("assessment_draft:QZ-2"));
  // A project is often a brief and no questions: a brief is enough.
  const brief = fixture([assessment("PRJ-1", { type: "project", opens_at: opens, instructions_document_id: "DOC-BRIEF" })]);
  assert.ok(!keys(brief, at).includes("assessment_draft:PRJ-1"));
});

test("a week with meetings and no slides is proposed from 7 days before it starts, in the run's timezone", () => {
  const bundle = fixture([]);
  // Week 2 starts 2026-09-08 at midnight in Almaty (UTC+5): 2026-09-07T19:00Z.
  const starts = Date.parse("2026-09-07T19:00:00Z");
  const trigger = triggersOf(bundle, RUN, starts).find((candidate) => candidate.key === "materials:WEEK-2")!;
  assert.equal(trigger.at, starts - 7 * 24 * HOUR);
  assert.equal(trigger.until, starts);
  assert.equal(trigger.prompt, `/make-materials week 2 ${RUN}`);
  assert.ok(!keys(bundle, starts - 7 * 24 * HOUR - 1).includes("materials:WEEK-2"));
  assert.ok(keys(bundle, starts - HOUR).includes("materials:WEEK-2"));
});

test("a reminder is the professor's template filled in, with the deadline in the run's timezone", () => {
  const text = reminderText(DEFAULT_REMINDER_TEMPLATE, { title: "HW 1", due: DUE, hours: 24, course: "AI" }, "Asia/Almaty");
  assert.match(text, /«HW 1»/);
  assert.match(text, /10 сентября/);
  assert.match(text, /23:59/);
  assert.match(text, /24 ч/);
  // 23:59 in Almaty is the 10th, not the UTC 11th — and not 18:59.
  const english = reminderText("{title} is due {due}", { title: "HW 1", due: "2026-09-10T20:30:00Z", hours: 24, course: "AI" }, "Asia/Almaty");
  assert.match(english, /11 September/);
  assert.match(english, /01:30/);
  assert.throws(() => reminderText("{tilte} due {due}", { title: "x", due: DUE, hours: 24, course: "AI" }, "Asia/Almaty"), /\{tilte\}/);
});

const scratchHome = (name: string) => {
  const dir = join(ainarHome(), `test-${name}-${randomBytes(4).toString("hex")}`);
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
};

test("a standing order stands for its run and action until its day, one at a time, and is revoked by id", () => {
  const home = scratchHome("orders");
  process.env.AINAR_ORDERS_DIR = home.dir;
  try {
    const first = giveOrder({ action: "reminder.deadline", run: RUN, template: "A {title}", hours: [48, 24], until: "2026-12-31" });
    assert.equal(standingOrder("reminder.deadline", RUN, "2026-12-31")?.id, first.id);
    assert.equal(standingOrder("reminder.deadline", RUN, "2027-01-01"), null, "past its day");
    assert.equal(standingOrder("reminder.deadline", "OTHER-RUN", "2026-12-01"), null, "another run");
    const second = giveOrder({ action: "reminder.deadline", run: RUN, template: "B {title}", hours: [24], until: "2026-12-31" });
    assert.equal(standingOrder("reminder.deadline", RUN, "2026-12-01")?.id, second.id, "the newer replaces the older");
    assert.ok(listOrders(RUN).find((order) => order.id === first.id)?.revoked_at);
    revokeOrder(second.id);
    assert.equal(standingOrder("reminder.deadline", RUN, "2026-12-01"), null);
    assert.throws(() => giveOrder({ action: "grade.decide" as never, run: RUN, template: "x", hours: [24], until: "2026-12-31" }), /cannot be a standing order/);
  } finally {
    delete process.env.AINAR_ORDERS_DIR;
    home.done();
  }
});

test("What I did: newest first, with Undo, and a failed Undo leaves the line undoable", () => {
  const home = scratchHome("did");
  process.env.AINAR_DID_DIR = home.dir;
  try {
    const sent = noteDid({
      run: RUN,
      by: { order: "ORDER-1" },
      action: "reminder.deadline",
      title: "Reminded students: HW 1",
      detail: "message 42",
      undo: { argv: ["publish", "telegram", RUN, "--delete", "42", "--confirm"], label: "Delete the message" },
    });
    noteDid({ run: RUN, by: { trigger: "x" }, action: "a", title: "second", detail: "", undo: null, no_undo: "nothing to take back" });
    assert.deepEqual(didOf(RUN).map((did) => did.title), ["second", "Reminded students: HW 1"]);
    noteUndone(RUN, sent.id, false, "Telegram would not delete message 42");
    assert.equal(didById(RUN, sent.id)?.undone?.ok, false);
    noteUndone(RUN, sent.id, true, "deleted message 42");
    assert.equal(didById(RUN, sent.id)?.undone?.ok, true);
  } finally {
    delete process.env.AINAR_DID_DIR;
    home.done();
  }
});
