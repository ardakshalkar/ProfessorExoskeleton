/**
 * Feedback to students (FBK-1): what a draft may rest on, what wording is
 * refused, and that a student's page never carries one.
 *
 *     node --experimental-strip-types --test test/feedback.test.ts
 */

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { approvedView } from "../src/approval.ts";
import { bundlePayload, enrolledIn } from "../src/bundle.ts";
import { checkFeedback, evidenceText, feedbackBatch, feedbackEvidence, feedbackId, feedbackText } from "../src/feedback.ts";
import { StudentFeedback } from "../src/model/learning.ts";
import { outlinePayload } from "../src/outline.ts";
import { studyFile } from "../src/study.ts";
import { validate } from "../src/validate.ts";
import { Workspace } from "../src/workspace.ts";

const ROOT = fileURLToPath(new URL("../../workspace", import.meta.url));
const RUN = "CSS-4008-2026-FALL";
const ID = "ASSESSMENT-HW-FBK";
const AT = "2026-12-30T12:00:00+05:00";
const FROM = { produced_by: "/draft-feedback", workflow_version: "2026.12.1", created_at: AT };

const base: any = new Workspace(ROOT, "flag").findRun(RUN);
const [ONE, TWO] = (() => {
  const ids = enrolledIn(base, RUN, { roles: new Set(["student"]) }).map((entry: any) => entry.student_id as string);
  return [ids[0]!, ids[1]!];
})();

/** A homework with two criteria and no items, handed in by each student named. */
const course = (students: string[] = [ONE, TWO]): any => {
  const b: any = structuredClone(base);
  b.assessments.push({
    assessment_id: ID, course_version_id: RUN, title: "HW", type: "assignment", maximum_score: 10, rubric_id: "RUBRIC-FBK", outcomes: [], submission_type: [], settings: {},
    rubric: {
      rubric_id: "RUBRIC-FBK",
      criteria: [
        { criterion_id: "CRIT-FBK-1", rubric_id: "RUBRIC-FBK", title: "Split", maximum_score: 5, concepts: [], levels: [{ score: 2, description: "Splits after scaling." }, { score: 5, description: "Splits first." }] },
        { criterion_id: "CRIT-FBK-2", rubric_id: "RUBRIC-FBK", title: "Report", maximum_score: 5, concepts: [], levels: [] },
      ],
    },
  });
  students.forEach((student, i) => {
    const submission = `SUB-FBK-${i + 1}`;
    b.submissions.push({ submission_id: submission, assessment_id: ID, student_id: student, status: "submitted", attempt: 1, files: [], submitted_at: "2026-10-01T09:00:00+05:00" });
    for (const n of [1, 2]) {
      b.evaluations.push({
        evaluation_id: `EVAL-FBK-${i + 1}-${n}`, submission_id: submission, criterion_id: `CRIT-FBK-${n}`, status: "approved",
        ai_suggestion: { score: 2, comment: `suggested reason ${n}`, evidence: [{ location: `train.py:${n}`, source_ref: "private://submissions/x/scan.pdf" }] },
        professor_decision: { score: 2, decided_by: "USER-T", decided_at: "2026-10-02T09:00:00+05:00" },
      });
    }
  });
  return b;
};
const evaluation = (b: any, id: string) => b.evaluations.find((entry: any) => entry.evaluation_id === id);
const evidenceOf = (b: any) => feedbackEvidence(b, RUN, ID);
const said = (student = ONE, text = "You scale before you split, so the test rows leak into training.") => ({
  students: [{ student_id: student, points: [{ criterion_id: "CRIT-FBK-1", text }], next_step: "Move the split above the scaler and run it again." }],
});
const draft = (b: any, reply: any = said(), again = false) => checkFeedback(reply, { evidence: evidenceOf(b), again, provenance: FROM });
const codes = (b: any): string[] => {
  const list: any = validate(b);
  return [...list.errors, ...list.warnings].map((issue: any) => issue.code).filter((code: string) => code.startsWith("feedback."));
};

test("homework with no questions still has evidence: the mark, why, and where", () => {
  const { students, criteria } = evidenceOf(course());
  assert.deepEqual(students.map((entry) => entry.student_id).sort(), [ONE, TWO].sort());
  const [first] = students[0]!.criteria;
  assert.equal(first!.score, 2);
  assert.equal(first!.reason, "suggested reason 1");
  assert.equal(first!.where, "train.py:1");
  assert.equal(first!.mark_changed, false);
  assert.deepEqual(criteria[0]!.levels.map((level) => level.score), [5, 2]);
});

test("a reason that argued for another mark is not given; the professor's own is", () => {
  const b = course();
  const changed = evaluation(b, "EVAL-FBK-1-1");
  changed.status = "overridden";
  changed.professor_decision.score = 4;
  const of = () => evidenceOf(b).students.find((entry) => entry.submission_id === "SUB-FBK-1")!.criteria[0]!;
  assert.equal(of().reason, null);
  assert.equal(of().mark_changed, true);
  assert.equal(of().where, "train.py:1", "where in the work still holds");
  changed.professor_decision.comment = "better than it looks";
  assert.equal(of().reason, "better than it looks");
});

test("work whose mark does not stand is skipped, and cannot be written about", () => {
  const b = course();
  evaluation(b, "EVAL-FBK-1-2").status = "suggested";
  b.integrity_cases = [{ case_id: "INTEGRITY-9", course_version_id: RUN, student_id: TWO, assessments: [ID], submissions: [], state: "open" }];
  const evidence = evidenceOf(b);
  assert.equal(evidence.students.length, 0);
  assert.match(evidence.skipped.find((entry) => entry.student_id === ONE)!.why, /not every mark is decided/);
  assert.match(evidence.skipped.find((entry) => entry.student_id === TWO)!.why, /integrity/);
  for (const student of [ONE, TWO]) assert.equal(draft(b, said(student)).records.length, 0);
  // Upheld with a zero reads as graded in the gradebook, and is still not ours to explain.
  Object.assign(b.integrity_cases[0], { state: "upheld", outcome: "zero" });
  assert.equal(evidenceOf(b).students.length, 0);
  b.integrity_cases[0].state = "cleared";
  assert.deepEqual(evidenceOf(b).students.map((entry) => entry.student_id), [TWO]);
});

test("the evidence carries no key: no guidance, no right option, no private path", () => {
  const b = course([ONE]);
  b.items.push(
    { item_id: "ITEM-FBK-1", assessment_id: ID, criterion_id: "CRIT-FBK-1", type: "multiple_choice", prompt: "Which?", maximum_score: 5, concepts: [], marking_guidance: "SECRET-GUIDE", options: [{ label: "A", text: "wrong one", correct: false }, { label: "B", text: "RIGHT-ONE", correct: true }] },
    { item_id: "ITEM-FBK-2", assessment_id: ID, criterion_id: "CRIT-FBK-2", type: "short_answer", prompt: "Why?", maximum_score: 5, concepts: [], options: [], answer_key: "SECRET-KEY" },
  );
  b.item_responses.push(
    { response_id: "RESP-FBK-1", submission_id: "SUB-FBK-1", item_id: "ITEM-FBK-1", student_id: ONE, chosen_options: ["A"] },
    { response_id: "RESP-FBK-2", submission_id: "SUB-FBK-1", item_id: "ITEM-FBK-2", student_id: ONE, chosen_options: [], raw_response: "x".repeat(2000) },
  );
  const evidence = evidenceOf(b);
  const text = JSON.stringify(evidence);
  for (const secret of ["SECRET", "RIGHT-ONE", "private://"]) assert.ok(!text.includes(secret), secret);
  const [choice, written] = evidence.students[0]!.criteria;
  assert.equal(choice!.answers[0]!.chose_right, false);
  assert.ok(written!.answers[0]!.answer!.length < 800);
});

test("a draft is a valid record: the program fills in the mark and the place", () => {
  const b = course();
  const { records, notes } = draft(b);
  assert.deepEqual(notes, []);
  const record: any = StudentFeedback.parse(records[0]);
  assert.equal(record.approval, "draft");
  assert.equal(record.feedback_id, feedbackId("SUB-FBK-1"));
  assert.deepEqual({ ...record.points[0], text: "", extensions: undefined }, { criterion_id: "CRIT-FBK-1", evaluation_id: "EVAL-FBK-1-1", score: 2, location: "train.py:1", text: "", extensions: undefined });
  b.feedback = [record];
  assert.deepEqual(codes(b), []);
  assert.match(feedbackText(b, record), /\*\*Split\*\* \(2\/5, train\.py:1\)\. You scale/);
});

test("wording that says the wrong mark, or names what a student must not see, is refused whole", () => {
  const b = course();
  for (const [text, why] of [
    ["You got 4/5 here.", /the mark is 2\/5/],
    ["You got 4 out of 5 here.", /the mark is 2\/5/],
    ["See CRIT-FBK-1.", /record identifier/],
    ["Compare with STUDENT-ABCDEF.", /record identifier/],
    ["Write to someone@example.com.", /email/],
    ["TODO say why", /placeholder/],
    ["", /is empty/],
    ["x".repeat(700), /characters/],
  ] as [string, RegExp][]) {
    const { records, notes } = draft(b, said(ONE, text));
    assert.equal(records.length, 0, text);
    assert.match(notes[0]!, why);
  }
  assert.equal(draft(b, said(ONE, "The TODO in train.py is still there, and {{ name }} is never filled in.")).records.length, 1);
  assert.equal(draft(b, said(ONE, "You got 2/5: about 1/2 of the rows leak.")).records.length, 1);
  const stranger = said();
  stranger.students[0]!.points[0]!.criterion_id = "CRIT-OTHER";
  assert.match(draft(b, stranger).notes[0]!, /not a criterion of this work/);
  assert.match(draft(b, said("STUDENT-ZZZZZZ")).notes[0]!, /has no graded/);
});

test("a draft is replaced only when asked, and accepted feedback never", () => {
  const b = course();
  b.feedback = draft(b).records;
  assert.match(draft(b).notes[0]!, /--again/);
  assert.equal(draft(b, said(), true).records.length, 1);
  b.feedback[0].approval = "approved";
  assert.equal(draft(b, said(), true).records.length, 0);
});

test("a mark that changes afterwards makes the feedback stale", () => {
  const b = course();
  b.feedback = draft(b).records;
  evaluation(b, "EVAL-FBK-1-1").professor_decision.score = 5;
  assert.deepEqual(codes(b), ["feedback.stale"]);
  assert.equal(evidenceOf(b).students.find((entry) => entry.student_id === ONE)!.stale, true);
  assert.match(feedbackText(b, b.feedback[0]), /Changed since/);
});

test("feedback on somebody else's paper, or citing another's mark, is an error", () => {
  const b = course();
  b.feedback = draft(b).records;
  b.feedback[0].points[0].evaluation_id = "EVAL-FBK-2-1";
  assert.deepEqual(codes(b), ["feedback.wrong_evaluation"]);
  b.feedback[0].points[0].evaluation_id = "EVAL-FBK-1-1";
  b.feedback[0].student_id = TWO;
  assert.deepEqual(codes(b), ["feedback.someone_elses_paper"]);
});

test("a batch is the students with none yet, and says how many are left", () => {
  const b = course([ONE, TWO]);
  assert.equal(feedbackBatch(evidenceOf(b), { limit: 1 }).left, 1);
  b.feedback = draft(b).records;
  const { evidence, left } = feedbackBatch(evidenceOf(b));
  assert.deepEqual([evidence.students.map((entry) => entry.student_id), left], [[TWO], 0]);
  assert.equal(feedbackBatch(evidenceOf(b), { students: [ONE] }).evidence.students[0]!.feedback, "draft");
});

test("a batch shows only the questions its students were asked, and fits one reading", () => {
  const b = course([ONE, TWO]);
  for (const [i, student] of [ONE, TWO].entries()) {
    b.items.push({ item_id: `ITEM-FBK-V${i}`, assessment_id: ID, criterion_id: "CRIT-FBK-1", type: "short_answer", prompt: `variant ${i} ${"p".repeat(20_000)}`, maximum_score: 5, concepts: [], options: [] });
    b.item_responses.push({ response_id: `RESP-FBK-V${i}`, submission_id: `SUB-FBK-${i + 1}`, item_id: `ITEM-FBK-V${i}`, student_id: student, chosen_options: [], raw_response: "answer" });
  }
  const { evidence, left } = feedbackBatch(evidenceOf(b));
  assert.deepEqual([evidence.students.length, left, evidence.criteria[0]!.questions.length], [1, 1, 1]);
  assert.equal(feedbackBatch(evidenceOf(b), { limit: 2 }).evidence.students.length, 2, "a number asked for is the number given");
  const text = evidenceText(evidence, left);
  assert.ok(text.length < 28_000);
  assert.deepEqual(JSON.parse(text), { ...evidence, left_after_these: 1 });
});

test("no student page carries feedback, and a course without any serialises as before", () => {
  const b = course();
  b.feedback = draft(b).records;
  assert.equal(((approvedView(b) as any).feedback as any[]).length, 0, "a draft is not in the approved view");
  b.feedback[0].approval = "approved";
  const payload = outlinePayload(approvedView(b), RUN, "2026-10-15") as Record<string, any>;
  for (const text of [JSON.stringify(payload), studyFile(payload, [])]) {
    assert.ok(!text.includes("FEEDBACK-") && !text.includes("test rows leak"));
  }
  assert.ok("feedback" in bundlePayload(b));
  assert.ok(!("feedback" in bundlePayload({ ...b, feedback: [] })));
});

test("the vendor bundle schema has feedback and integrity cases as collections of the bundle", () => {
  const schema = JSON.parse(readFileSync(new URL("../../vendor/datalayer/schema/course-bundle.schema.json", import.meta.url), "utf-8"));
  for (const [name, entity] of [["feedback", "StudentFeedback"], ["integrity_cases", "IntegrityCase"], ["interventions", "Intervention"]]) {
    assert.equal(schema.properties[name!].items.$ref, `#/$defs/${entity}`);
    assert.ok(schema.$defs[entity!]);
  }
  assert.deepEqual(Object.keys(schema.$defs.StudentFeedback.properties).sort(), Object.keys(StudentFeedback.shape).sort());
});
