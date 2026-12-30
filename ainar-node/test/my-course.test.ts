/**
 * What a student is shown about their own course (MYC-1), and above all what
 * they are not: drafts, integrity cases, private comments, other students.
 *
 *     node --experimental-strip-types --test test/my-course.test.ts
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { approvedView } from "../src/approval.ts";
import { enrolledIn } from "../src/bundle.ts";
import { gradebookPayload } from "../src/gradebook.ts";
import { myCourse, myCourseAt, myCourses } from "../src/my-course.ts";
import { myCoursePage, myCourseText } from "../src/my-course-page.ts";
import { Workspace } from "../src/workspace.ts";

const ROOT = fileURLToPath(new URL("../../workspace", import.meta.url));
const RUN = "CSS-4008-2026-FALL";
const ID = "ASSESSMENT-MYC";
const NOW = Date.parse("2026-10-20T12:00:00+05:00");
const PAST = "2026-10-01T09:00:00+05:00";
const FUTURE = "2026-11-01T09:00:00+05:00";

const base: any = new Workspace(ROOT, "flag").findRun(RUN);
const [ONE, TWO] = enrolledIn(base, RUN, { roles: new Set(["student"]) }).map((entry: any) => entry.student_id as string) as [string, string];

/** Homework of two parts, both students' handed in and fully marked 3 + 4 of 10. */
const course = (fields: Record<string, unknown> = {}, students: string[] = [ONE, TWO]): any => {
  const b: any = structuredClone(base);
  b.integrity_cases ??= [];
  b.assessments.push({
    assessment_id: ID, course_version_id: RUN, title: "HW <b>one</b>", type: "assignment", maximum_score: 10, weight: 0.1,
    rubric_id: "RUBRIC-MYC", outcomes: [], submission_type: [], settings: {}, due_at: PAST, ...fields,
    rubric: {
      rubric_id: "RUBRIC-MYC",
      criteria: [1, 2].map((n) => ({ criterion_id: `CRIT-MYC-${n}`, rubric_id: "RUBRIC-MYC", title: `Part ${n}`, maximum_score: 5, concepts: [], levels: [] })),
    },
  });
  students.forEach((student, i) => {
    b.submissions.push({ submission_id: `SUB-MYC-${i + 1}`, assessment_id: ID, student_id: student, status: "submitted", attempt: 1, files: [], submitted_at: PAST });
    for (const n of [1, 2]) {
      b.evaluations.push({
        evaluation_id: `EVAL-MYC-${i + 1}-${n}`, submission_id: `SUB-MYC-${i + 1}`, criterion_id: `CRIT-MYC-${n}`, status: "approved",
        ai_suggestion: { score: 1, comment: "SUGGESTED", evidence: [] },
        professor_decision: { score: n + 2, comment: "PRIVATE-NOTE", decided_by: "USER-T", decided_at: PAST },
      });
    }
  });
  return b;
};
const undecide = (b: any, id: string): void => {
  const evaluation = b.evaluations.find((entry: any) => entry.evaluation_id === id);
  evaluation.status = "suggested";
  delete evaluation.professor_decision;
};
const openCase = (b: any, fields: Record<string, unknown>): any => {
  b.integrity_cases.push({ case_id: "INTEGRITY-777", course_version_id: RUN, student_id: ONE, assessments: [ID], state: "open", opened_at: PAST, note: "CASE-NOTE", ...fields });
  return b;
};
const mine = (b: any, student = ONE) => myCourse(b, RUN, student, { now: NOW });
const work = (b: any, student = ONE) => mine(b, student).work.find((entry) => entry.assessment_id === ID)!;

test("a decided mark is shown with its parts, and the total is the gradebook's own", () => {
  const b = course();
  const entry = work(b);
  assert.equal(entry.state, "graded");
  assert.equal(entry.score, 7);
  assert.deepEqual(entry.parts.map((part) => part.score), [3, 4]);
  const total: any = (gradebookPayload(approvedView(b), RUN, { now: NOW }) as any).totals.find((row: any) => row.student_id === ONE);
  assert.equal(mine(b).marks.percent_so_far, total.percent_of_graded);
  assert.equal(mine(b).marks.weight_graded, total.weight_graded);
});

test("a mark not wholly decided says so, and nothing of the marks there are", () => {
  const b = course();
  undecide(b, "EVAL-MYC-1-2");
  const entry = work(b);
  assert.equal(entry.state, "being_graded");
  assert.equal(entry.score, null);
  assert.deepEqual(entry.parts, []);
  undecide(b, "EVAL-MYC-1-1");
  assert.equal(work(b).state, "submitted", "a suggestion nobody accepted is not a start");
});

test("work under an open case reads exactly as work still being graded", () => {
  const waiting = course();
  undecide(waiting, "EVAL-MYC-1-2");
  assert.deepEqual(mine(openCase(course(), {})), mine(waiting));
  // …and before anybody has marked it, exactly as work waiting to be marked.
  const untouched = course();
  for (const n of [1, 2]) undecide(untouched, `EVAL-MYC-1-${n}`);
  assert.deepEqual(mine(openCase(structuredClone(untouched), {})), mine(untouched));
});

test("a decided case leaves only the mark", () => {
  const zero = work(openCase(course(), { state: "upheld", outcome: "zero" }));
  assert.equal(zero.state, "graded");
  assert.equal(zero.score, 0);
  assert.deepEqual(zero.parts, []);
  const voided = work(openCase(course(), { state: "upheld", outcome: "voided" }));
  assert.equal(voided.state, "not_counted");
  assert.equal(voided.score, null);
  assert.deepEqual(mine(openCase(course(), { state: "cleared" })), mine(course()));
});

test("nothing private is anywhere in the snapshot or the page", () => {
  for (const b of [course(), openCase(course(), {}), openCase(course(), { state: "upheld", outcome: "zero" })]) {
    const my = mine(b);
    for (const text of [JSON.stringify(my), myCoursePage(my), myCoursePage(my, { lang: "ru" }), myCourseText(my)]) {
      assert.doesNotMatch(text, /PRIVATE-NOTE|SUGGESTED|CASE-NOTE|INTEGRITY|integrity|blocked|percentile|EVAL-|SUB-MYC/);
      assert.ok(!text.includes(TWO), "another student");
    }
  }
});

test("a drafted assessment is not there", () => {
  assert.equal(work(course({ approval: "draft" })), undefined);
});

test("nothing handed in: to do, missed, or not recorded for anybody", () => {
  assert.equal(work(course({ due_at: FUTURE }, [TWO])).state, "to_do");
  assert.ok(mine(course({ due_at: FUTURE }, [TWO])).next.includes(ID));
  assert.equal(work(course({}, [TWO])).state, "not_submitted");
  assert.ok(mine(course({}, [TWO])).missing.includes(ID));
  const nobody = mine(course({}, []));
  assert.equal(nobody.work.find((entry) => entry.assessment_id === ID)!.state, "not_recorded");
  assert.ok(!nobody.missing.includes(ID), "the course is behind, not the student");
});

test("a zero the policy gives is shown, because the total counts it", () => {
  const entry = work(course({ missing_work: "zero" }, [TWO]));
  assert.equal(entry.state, "not_submitted");
  assert.equal(entry.score, 0);
  assert.equal(work(course({}, [TWO])).score, null, "without the policy a blank is not a zero");
});

test("a curved mark says what it was", () => {
  const entry = work(course({ curve: { anchor: 8, exponent: 1 } }));
  assert.equal(entry.score, 8.75);
  assert.equal(entry.before_curve, 7);
});

test("only work done at home says what it asks for", () => {
  assert.equal(work(course({ description: "Q1 tokens" })).description, "Q1 tokens");
  for (const fields of [{ type: "exam" }, { type: "quiz" }, { setting: "supervised" }]) {
    assert.doesNotMatch(JSON.stringify(mine(course({ description: "Q1 tokens", ...fields }))), /Q1 tokens/);
  }
});

test("one snapshot per active student; somebody else's id is refused", () => {
  const b = course();
  const active = enrolledIn(b, RUN, { roles: new Set(["student", "auditor"]) });
  assert.equal(myCourses(b, RUN, { now: NOW }).length, active.length);
  assert.throws(() => mine(b, "STUDENT-NOBODY"), /not an active student/);
  b.enrollments.find((entry: any) => entry.student_id === ONE).status = "dropped";
  assert.throws(() => mine(b), /not an active student/);
});

test("the page runs nothing and draws course text as text", () => {
  const b = course({ description: "<script>alert(1)</script>" });
  b.resources.push({ resource_id: "RESOURCE-MYC", title: "Bad", kind: "link", url: "javascript:alert(1)", required: false });
  for (const activity of b.activities) activity.resources = [...(activity.resources ?? []), "RESOURCE-MYC"];
  const page = myCoursePage(mine(b), { preview: true, switchTo: "?lang=ru" });
  assert.doesNotMatch(page, /<script|javascript:|<b>one<\/b>| on\w+=/);
  assert.match(page, /Nothing has been sent/);
  assert.doesNotMatch(myCoursePage(mine(b)), /Nothing has been sent/);
});

test("read when it was made it is itself; read later, passed work is neither to do nor missed", () => {
  const my = mine(course({ due_at: FUTURE }, [TWO]));
  assert.deepEqual(myCourseAt(my, NOW), my);
  const later = myCourseAt(my, Date.parse(FUTURE) + 60_000);
  assert.equal(later.work.find((entry) => entry.assessment_id === ID)!.state, "not_recorded");
  assert.ok(!later.next.includes(ID) && !later.missing.includes(ID));
  assert.equal(myCourseAt(my, NOW + 7 * 86_400_000).current_week, my.current_week! + 1);
  assert.deepEqual(later.marks, my.marks);
});

const told = (b: any, fields: Record<string, unknown> = {}): any => {
  b.feedback = [{
    feedback_id: "FEEDBACK-MYC-1", approval: "approved", student_id: ONE, course_version_id: RUN, assessment_id: ID, submission_id: "SUB-MYC-1",
    points: [1, 2].map((n) => ({ criterion_id: `CRIT-MYC-${n}`, evaluation_id: `EVAL-MYC-1-${n}`, score: n + 2, location: `p.${n}`, text: `WHY-${n} <i>` })),
    next_step: "NEXT-STEP", ...fields,
  }];
  return b;
};

test("accepted feedback goes with the mark it is about, and to nobody else", () => {
  const b = told(course());
  assert.deepEqual(work(b).feedback, {
    points: [{ part: "Part 1", score: 3, location: "p.1", text: "WHY-1 <i>" }, { part: "Part 2", score: 4, location: "p.2", text: "WHY-2 <i>" }],
    next_step: "NEXT-STEP",
  });
  assert.equal(work(b, TWO).feedback, null);
  const page = myCoursePage(mine(b));
  assert.match(page, /WHY-1 &#60;i&#62;/);
  assert.match(page, /NEXT-STEP/);
});

test("feedback that is a draft, of a changed mark, under a case or on another's paper is not there at all", () => {
  const cases: Record<string, any> = {
    draft: told(course(), { approval: "draft" }),
    "somebody else's": told(course(), { student_id: TWO }),
    "an open case": openCase(told(course()), {}),
    undecided: told(course()),
    changed: told(course()),
    "scored from items, and changed": told(course(), { points: [{ criterion_id: "CRIT-MYC-1", score: 1, text: "WHY-1" }] }),
  };
  undecide(cases.undecided, "EVAL-MYC-1-2");
  cases.changed.evaluations.find((entry: any) => entry.evaluation_id === "EVAL-MYC-1-1").professor_decision.score = 5;
  for (const [what, b] of Object.entries(cases)) {
    for (const student of [ONE, TWO]) assert.doesNotMatch(JSON.stringify(mine(b, student)), /WHY-|NEXT-STEP/, `${what}, ${student}`);
  }
});

test("the ways to the assistant are on the page only when it is given them, and only lost marks have a why", () => {
  const my = mine(course());
  assert.doesNotMatch(myCoursePage(my), /about=|Check yourself/);
  const page = myCoursePage(my, { help: { ask: "/course/R/ask", check: "/course/R/check" } });
  assert.match(page, new RegExp(`/course/R/ask\\?about=${ID}"`));
  assert.match(page, /Check yourself/);
  const full = course();
  for (const entry of full.evaluations) if (entry.professor_decision) entry.professor_decision.score = 5;
  assert.doesNotMatch(myCoursePage(mine(full), { help: { ask: "/a", check: "/c" } }), new RegExp(`about=${ID}`));
});
