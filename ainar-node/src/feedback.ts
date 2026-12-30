/**
 * Feedback to one student on one piece of graded work (FBK-1): what they
 * earned, where, and the next thing to work on. Drafted from the professor's
 * own decisions, and read by the professor before any student sees it.
 *
 * Two halves, as `defence evidence` and `defence grade --from` are:
 *
 * * `feedbackEvidence` gathers what a draft may rest on, for the session's
 *   model to read. Only decided marks, only work whose mark stands.
 * * `checkFeedback` takes the wording back and turns it into records marked
 *   `approval: draft`. What the program knows (the score, where in the work,
 *   which evaluation) is filled in here, never taken from the wording.
 *
 * WHAT IS LEFT OUT, DELIBERATELY
 * ------------------------------
 * * **A reason that argued for another mark.** The assistant's comment stands
 *   beside its suggested score. Where the professor decided a different score,
 *   that comment explains a mark the student did not get, so it is dropped and
 *   the criterion says the professor changed it.
 * * **Work whose mark does not stand:** not fully decided, or touched by an
 *   integrity case that was not cleared. The professor is told which; nothing
 *   in a record or in the wording ever says so.
 * * **The key.** No marking guidance and no right option: the model is told
 *   only whether a choice was right.
 * * **The total.** A curve or a re-mark moves it after the feedback is written;
 *   the gradebook says it.
 *
 * Nothing here sends anything. Delivery is FBK-2.
 */

import { approvedView, isApproved } from "./approval.ts";
import { allRubrics, assessmentsOf, conceptById, criterionById, itemsOf, type CourseBundle } from "./bundle.ts";
import { gradeRows, type GradeRow } from "./gradebook.ts";
import { StudentFeedback } from "./model/learning.ts";

const TOLERANCE = 0.01;
/** How much of one answer the model reads: enough to say what was missing in it. */
const ANSWER_CHARS = 700;
const POINT_CHARS = 600;
/** How many students one reading covers unless told: a class of exams does not fit in one. */
export const FEEDBACK_BATCH = 5;
/** A session's shell cuts output at 30,000 characters; a batch cut in half is a student half read. */
const BATCH_CHARS = 28_000;

const same = (a: number, b: number): boolean => Math.abs(a - b) < TOLERANCE;

/** Every feedback record of the course; a bundle built before 2026-12-30 has none. */
export const feedbackOf = (b: CourseBundle): any[] => ((b as any).feedback ?? []) as any[];

/** One record per hand-in, so drafting again replaces rather than adds. */
export const feedbackId = (submissionId: string): string => `FEEDBACK-${submissionId.replace(/^SUB-/, "")}`;

export interface FeedbackAnswer {
  item_id: string;
  /** What the student wrote, cut to a length; null for a choice question, and for full marks whose reason is given. */
  answer: string | null;
  /** For a choice question: whether they chose right. Never which option was. */
  chose_right?: boolean;
  blank?: boolean;
}

export interface FeedbackCriterion {
  criterion_id: string;
  evaluation_id: string | null;
  score: number;
  maximum: number;
  /** Why this mark: the professor's comment, else the suggestion's when its score was taken. */
  reason: string | null;
  /** Where in the work, as the evidence cited it: `p.1, question 1`. */
  where: string | null;
  /** The professor decided another score than the one suggested. */
  mark_changed: boolean;
  answers: FeedbackAnswer[];
}

export interface FeedbackStudent {
  student_id: string;
  submission_id: string;
  feedback: "none" | "draft" | "accepted";
  /** The record there was written for a mark that has since changed. */
  stale: boolean;
  criteria: FeedbackCriterion[];
}

export interface FeedbackEvidence {
  course_version_id: string;
  assessment_id: string;
  title: string;
  /** Each criterion once: its scale, and the questions marked on it. */
  criteria: {
    criterion_id: string;
    title: string;
    maximum: number;
    concepts: string[];
    levels: { score: number; description: string }[];
    questions: { item_id: string; prompt: string }[];
  }[];
  students: FeedbackStudent[];
  /** Handed in, but the mark does not stand yet; for the professor, not for a draft. */
  skipped: { student_id: string; why: string }[];
}

/** Whether a point still describes the mark the professor stands behind. */
const pointStands = (point: any, evaluations: Map<string, any>): boolean => {
  if (!point.evaluation_id) return true; // scored from its items; nothing was decided to compare with
  const evaluation = evaluations.get(point.evaluation_id);
  return Boolean(
    evaluation && isApproved("evaluations", evaluation) && same(Number(evaluation.professor_decision?.score), Number(point.score)),
  );
};

/** The points of one record whose mark has changed since it was written. */
export const stalePoints = (record: any, evaluations: Map<string, any>): any[] =>
  ((record.points ?? []) as any[]).filter((point) => !pointStands(point, evaluations));

/** Why feedback waits, in words for the professor, or null when the mark stands. */
const waits = (row: GradeRow): string | null => {
  if (row.integrity && row.integrity.state !== "cleared") return "an integrity case decides this mark";
  if (row.status === "no_rubric") return "the assessment has no rubric criteria";
  if (row.status !== "graded" || row.criteria.some((criterion) => criterion.score === null)) return "not every mark is decided";
  return row.blocked.length ? row.blocked.join("; ") : null;
};

/** What a draft may rest on, for everybody whose mark stands. */
export const feedbackEvidence = (b: CourseBundle, runId: string, assessmentId: string): FeedbackEvidence => {
  const assessment = assessmentsOf(b, runId).find((entry: any) => entry.assessment_id === assessmentId) as any;
  if (!assessment) throw new Error(`${assessmentId} is not an assessment of ${runId}`);
  const rows = gradeRows(approvedView(b), runId, { assessmentId }).get(assessmentId) ?? [];
  const concepts = conceptById(b);
  const rubric = (assessment.rubric_id ? allRubrics(b).get(assessment.rubric_id) : null) as any;
  const items = itemsOf(b, assessmentId) as any[];

  const evaluations = new Map((b.evaluations as any[]).map((entry) => [entry.evaluation_id as string, entry]));
  const decided = new Map<string, any>();
  for (const entry of evaluations.values()) {
    if (isApproved("evaluations", entry)) decided.set(`${entry.submission_id}|${entry.criterion_id}`, entry);
  }
  const responses = new Map((b.item_responses as any[]).map((entry) => [`${entry.submission_id}|${entry.item_id}`, entry]));
  const written = new Map(feedbackOf(b).map((entry) => [entry.submission_id as string, entry]));

  const students: FeedbackStudent[] = [];
  const skipped: FeedbackEvidence["skipped"] = [];
  for (const row of rows) {
    if (!row.submission_id) continue;
    const why = waits(row);
    if (why) {
      skipped.push({ student_id: row.student_id, why });
      continue;
    }
    const record = written.get(row.submission_id);
    students.push({
      student_id: row.student_id,
      submission_id: row.submission_id,
      feedback: !record ? "none" : isApproved("feedback", record) ? "accepted" : "draft",
      stale: Boolean(record && stalePoints(record, evaluations).length),
      criteria: row.criteria.map((criterion): FeedbackCriterion => {
        const evaluation = criterion.source === "decision" ? decided.get(`${row.submission_id}|${criterion.criterion_id}`) : null;
        const suggestion = evaluation?.ai_suggestion ?? null;
        const score = criterion.score as number;
        const taken = suggestion !== null && same(Number(suggestion.score), score);
        // Where in the work holds whoever marked it; why holds only for the mark it argued for.
        const places = [...new Set(((suggestion?.evidence ?? []) as any[]).map((entry) => entry.location).filter(Boolean))];
        const reason = criterion.comment?.trim() || (taken && suggestion.comment?.trim()) || null;
        const full = score >= criterion.maximum - TOLERANCE;
        return {
          criterion_id: criterion.criterion_id,
          evaluation_id: evaluation?.evaluation_id ?? null,
          score,
          maximum: criterion.maximum,
          reason,
          where: places.length ? places.join("; ") : null,
          mark_changed: suggestion !== null && !taken,
          answers: items
            .filter((item) => item.criterion_id === criterion.criterion_id)
            .flatMap((item): FeedbackAnswer[] => {
              const response = responses.get(`${row.submission_id}|${item.item_id}`);
              if (!response) return []; // another variant's question
              const text = String(response.raw_response ?? "").trim();
              const chosen = ((response.chosen_options ?? []) as unknown[]).map(String);
              if (item.options?.length) {
                const right = (item.options as any[]).filter((option) => option.correct).map((option) => String(option.label));
                return [{
                  item_id: item.item_id,
                  answer: null,
                  chose_right: chosen.length === right.length && right.every((label) => chosen.includes(label)),
                  ...(chosen.length ? {} : { blank: true }),
                }];
              }
              // Full marks with the reason said: the answer adds nothing to explain.
              if (text && full && reason) return [{ item_id: item.item_id, answer: null }];
              return [{
                item_id: item.item_id,
                answer: text.length > ANSWER_CHARS ? `${text.slice(0, ANSWER_CHARS)}…` : text,
                ...(text ? {} : { blank: true }),
              }];
            }),
        };
      }),
    });
  }

  return {
    course_version_id: runId,
    assessment_id: assessmentId,
    title: String(assessment.title),
    criteria: ((rubric?.criteria ?? []) as any[]).map((spec) => {
      const questions = items.filter((item) => item.criterion_id === spec.criterion_id);
      const tagged = [...new Set([...((spec.concepts ?? []) as string[]), ...questions.flatMap((item) => (item.concepts ?? []) as string[])])];
      return {
        criterion_id: spec.criterion_id,
        title: spec.title,
        maximum: spec.maximum_score,
        concepts: tagged.map((id) => String((concepts.get(id) as any)?.title ?? id)),
        levels: ((spec.levels ?? []) as any[])
          .map((level) => ({ score: Number(level.score), description: String(level.description) }))
          .sort((a, z) => z.score - a.score),
        questions: questions.map((item) => ({ item_id: item.item_id, prompt: String(item.prompt) })),
      };
    }),
    students,
    skipped,
  };
};

/** The evidence for these students alone: only the questions they were asked. */
const evidenceFor = (evidence: FeedbackEvidence, students: FeedbackStudent[]): FeedbackEvidence => {
  const asked = new Set(students.flatMap((entry) => entry.criteria.flatMap((criterion) => criterion.answers.map((answer) => answer.item_id))));
  return {
    ...evidence,
    // An exam has a question per variant on each criterion; most were not theirs.
    criteria: evidence.criteria.map((spec) => ({ ...spec, questions: spec.questions.filter((question) => asked.has(question.item_id)) })),
    students,
  };
};

/** As JSON with a line per criterion and per student: compact, and still readable. */
export const evidenceText = (evidence: FeedbackEvidence, left: number): string => {
  const lines = (list: unknown[]): string => (list.length ? `[\n${list.map((entry) => JSON.stringify(entry)).join(",\n")}\n]` : "[]");
  const { criteria, students, skipped, ...head } = evidence;
  return (
    `${JSON.stringify({ ...head, left_after_these: left }).slice(0, -1)},\n` +
    `"criteria": ${lines(criteria)},\n"students": ${lines(students)},\n"skipped": ${lines(skipped)}}`
  );
};

/**
 * One reading's worth: the students named, else those with no feedback yet.
 * With neither names nor a `limit`, no more than a session's shell shows whole;
 * asked for a number, it gives that number, for writing to a file. `left` is
 * how many more wait after these.
 *
 * Those who sat the first one's variant come next, so the questions are printed
 * once for all of them.
 */
export const feedbackBatch = (
  evidence: FeedbackEvidence,
  options: { students?: readonly string[]; limit?: number } = {},
): { evidence: FeedbackEvidence; left: number } => {
  const named = options.students ?? [];
  const wanted = named.length
    ? evidence.students.filter((entry) => named.includes(entry.student_id))
    : evidence.students.filter((entry) => entry.feedback === "none");
  const paper = (entry: FeedbackStudent): string => entry.criteria.flatMap((criterion) => criterion.answers.map((answer) => answer.item_id)).join();
  if (!named.length && wanted.length) {
    const first = paper(wanted[0]!);
    wanted.sort((a, z) => Number(paper(z) === first) - Number(paper(a) === first));
  }
  let count = Math.min(wanted.length, named.length ? wanted.length : (options.limit ?? FEEDBACK_BATCH));
  const capped = !named.length && options.limit === undefined;
  while (capped && count > 1 && evidenceText(evidenceFor(evidence, wanted.slice(0, count)), 0).length > BATCH_CHARS) count -= 1;
  return { evidence: evidenceFor(evidence, wanted.slice(0, count)), left: wanted.length - count };
};

// ------------------------------------------------------------------ the wording

/** What must never reach a student's page, whoever wrote it. */
const LEAKS: [RegExp, string][] = [
  [/private:\/\//i, "a private file path"],
  [/\b(?:STUDENT|SUB|EVAL|CRIT|ITEM|RUBRIC|ASSESSMENT|CONCEPT|EVID|INTEGRITY|USER|LO)-[A-Z0-9]/, "a record identifier"],
  [/[^\s@]+@[^\s@]+\.[^\s@]+/, "an email address"],
  [/\bintegrity case\b/i, "an integrity case"],
];

/** `3/5`, `3 out of 5`, `3 из 5`: a mark said in the text. */
const MARK = /(\d+(?:[.,]\d+)?)\s*(?:\/|out of|из)\s*(\d+(?:[.,]\d+)?)/giu;
const numeral = (text: string): number => Number(text.replace(",", "."));

const wordingProblem = (text: string, criterion: FeedbackCriterion | null): string | null => {
  if (!text) return "is empty";
  if (text.length > POINT_CHARS) return `is ${text.length} characters; ${POINT_CHARS} at most`;
  // Only as the whole of it: "the TODO in train.py is still there" is honest feedback.
  if (/^\W*(?:TODO\b.*)?$/.test(text)) return "is a placeholder";
  for (const [pattern, what] of LEAKS) if (pattern.test(text)) return `names ${what}`;
  if (criterion) {
    for (const [said, score, maximum] of text.matchAll(MARK)) {
      if (same(numeral(maximum!), criterion.maximum) && !same(numeral(score!), criterion.score)) {
        return `says ${said}, and the mark is ${criterion.score}/${criterion.maximum}`;
      }
    }
  }
  return null;
};

/**
 * The proposed wording as records. A student's feedback is written whole or
 * not at all: a point dropped quietly would leave a page that reads as the
 * full account of the work and is not. `notes` says why each was refused.
 */
export const checkFeedback = (
  reply: any,
  context: {
    evidence: FeedbackEvidence;
    /** Replace a draft nobody accepted. The professor may have edited it, so never by default. */
    again?: boolean;
    provenance: { produced_by: string; model_id?: string | null; workflow_version?: string | null; created_at: string };
  },
): { records: Record<string, unknown>[]; notes: string[] } => {
  const { evidence, provenance } = context;
  const byStudent = new Map(evidence.students.map((entry) => [entry.student_id, entry]));
  const waiting = new Map(evidence.skipped.map((entry) => [entry.student_id, entry.why]));
  const records: Record<string, unknown>[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();

  for (const entry of Array.isArray(reply?.students) ? reply.students : []) {
    const id = String(entry?.student_id ?? "");
    const refuse = (why: string): void => void notes.push(`${id || "a student"}: ${why} — not written`);
    const student = byStudent.get(id);
    if (!student) {
      refuse(waiting.get(id) ?? `has no graded ${evidence.assessment_id}`);
      continue;
    }
    if (seen.has(id)) {
      refuse("written twice in the file; the first was taken");
      continue;
    }
    seen.add(id);
    if (student.feedback === "accepted") {
      refuse("the professor has accepted feedback for this work, and it stays as it is");
      continue;
    }
    if (student.feedback === "draft" && !context.again) {
      refuse("a draft is already there, perhaps edited; --again replaces it");
      continue;
    }

    const problems: string[] = [];
    const points: Record<string, unknown>[] = [];
    const covered = new Set<string>();
    for (const point of Array.isArray(entry?.points) ? entry.points : []) {
      const criterionId = String(point?.criterion_id ?? "");
      const criterion = student.criteria.find((candidate) => candidate.criterion_id === criterionId);
      const text = String(point?.text ?? "").trim();
      if (!criterion) problems.push(`${criterionId || "a point"} is not a criterion of this work`);
      else if (covered.has(criterionId)) problems.push(`${criterionId} has two points`);
      else {
        covered.add(criterionId);
        const problem = wordingProblem(text, criterion);
        if (problem) problems.push(`${criterionId} ${problem}`);
        points.push({
          criterion_id: criterionId,
          ...(criterion.evaluation_id ? { evaluation_id: criterion.evaluation_id } : {}),
          score: criterion.score,
          ...(criterion.where ? { location: criterion.where } : {}),
          text,
        });
      }
    }
    if (!points.length) problems.push("no point about any criterion");
    const next = String(entry?.next_step ?? "").trim();
    const nextProblem = wordingProblem(next, null);
    if (nextProblem) problems.push(`next_step ${nextProblem}`);
    if (problems.length) {
      refuse(problems.join("; "));
      continue;
    }

    const record = {
      feedback_id: feedbackId(student.submission_id),
      approval: "draft",
      student_id: id,
      course_version_id: evidence.course_version_id,
      assessment_id: evidence.assessment_id,
      submission_id: student.submission_id,
      points,
      next_step: next,
      provenance: {
        produced_by: provenance.produced_by,
        ...(provenance.model_id ? { model_id: provenance.model_id } : {}),
        ...(provenance.workflow_version ? { workflow_version: provenance.workflow_version } : {}),
        input_refs: [student.submission_id, ...points.map((point) => point.evaluation_id ?? point.criterion_id)],
        created_at: provenance.created_at,
      },
    };
    StudentFeedback.parse(record);
    records.push(record);
  }
  return { records, notes };
};

// ------------------------------------------------------------------ reading it

/** One record as the student would read it, headed for the professor. */
export const feedbackText = (b: CourseBundle, record: any): string => {
  const criteria = criterionById(b);
  const changed = stalePoints(record, new Map((b.evaluations as any[]).map((entry) => [entry.evaluation_id as string, entry])));
  return [
    `## ${record.student_id} · ${isApproved("feedback", record) ? "accepted" : "draft"} · ${record.feedback_id}`,
    ...(changed.length ? [`> Changed since this was written: ${changed.map((point) => point.criterion_id).join(", ")}. Read it again.`] : []),
    "",
    ...(record.points as any[]).map((point) => {
      const spec = criteria.get(point.criterion_id) as any;
      const mark = `${point.score}/${spec?.maximum_score ?? "?"}`;
      return `- **${spec?.title ?? point.criterion_id}** (${mark}${point.location ? `, ${point.location}` : ""}). ${point.text}`;
    }),
    "",
    `**Next:** ${record.next_step}`,
  ].join("\n");
};
