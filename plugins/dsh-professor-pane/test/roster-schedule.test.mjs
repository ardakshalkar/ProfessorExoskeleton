/**
 * POL-12: the class list read from Canvas on the harness's own schedule —
 * daily in a run's first three weeks, weekly after — adding who is new, with
 * a line in "What I did" whose Undo takes them back off. A course in memory,
 * a fake CLI and a fake Telegram; nothing reaches Canvas.
 *
 *     node --test test/roster-schedule.test.mjs
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { didOf } from "@ainar/core/src/did.ts";
import { ainarHome } from "@ainar/core/src/press.ts";

import { classListOf, undoArgv } from "../server/assistant.js";
import { createScheduler, rosterDue, rosterReport, rosterState } from "../server/scheduler.js";

const RUN = "CSS-4008-2026-FALL";
const DAY = 86_400_000;
const START = Date.parse("2026-09-01T00:00:00Z");

const run = (lms = { canvas_course_id: "7434" }) => ({
  course_version_id: RUN,
  course_id: "CSS-4008",
  term: "2026-FALL",
  start_date: "2026-09-01",
  end_date: "2026-12-20",
  timezone: "Asia/Almaty",
  instructors: [],
  extensions: { lms },
});

const EMPTY = ["outcomes", "concepts", "concept_edges", "capabilities", "modules", "users", "activities", "documents", "resources", "assessments", "rubrics", "items", "item_models", "submissions", "responses", "evaluations", "decisions", "evidence", "concept_states", "signals", "interventions", "action_items"];
const course = (version, enrollments = []) => ({
  ...Object.fromEntries(EMPTY.map((name) => [name, []])),
  course: { course_id: "CSS-4008", title: "AI Course" },
  versions: [version],
  enrollments,
});

const report = (fields) => "Canvas https://canvas.example.edu\nwrote courses/CSS-4008/enrollments.yaml\nainar-roster-sync: " + JSON.stringify({ run: RUN, wrote: "x", added: [], missing: [], back: [], still_dropped: [], held: [], left_out: 0, taken_back: 0, ...fields });

const setup = (bundle, at, { output = report({}), ok = true, busy = false, commit = "c0ffee".padEnd(40, "0"), held = [] } = {}) => {
  const home = join(ainarHome(), `test-roster-${randomBytes(4).toString("hex")}`);
  for (const [name, sub] of [["AINAR_TRIGGERS_DIR", "triggers"], ["AINAR_DID_DIR", "did"]]) process.env[name] = join(home, sub);
  const ran = [];
  const notes = [];
  let now = at;
  const scheduler = createScheduler({
    roots: () => ["ROOT"],
    runsOf: () => [{ root: "ROOT", bundle, run: bundle.versions[0], courseTitle: "AI Course" }],
    run: async () => ({ ok: true, output: "" }),
    runOwn: async (argv) => {
      ran.push(argv);
      return { ok, output };
    },
    aroundOwn: async (root, work) => ({ result: await work(), commit, paths: ["courses/CSS-4008/enrollments.yaml"], held }),
    busy: () => busy,
    telegram: { notify: async (text) => notes.push(text), offerCommand: async () => {}, offerPrompt: async () => {} },
    now: () => now,
  });
  return {
    scheduler,
    ran,
    notes,
    later: (ms) => (now += ms),
    done: () => {
      rmSync(home, { recursive: true, force: true });
      for (const name of ["AINAR_TRIGGERS_DIR", "AINAR_DID_DIR"]) delete process.env[name];
    },
  };
};

test("the cadence: daily in the first three weeks and the week before, weekly after, nothing outside the run", () => {
  const version = run();
  assert.equal(rosterDue(version, null, START - 8 * DAY), false);
  assert.equal(rosterDue(version, null, START - 6 * DAY), true);
  assert.equal(rosterDue(version, new Date(START + 2 * DAY).toISOString(), START + 2 * DAY + 20 * 3_600_000), false);
  assert.equal(rosterDue(version, new Date(START + 2 * DAY).toISOString(), START + 3 * DAY), true);
  assert.equal(rosterDue(version, new Date(START + 30 * DAY).toISOString(), START + 34 * DAY), false);
  assert.equal(rosterDue(version, new Date(START + 30 * DAY).toISOString(), START + 37 * DAY), true);
  assert.equal(rosterDue(version, null, Date.parse("2026-12-22T00:00:00Z")), false);
});

test("newcomers are added on schedule, with a line in What I did whose Undo takes them back off", async () => {
  const t = setup(course(run()), START + 3 * DAY, { output: report({ added: ["STUDENT-AAA", "STUDENT-BBB"], missing: ["STUDENT-CCC"] }) });
  try {
    await t.scheduler.tick();
    assert.deepEqual(t.ran, [["roster", "sync", "--run", RUN, "--unattended"]]);
    const [line] = didOf(RUN);
    assert.equal(line.action, "roster.add");
    assert.equal(line.title, "Added 2 students from Canvas");
    assert.match(line.detail, /STUDENT-AAA, STUDENT-BBB · c0ffee0/);
    assert.deepEqual(undoArgv(RUN, line), ["roster", "unadd", RUN, "--student", "STUDENT-AAA,STUDENT-BBB"]);
    assert.match(t.notes[0], /добавил 2 студентов; 1 больше нет в Canvas/);

    // Not again the same day; again the next.
    await t.scheduler.tick();
    assert.equal(t.ran.length, 1);
    t.later(DAY);
    await t.scheduler.tick();
    assert.equal(t.ran.length, 2);
  } finally {
    t.done();
  }
});

test("a file the professor had not committed is left to them, and said so", async () => {
  const t = setup(course(run()), START, { output: report({ added: ["STUDENT-AAA"] }), commit: null, held: ["courses/CSS-4008/enrollments.yaml"] });
  try {
    await t.scheduler.tick();
    const [line] = didOf(RUN);
    assert.match(line.detail, /not committed: courses\/CSS-4008\/enrollments.yaml had your uncommitted changes/);
    assert.deepEqual(rosterState(RUN).uncommitted, ["courses/CSS-4008/enrollments.yaml"]);
  } finally {
    t.done();
  }
});

test("not while a turn runs, not without a Canvas course, and a failure is told once", async () => {
  const busy = setup(course(run()), START, { busy: true });
  try {
    await busy.scheduler.tick();
    assert.equal(busy.ran.length, 0);
  } finally {
    busy.done();
  }
  const none = setup(course(run({})), START);
  try {
    await none.scheduler.tick();
    assert.equal(none.ran.length, 0);
  } finally {
    none.done();
  }
  const failing = setup(course(run()), START, { ok: false, output: "no Canvas token. Export CANVAS_TOKEN" });
  try {
    await failing.scheduler.tick();
    failing.later(DAY);
    await failing.scheduler.tick();
    assert.equal(failing.ran.length, 2);
    assert.equal(failing.notes.length, 1);
    assert.match(failing.notes[0], /Не смог сверить состав/);
    assert.equal(rosterState(RUN).ok, false);
    assert.equal(didOf(RUN).length, 0);
  } finally {
    failing.done();
  }
});

test("the Class list band: held close matches and students no longer in Canvas, until kept or dropped", async () => {
  const enrollments = [
    { enrollment_id: "E1", course_version_id: RUN, student_id: "STUDENT-AAA", role: "student", status: "active", lms: { in_course: false, since: "2026-09-05", note: "Not in Canvas since 2026-09-05" } },
    { enrollment_id: "E2", course_version_id: RUN, student_id: "STUDENT-BBB", role: "student", status: "active" },
    { enrollment_id: "E3", course_version_id: RUN, student_id: "STUDENT-CCC", role: "student", status: "dropped", lms: { in_course: false, since: "2026-09-02", note: "x" } },
  ];
  const t = setup(course(run(), enrollments), START + 5 * DAY, { output: report({ held: [{ canvas_id: "77", student: "STUDENT-BBB", group: null }] }) });
  try {
    await t.scheduler.tick();
    const list = classListOf(course(run(), enrollments), RUN);
    assert.deepEqual(list.held.map((entry) => [entry.canvas_id, entry.student]), [["77", "STUDENT-BBB"]]);
    assert.deepEqual(list.missing.map((entry) => entry.student), ["STUDENT-AAA"]);
    assert.equal(list.missing[0].name, null);
    assert.match(t.notes[0], /1 совпадени/);
  } finally {
    t.done();
  }
});

test("the CLI's report line is read, and anything else is not", () => {
  assert.deepEqual(rosterReport(report({ added: ["STUDENT-A"] })).added, ["STUDENT-A"]);
  assert.equal(rosterReport("wrote nothing"), null);
  assert.equal(rosterReport("ainar-roster-sync: {not json"), null);
  // An Undo argv that is not pseudonyms is not run.
  assert.equal(undoArgv(RUN, { undo: { argv: ["roster", "unadd", RUN, "--student", "STUDENT-A,--drop-absent"] } }), null);
  assert.equal(undoArgv(RUN, { undo: { argv: ["roster", "unadd", "OTHER", "--student", "STUDENT-A"] } }), null);
});
