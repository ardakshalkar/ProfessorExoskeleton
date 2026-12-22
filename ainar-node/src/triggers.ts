/**
 * The triggers (POL-9): what the course's own dates make due, and when.
 *
 * Pure: a bundle, a run and a moment in, the triggers that stand at that
 * moment out. The harness (plugins/dsh-professor-pane/server/scheduler.js)
 * asks this on a timer, remembers which it has acted on, and acts:
 *
 * - **reminder** — 48 and 24 hours before an accepted assessment is due. A
 *   reminder reaches students, so it is the professor's word (level 3): sent
 *   by the harness, from the professor's own template, only under a standing
 *   order (POL-6, orders.ts); otherwise a card they confirm.
 * - **after_deadline**, **defence_sample**, **materials**, **assessment_draft**
 *   — work the assistant would do. Decided 2026-12-19: a trigger only
 *   *proposes* it (a line in Today, a button in Telegram); the session starts
 *   when the professor says so.
 *
 * Each trigger stands from `at` until `until`, and the window is what makes a
 * harness that was off do the right thing when it comes back: a 48-hour
 * reminder's window ends where the 24-hour one's begins, so a harness that
 * missed both sends only the 24-hour one, and nothing once the deadline has
 * passed. A stale reminder is worse than none.
 *
 * Times are instants (epoch ms); a week's start is midnight in the run's
 * timezone (dates.ts, LNG-6), never the machine's.
 */

import { isApproved } from "./approval.ts";
import { assessmentsOf, itemsOf, runById, type CourseBundle } from "./bundle.ts";
import { startOfDay } from "./dates.ts";
import { outlinePayload } from "./outline.ts";

export type TriggerKind = "reminder" | "after_deadline" | "defence_sample" | "materials" | "assessment_draft";

export interface Trigger {
  /** Stable across ticks and restarts: kind, record, offset. Acted on once. */
  key: string;
  kind: TriggerKind;
  /** The policy action it is about (policy.ts). */
  action: string;
  run: string;
  /** The assessment, or `WEEK-<n>`. */
  record: string;
  at: number;
  until: number;
  /** One line, in the pane's words. */
  title: string;
  detail: string;
  /** reminder: hours before the deadline. */
  hours?: number;
  /** reminder: the deadline itself (ISO). */
  due?: string;
  /** reminder: the assessment's title, for the template. */
  subject?: string;
  /** A proposal: what the session is asked, when the professor says so. */
  prompt?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Hours before a deadline that a reminder stands at, latest last. */
export const REMINDER_HOURS = [48, 24] as const;

/**
 * When each reminder of a deadline stands. One window ends where the next
 * begins, and the last at the deadline, so a program that was off sends only
 * the reminder that is still true.
 */
export const reminderWindows = (due: number): { hours: number; at: number; until: number }[] =>
  REMINDER_HOURS.map((hours, index) => {
    const next = REMINDER_HOURS[index + 1];
    return { hours, at: due - hours * HOUR, until: next === undefined ? due : due - next * HOUR };
  });

/** How long a proposal after a date stays offered. */
const OFFERED_FOR = 7 * DAY;

/** Kinds of assessment whose work is handed in and marked from it. */
const HANDED_IN = new Set(["assignment", "project", "quiz"]);
/** Kinds whose hand-in may be defended orally (SMP). */
const DEFENDED = new Set(["assignment", "project"]);
/** Kinds that have questions to write. */
const WITH_QUESTIONS = new Set(["assignment", "project", "quiz", "exam"]);

const instant = (stamp: unknown): number | null => {
  if (typeof stamp !== "string" || !stamp) return null;
  const at = Date.parse(stamp);
  return Number.isFinite(at) ? at : null;
};

/** Every trigger of a run, whether it stands now or not. */
export const triggersOf = (bundle: CourseBundle, runId: string, now: number): Trigger[] => {
  const run = runById(bundle).get(runId) as any;
  if (!run) return [];
  const zone = run.timezone as string | undefined;
  const out: Trigger[] = [];

  for (const assessment of assessmentsOf(bundle, runId)) {
    const id = assessment.assessment_id as string;
    const title = String(assessment.title ?? id);
    const type = String(assessment.type ?? "other");
    const approved = isApproved("assessments", assessment);
    const due = instant(assessment.due_at);
    const closes = instant(assessment.closes_at) ?? due;
    const opens = instant(assessment.opens_at) ?? due;

    // Students are reminded only of what they can see: an accepted assessment.
    if (approved && due !== null && type !== "participation") {
      for (const { hours, at, until } of reminderWindows(due)) {
        out.push({
          // The deadline is in the key: a moved deadline is reminded of again.
          key: `reminder:${id}:${hours}h:${due}`,
          kind: "reminder",
          action: "reminder.deadline",
          run: runId,
          record: id,
          at,
          until,
          title: `Remind students: ${title} is due in ${hours} hours`,
          detail: `${id} · due ${assessment.due_at}`,
          hours,
          due: assessment.due_at,
          subject: title,
        });
      }
    }

    if (approved && closes !== null && HANDED_IN.has(type)) {
      out.push({
        key: `after_deadline:${id}`,
        kind: "after_deadline",
        action: "submissions.pull",
        run: runId,
        record: id,
        at: closes,
        until: closes + OFFERED_FOR,
        title: `Hand-ins for ${title} have closed`,
        detail: `Pull the work and suggest marks — ${id}`,
        prompt: `/grade-batch ${id} ${runId}`,
      });
    }

    if (approved && closes !== null && DEFENDED.has(type)) {
      out.push({
        key: `defence_sample:${id}`,
        kind: "defence_sample",
        action: "defence.sample",
        run: runId,
        record: id,
        at: closes,
        until: closes + OFFERED_FOR,
        title: `Choose who defends ${title}`,
        detail: `Draw the defence sample and draft the invitations — ${id}`,
        prompt:
          `Hand-ins for ${title} (${id}, run ${runId}) have closed. Propose which students ` +
          `should defend their work and why, and draft their invitations for me to read.`,
      });
    }

    // Written: it has questions, or — homework and projects, which are often a
    // brief and no questions — a brief or a description.
    const written =
      itemsOf(bundle, id).length > 0 ||
      (DEFENDED.has(type) && Boolean(assessment.instructions_document_id || String(assessment.description ?? "").trim()));
    if (opens !== null && WITH_QUESTIONS.has(type) && !written) {
      out.push({
        key: `assessment_draft:${id}`,
        kind: "assessment_draft",
        action: "assessment.draft",
        run: runId,
        record: id,
        at: opens - 14 * DAY,
        until: opens,
        title: `${title} has no questions yet`,
        detail: `It opens ${assessment.opens_at ?? assessment.due_at}; draft them — ${id}`,
        prompt: `/design-assessment ${id} ${runId}`,
      });
    }
  }

  // A week with meetings and no slides, a week before it starts.
  const outline = outlinePayload(bundle, runId, new Date(now).toISOString().slice(0, 10));
  for (const week of (outline.weeks as any[]) ?? []) {
    if (!(week.gaps as any[]).some((gap) => gap.kind === "deck")) continue;
    const starts = startOfDay(week.starts_on, zone);
    const modules = (week.modules as any[]).map((module) => module.title).join(", ");
    out.push({
      key: `materials:WEEK-${week.week}`,
      kind: "materials",
      action: "materials.draft",
      run: runId,
      record: `WEEK-${week.week}`,
      at: starts - 7 * DAY,
      until: starts,
      title: `Week ${week.week} has no slides yet`,
      detail: modules ? `${modules} — starts ${week.starts_on}` : `starts ${week.starts_on}`,
      prompt: `/make-materials week ${week.week} ${runId}`,
    });
  }

  return out;
};

/** The triggers standing at `now`: due, and not yet stale. */
export const standingTriggers = (bundle: CourseBundle, runId: string, now: number): Trigger[] =>
  triggersOf(bundle, runId, now).filter((trigger) => trigger.at <= now && now < trigger.until);

/**
 * The deadline as a student reads it, in the run's timezone: "пт, 26 декабря,
 * 23:59". The language follows the template's: Cyrillic in it, Russian.
 */
export const dueText = (due: string, zone: string | undefined, russian: boolean): string =>
  new Intl.DateTimeFormat(russian ? "ru-RU" : "en-GB", {
    timeZone: zone || undefined,
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(due));

export const DEFAULT_REMINDER_TEMPLATE = "Напоминание: срок сдачи «{title}» — {due}. Осталось {hours} ч.";

/** The placeholders a template may use. */
export const TEMPLATE_FIELDS = ["title", "due", "hours", "course"] as const;

/**
 * A reminder's text: the professor's template with the fields filled, and
 * nothing composed. A placeholder the template does not know is refused,
 * so a typo in it is not sent to a class as "{tilte}".
 */
export const reminderText = (
  template: string,
  fields: { title: string; due: string; hours: number; course: string },
  zone: string | undefined,
): string => {
  const unknown = [...template.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]!).filter((name) => !(TEMPLATE_FIELDS as readonly string[]).includes(name));
  if (unknown.length) throw new Error(`the template names ${unknown.map((name) => `{${name}}`).join(", ")}, which is not one of ${TEMPLATE_FIELDS.map((name) => `{${name}}`).join(", ")}`);
  const russian = /[А-Яа-яЁё]/.test(template);
  const values: Record<string, string> = {
    title: fields.title,
    due: dueText(fields.due, zone, russian),
    hours: String(fields.hours),
    course: fields.course,
  };
  return template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "").trim();
};
