/** EVA-7: the spot check before Accept all — the draw, the gate and the blind board. */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { blinded, decideGrades, gradeBoard, sampledMark, spotEligible, spotWaiting, type DecidedVia } from "../src/grade-board.ts";
import { scanPlace } from "../src/scans.ts";
import { drawSize, drawSpotCheck, pick, readSpotCheck, skipSpotCheck, writeSpotCheck } from "../src/spot-check.ts";

const RUN = "CSS-9-2026-FALL";
const HW = "ASSESSMENT-HW-09";
const ITEM = "ITEM-HW9-01";
const AT = "2026-12-22T12:00:00+05:00";
const BY = "USER-PROF";
const id = (n: number) => `STUDENT-${String(n).padStart(4, "0")}`;

/** `n` papers with a grader's suggestion each, 0–3 in turn; one more left blank. */
const course = (n: number) => {
  const place = scanPlace(mkdtempSync(join(tmpdir(), "ainar-spot-")), RUN, HW);
  const students = Array.from({ length: n }, (_, index) => id(index));
  const sub = (student: string) => `SUB-${student}`;
  const bundle: any = {
    course: { course_id: "CSS-9" },
    versions: [{ course_version_id: RUN, instructors: [BY] }],
    assessments: [
      {
        assessment_id: HW,
        course_version_id: RUN,
        title: "HW 9",
        maximum_score: 3,
        rubric_id: "R",
        rubric: { rubric_id: "R", criteria: [{ criterion_id: "CRIT-HW9-01", rubric_id: "R", title: "Q1", maximum_score: 3, levels: [] }] },
      },
    ],
    rubrics: [],
    items: [{ item_id: ITEM, assessment_id: HW, number: 1, prompt: "?", maximum_score: 3, options: [], criterion_id: "CRIT-HW9-01" }],
    submissions: [...students, "STUDENT-BLANK"].map((student) => ({ submission_id: sub(student), assessment_id: HW, student_id: student })),
    item_responses: [
      ...students.map((student) => ({ submission_id: sub(student), item_id: ITEM, student_id: student, raw_response: `from ${student}` })),
      { submission_id: sub("STUDENT-BLANK"), item_id: ITEM, student_id: "STUDENT-BLANK", raw_response: "", extensions: { scan: { blank: true } } },
    ],
    evaluations: students.map((student, index) => ({
      evaluation_id: `EVAL-${student.slice(8)}-HW9-01`,
      submission_id: sub(student),
      criterion_id: "CRIT-HW9-01",
      status: "suggested",
      ai_suggestion: { score: index % 4, comment: `why ${index}`, provenance: { produced_by: "/grade-batch" } },
    })),
  };
  const board = () => gradeBoard({ bundle, runId: RUN, assessmentId: HW, place });
  const decide = (decisions: { student: string; score: number }[], via: DecidedVia) => {
    const result = decideGrades({ board: board(), bundle, by: BY, at: AT, via, decisions: decisions.map((entry) => ({ ...entry, item: ITEM })) });
    const written = new Map(result.evaluations.map((entry) => [entry.evaluation_id, entry]));
    bundle.evaluations = [...bundle.evaluations.filter((entry: any) => !written.has(entry.evaluation_id)), ...result.evaluations];
    return result.evaluations;
  };
  const draw = (seed?: string) =>
    writeSpotCheck(place, drawSpotCheck({ file: readSpotCheck(place), assessmentId: HW, eligible: spotEligible(board()), by: BY, at: AT, ...(seed ? { seed } : {}) }));
  /** What the pane's Accept all sends: every undecided answer it shows a suggestion for. */
  const rest = () =>
    blinded(board()).items[0]!.answers.filter((answer) => !answer.decision && answer.suggestion).map((answer) => ({ student: answer.student, score: answer.suggestion!.score }));
  return { place, bundle, board, decide, draw, rest };
};

test("the size: ten at most, one in four of a small pool, and a later draw is small", () => {
  assert.deepEqual([0, 1, 4, 5, 40, 2000].map((n) => drawSize(n)), [0, 1, 1, 2, 10, 10]);
  assert.equal(drawSize(400, 40, 10), 2);
  assert.equal(drawSize(1, 40, 10), 1);
  assert.equal(drawSize(60, 8, 2), 8, "a first draw from a few papers is topped up to ten");
});

test("the draw repeats from its seed, whatever the order of the pool", () => {
  const pool = Array.from({ length: 50 }, (_, n) => ({ item: ITEM, student: id(n) }));
  assert.deepEqual(pick("s", pool, 10), pick("s", [...pool].reverse(), 10));
  assert.notDeepEqual(pick("s", pool, 10), pick("t", pool, 10));
});

test("only an undecided answer with a real suggestion is drawn, and a draw is never re-rolled", () => {
  const c = course(12);
  c.decide([{ student: id(0), score: 0 }], "one");
  c.draw();
  const file = readSpotCheck(c.place)!;
  const drawnFrom = file.draws[0]!.pool[ITEM]!;
  assert.equal(drawnFrom.length, 11);
  assert.ok(!drawnFrom.includes(id(0)) && !drawnFrom.includes("STUDENT-BLANK"));
  assert.equal(file.draws[0]!.picks.length, 3);
  assert.throws(() => c.draw(), /not drawn twice/);
});

test("Accept all waits for the draw, then for the marks, then goes through", () => {
  const c = course(12);
  assert.throws(() => c.decide(c.rest(), "all"), /comes after the spot check/);
  c.decide([{ student: "STUDENT-BLANK", score: 0 }], "all"); // nobody's suggestion, nothing to check
  c.draw();
  assert.throws(() => c.decide(c.rest(), "all"), /waiting for 3 mark/);
  for (const key of spotWaiting(c.board())) {
    const [made] = c.decide([{ student: key.split("|")[1]!, score: 3 }], "sample");
    assert.equal(made.extensions.decided_via, "sample");
  }
  const check = c.board().spot_check;
  assert.deepEqual([check.waiting, check.marked], [0, 3]);
  c.decide(c.rest(), "all");
  assert.equal(c.board().totals.decided, 13);
});

test("skipping lets Accept all through and is kept on the draw", () => {
  const c = course(12);
  c.draw();
  const waiting = spotWaiting(c.board());
  c.decide([{ student: [...waiting][0]!.split("|")[1]!, score: 1 }], "sample");
  writeSpotCheck(c.place, skipSpotCheck(readSpotCheck(c.place)!, spotWaiting(c.board()), BY, AT));
  assert.deepEqual(readSpotCheck(c.place)!.draws[0]!.skipped, { at: AT, by: BY, waiting: 2 });
  assert.equal(c.board().spot_check.marked, 1);
  c.decide(c.rest(), "all");
  assert.equal(c.board().totals.decided, 13);
});

test("a group's accept never takes an answer the check is waiting on; `sample` is only for those", () => {
  const c = course(12);
  c.draw();
  const waiting = [...spotWaiting(c.board())].map((key) => key.split("|")[1]!);
  const other = Array.from({ length: 12 }, (_, n) => id(n)).find((student) => !waiting.includes(student))!;
  assert.throws(() => c.decide([{ student: waiting[0]!, score: 1 }, { student: other, score: 1 }], "group"), /spot check is waiting/);
  assert.equal(c.decide([{ student: other, score: 1 }], "sample")[0].extensions.decided_via, "one");
  // A mark given somewhere the suggestion was on show measures nothing.
  c.decide([{ student: waiting[0]!, score: 1 }], "one");
  assert.deepEqual([c.board().spot_check.waiting, c.board().spot_check.marked], [2, 0]);
});

test("several marks in one list were not given one card at a time", () => {
  const c = course(4);
  const made = c.decide([{ student: id(0), score: 1 }, { student: id(1), score: 1 }], "one");
  assert.deepEqual(made.map((entry) => entry.extensions.decided_via), ["group", "group"]);
});

test("the first mark stays the measurement when it is changed after the reveal", () => {
  const c = course(12);
  c.draw("fixed");
  const student = [...spotWaiting(c.board())][0]!.split("|")[1]!;
  const suggested = Number(student.slice(-2)) % 4;
  c.decide([{ student, score: suggested === 0 ? 1 : 0 }], "sample");
  const [changed] = c.decide([{ student, score: suggested }], "one");
  assert.equal(changed.extensions.decided_via, "one");
  assert.equal(sampledMark(changed), suggested === 0 ? 1 : 0);
  const check = c.board().spot_check;
  assert.deepEqual([check.marked, check.agreed], [1, 0]);
});

test("the blind board says nothing of a waiting answer's suggestion, and all of it once marked", () => {
  const c = course(12);
  c.draw();
  const full = c.board();
  const shown = blinded(full);
  const waiting = [...spotWaiting(full)].map((key) => key.split("|")[1]!);
  for (const student of waiting) {
    const answer = shown.items[0]!.answers.find((entry) => entry.student === student)!;
    assert.deepEqual([answer.suggestion, answer.now, answer.group], [null, null, null]);
    assert.equal(shown.spot_check.picks.find((entry) => entry.student === student)!.suggested, null);
    assert.ok(full.items[0]!.answers.find((entry) => entry.student === student)!.suggestion, "the board itself is untouched");
  }
  assert.equal(shown.items[0]!.marks.counted, 13 - waiting.length);
  c.decide([{ student: waiting[0]!, score: 2 }], "sample");
  assert.ok(blinded(c.board()).items[0]!.answers.find((entry) => entry.student === waiting[0])!.suggestion);
});

test("answers suggested after the check get a small draw of their own", () => {
  const c = course(40);
  const late = c.bundle.evaluations.splice(30);
  c.draw();
  for (const key of spotWaiting(c.board())) c.decide([{ student: key.split("|")[1]!, score: 0 }], "sample");
  c.decide(c.rest(), "all");
  c.bundle.evaluations.push(...late);
  assert.equal(c.board().spot_check.undrawn, 10);
  assert.throws(() => c.decide(c.rest(), "all"), /comes after the spot check/);
  c.draw();
  assert.equal(readSpotCheck(c.place)!.draws[1]!.picks.length, 2);
});
