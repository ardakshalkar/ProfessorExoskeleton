/**
 * What one student is shown about their own course (BACKLOG E49, MYC-1): the
 * week, what is due, where each piece of work stands, the accepted marks and
 * the total so far.
 *
 * One function makes it and everything reads it — the student's page
 * (`my-course-page.ts`), the professor's preview, and later the assistant — so
 * none of them can tell a student something the others do not.
 *
 * WHAT IS LEFT OUT, DELIBERATELY
 * ------------------------------
 * The snapshot leaves the professor's machine one day, so what must not be in
 * it is left out here rather than hidden by a page.
 *
 * * **Anything not accepted.** It is built from `approvedView`. A mark still
 *   to be decided says `being_graded`, with no score and no hint of one.
 * * **An integrity case.** Work a case holds reads exactly as work that is
 *   still being graded. Once decided, only what it left of the mark is said:
 *   the score, or that the work does not count. The per-criterion marks are
 *   then not given, because they no longer add up to it.
 * * **The professor's comment on a mark.** It was written for the gradebook
 *   ("late", "see me"). What a student reads is accepted feedback, and only
 *   while every mark it speaks of is still the mark: feedback written for a
 *   mark that has since changed is left out whole.
 * * **What an exam or a quiz is about.** Its description is the professor's
 *   own note, and says things like "Q1 tokens, two versions". Only work known
 *   to be done at home carries one; a quiz nobody has placed does not.
 * * **Everybody else.** No percentile, no class average, no other student.
 * * **The name.** A pseudonym only; the page's server knows who signed in.
 */

import { approvedView } from "./approval.ts";
import { type CourseBundle, enrolledIn, runById } from "./bundle.ts";
import { localDate } from "./dates.ts";
import { feedbackOf, stalePoints } from "./feedback.ts";
import { gradebookPayload } from "./gradebook.ts";
import { outlinePayload } from "./outline.ts";
import { settingOf } from "./standing.ts";

export const MY_COURSE_VERSION = "my-course/2026.12.2";

/**
 * Where one piece of work stands, for the student who owes it.
 *
 * `not_recorded` is ours to say and not theirs to worry about: the date is past
 * and nobody in the class has work recorded, so the course has not caught up.
 * Calling it "not submitted" would tell a whole class they failed to hand in.
 */
export type WorkState = "to_do" | "not_submitted" | "not_recorded" | "submitted" | "being_graded" | "graded" | "not_counted";

export interface MyWork {
  assessment_id: string;
  title: string;
  type: string;
  /** What the work asks for, in the professor's words. Only for work done at home. */
  description: string | null;
  /** Its share of the whole course, 0–1. */
  weight: number | null;
  /** The block of the grading policy it counts in. */
  block: string | null;
  maximum: number;
  opens_at: string | null;
  due_at: string | null;
  /** Done in class under supervision; null when the course does not say. */
  in_class: boolean | null;
  state: WorkState;
  submitted_at: string | null;
  late: boolean;
  /** Set when `graded`, or when the policy gives work not handed in a 0. */
  score: number | null;
  /** The score is after the class curve, so the parts below add up to `before_curve`. */
  before_curve: number | null;
  parts: { title: string; score: number; maximum: number }[];
  /** What the professor accepted for the student to read about this mark; null when there is none. */
  feedback: MyFeedback | null;
}

export interface MyFeedback {
  /** By part of the work: the mark it is about, where in the work, and why. */
  points: { part: string; score: number; location: string | null; text: string }[];
  next_step: string;
}

export interface MyBlock {
  id: string;
  title: string;
  parent: string | null;
  weight: number;
  percent_so_far: number | null;
  /** On the institution's own scale, when the block has one: earned so far out of `points`. */
  score: number | null;
  points: number | null;
  complete: boolean;
}

export interface MyMeeting {
  title: string;
  type: string;
  scheduled_at: string | null;
  duration_minutes: number | null;
  location: string | null;
  preparation: string | null;
  materials: { title: string; url: string | null }[];
}

export interface MyCourse {
  version: string;
  made_at: string;
  student_id: string;
  course: { run_id: string; title: string; term: string; timezone: string; start_date: string; end_date: string; instructors: string[] };
  current_week: number | null;
  weeks: { week: number; starts_on: string; ends_on: string; topics: { title: string; description: string | null; concepts: string[] }[]; meetings: MyMeeting[] }[];
  /** Every piece of work, by due date; what has no date comes last. */
  work: MyWork[];
  /** Ids into `work`: still to do, the nearest first. */
  next: string[];
  /** Ids into `work`: the date has passed and nothing was handed in. */
  missing: string[];
  marks: {
    /** The share earned of what has been graded, never a final grade. Null before the first mark. */
    percent_so_far: number | null;
    /** How much of the course those marks cover, 0–1. */
    weight_graded: number;
    score: number | null;
    points: number | null;
    complete: boolean;
    blocks: MyBlock[];
  };
}

const instant = (stamp: string | null | undefined): number | null => {
  const at = stamp ? Date.parse(stamp) : NaN;
  return Number.isFinite(at) ? at : null;
};

/** The snapshots of a run: every active student, or the one named. */
export const myCourses = (
  bundle: CourseBundle,
  runId: string,
  options: { student?: string | null; now?: number } = {},
): MyCourse[] => {
  const { student = null, now = Date.now() } = options;
  const b = approvedView(bundle);
  const run = runById(b).get(runId) as any;
  if (!run) throw new Error(`no course run '${runId}'`);
  const enrolled = enrolledIn(b, runId, { roles: new Set(["student", "auditor"]) }).filter(
    (entry) => student === null || entry.student_id === student,
  );
  if (student !== null && !enrolled.length) throw new Error(`${student} is not an active student of ${runId}`);

  const book = gradebookPayload(b, runId, { now }) as any;
  const records = new Map((b.assessments as any[]).map((entry) => [entry.assessment_id as string, entry]));
  const submissions = new Map((b.submissions as any[]).map((entry) => [entry.submission_id as string, entry]));
  const feedback = new Map(feedbackOf(b).map((entry) => [entry.submission_id as string, entry]));
  const evaluations = new Map((b.evaluations as any[]).map((entry) => [entry.evaluation_id as string, entry]));
  /** Feedback on this hand-in, if it was accepted and speaks of the marks as they are. */
  const feedbackFor = (row: any): MyFeedback | null => {
    const record = feedback.get(row.submission_id);
    if (!record || record.student_id !== row.student_id || stalePoints(record, evaluations).length) return null;
    const parts = new Map((row.criteria as any[]).map((c) => [c.criterion_id as string, c]));
    const points = (record.points as any[]).map((point) => {
      const part = parts.get(point.criterion_id);
      return part && Math.abs(Number(part.score) - Number(point.score)) < 1e-9
        ? { part: String(part.title), score: Number(point.score), location: point.location ?? null, text: String(point.text) }
        : null;
    });
    return points.every((point) => point !== null) ? { points: points as MyFeedback["points"], next_step: String(record.next_step) } : null;
  };
  const totals = new Map((book.totals as any[]).map((entry) => [entry.student_id as string, entry]));
  const today = localDate(new Date(now).toISOString(), run.timezone);

  // The plan differs by subgroup only, and a class has a handful of those.
  const outlines = new Map<string, any>();
  const outlineOf = (group: string): any => {
    if (!outlines.has(group)) outlines.set(group, outlinePayload(b, runId, today, group ? { groups: [group] } : {}));
    return outlines.get(group);
  };

  // One pass over the class for each assessment, so a class of sixty is not
  // sixty searches of sixty rows.
  const graded = (book.assessments as any[]).map((entry) => ({
    entry,
    record: records.get(entry.assessment_id) as any,
    rows: new Map((entry.rows as any[]).map((row) => [row.student_id as string, row])),
    anybody: (entry.rows as any[]).some((row) => row.submission_id),
  }));

  return enrolled.map((enrolment) => {
    const studentId = enrolment.student_id as string;
    const outline = outlineOf(String(enrolment.group ?? "").trim());

    const work = graded.map(({ entry, record, rows, anybody }): MyWork => {
      const row = rows.get(studentId) as any;
      const submission = row?.submission_id ? (submissions.get(row.submission_id) as any) : null;
      const decidedByCase = row?.integrity && row.integrity.state !== "cleared";
      const due = instant(entry.due_at);

      const state = ((): WorkState => {
        if (row?.status === "voided") return "not_counted";
        // The same test the total uses, so a mark shown is a mark counted.
        if (row?.status === "graded" && row.score !== null) return "graded";
        if (submission) {
          // Read off the marks and never off the case, so a held paper nobody
          // has started on says "submitted" like the rest of the pile.
          return (row.criteria as any[]).some((c) => c.score !== null) ? "being_graded" : "submitted";
        }
        if (due !== null && due > now) return "to_do";
        if (!anybody && row?.score == null) return due === null ? "to_do" : "not_recorded";
        return "not_submitted";
      })();
      const shown = state === "graded" || (state === "not_submitted" && row?.score === 0 && !row.blocked.length);

      const setting = settingOf(record).setting;
      return {
        assessment_id: entry.assessment_id,
        title: entry.title,
        type: entry.type,
        description: setting === "unsupervised" ? (record.description ?? null) : null,
        weight: entry.weight,
        block: entry.component,
        maximum: entry.maximum,
        opens_at: record.opens_at ?? null,
        due_at: entry.due_at,
        in_class: setting === null ? null : setting === "supervised",
        state,
        submitted_at: submission?.submitted_at ?? null,
        late: submission?.status === "late",
        score: shown ? row.score : null,
        before_curve: state === "graded" && !decidedByCase ? (row.raw_score ?? null) : null,
        parts:
          state === "graded" && !decidedByCase
            ? (row.criteria as any[]).map((c) => ({ title: String(c.title), score: Number(c.score), maximum: Number(c.maximum) }))
            : [],
        feedback: state === "graded" && !decidedByCase ? feedbackFor(row) : null,
      };
    });
    const at = (entry: MyWork): number => instant(entry.due_at) ?? Number.POSITIVE_INFINITY;
    work.sort((a, z) => (at(a) === at(z) ? a.title.localeCompare(z.title) : at(a) - at(z)));

    const total = totals.get(studentId);
    const parents = new Map(((run.grading_scheme?.components ?? []) as any[]).map((c) => [c.component_id as string, c.parent ?? null]));
    return {
      version: MY_COURSE_VERSION,
      made_at: new Date(now).toISOString(),
      student_id: studentId,
      course: {
        run_id: runId,
        title: outline.run.title,
        term: outline.run.term,
        timezone: outline.run.timezone,
        start_date: outline.run.start_date,
        end_date: outline.run.end_date,
        instructors: outline.run.instructors,
      },
      current_week: outline.current_week,
      weeks: (outline.weeks as any[]).map((week) => ({
        week: week.week,
        starts_on: week.starts_on,
        ends_on: week.ends_on,
        topics: (week.modules as any[]).map((module) => ({
          title: module.title,
          description: module.description,
          concepts: (module.concepts as any[]).map((concept) => String(concept.title ?? concept.id)),
        })),
        meetings: (week.meetings as any[]).map((meeting) => ({
          title: meeting.title,
          type: meeting.type,
          scheduled_at: meeting.scheduled_at,
          duration_minutes: meeting.duration_minutes,
          location: meeting.location,
          preparation: meeting.preparation,
          materials: (meeting.resources as any[]).map((resource) => ({ title: resource.title, url: resource.url })),
        })),
      })),
      work,
      next: work.filter((entry) => entry.state === "to_do").map((entry) => entry.assessment_id),
      missing: work.filter((entry) => entry.state === "not_submitted").map((entry) => entry.assessment_id),
      marks: {
        percent_so_far: total?.percent_of_graded ?? null,
        weight_graded: total?.weight_graded ?? 0,
        score: total?.score ?? null,
        points: total?.points ?? null,
        complete: total?.complete ?? false,
        blocks: ((total?.components ?? []) as any[]).map((block) => ({
          id: block.component_id,
          title: block.title,
          parent: parents.get(block.component_id) ?? null,
          weight: block.weight,
          percent_so_far: block.percent_of_graded,
          score: block.score ?? null,
          points: block.points ?? null,
          complete: block.complete,
        })),
      },
    };
  });
};

/**
 * A snapshot as it reads at `now`, which may be weeks after it was made. The
 * marks cannot be newer than it is. Two things can only be told by the clock:
 * which week it is, and work whose date has come since. Nobody here knows
 * whether that was handed in, so it is `not_recorded`: neither "to do", which
 * is over, nor "not handed in", which would be an accusation.
 */
export const myCourseAt = (my: MyCourse, now: number): MyCourse => {
  const passed = (entry: MyWork): boolean => entry.state === "to_do" && (instant(entry.due_at) ?? now + 1) <= now;
  const work = my.work.map((entry) => (passed(entry) ? { ...entry, state: "not_recorded" as const } : entry));
  const day = localDate(new Date(now).toISOString(), my.course.timezone);
  return {
    ...my,
    current_week:
      day === localDate(my.made_at, my.course.timezone)
        ? my.current_week
        : (my.weeks.find((week) => week.starts_on <= day && day <= week.ends_on)?.week ?? null),
    work,
    next: work.filter((entry) => entry.state === "to_do").map((entry) => entry.assessment_id),
  };
};

/** One student's snapshot. */
export const myCourse = (bundle: CourseBundle, runId: string, studentId: string, options: { now?: number } = {}): MyCourse =>
  myCourses(bundle, runId, { ...options, student: studentId })[0]!;
