/**
 * The harness's schedule (POL-9): the course's own dates, acted on while the
 * harness runs.
 *
 * Every few minutes, for each course run in each open workspace, the
 * triggers that stand now (`@ainar/core/src/triggers.ts`) and have not been
 * acted on are acted on once:
 *
 * - **A reminder under a standing order** (POL-6): sent. The order carries
 *   the professor's template; the harness fills it, with no model, and
 *   spawns `publish telegram … --confirm` with a press of its own, as their
 *   button would. The line goes into "What I did" (POL-7) with Undo — delete
 *   the message — and the professor is told in Telegram.
 * - **A reminder without one**: a card in Telegram with the exact command;
 *   their Confirm sends it. Today offers the same, as "Send".
 * - **Everything else** is the assistant's work, and decided 2026-12-19, a
 *   trigger only proposes it: a line in Today and a Telegram message with
 *   "Prepare", which puts the prompt into the course's open session. Nothing
 *   opens a session by itself.
 *
 * A harness that was off catches up on start, but `standingTriggers` ends
 * each trigger's window where it goes stale: a missed 48-hour reminder is
 * not sent once the 24-hour one stands, nor anything after the deadline.
 *
 * What was acted on is kept per run in `~/.ainar/triggers/<run>.json`, with
 * what the professor dismissed. A failed send is marked acted on too — the
 * professor is told, and a reminder is not retried into a channel every five
 * minutes.
 *
 * Pure of dsh and of Telegram: `index.js` gives it the roots, the CLI runner
 * and the Telegram half.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { runById } from "@ainar/core/src/bundle.ts";
import { localDate } from "@ainar/core/src/dates.ts";
import { noteDid } from "@ainar/core/src/did.ts";
import { standingOrder } from "@ainar/core/src/orders.ts";
import { ainarFolder } from "@ainar/core/src/press.ts";
import { DEFAULT_REMINDER_TEMPLATE, reminderText, standingTriggers } from "@ainar/core/src/triggers.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";
import { writeFileWhole } from "@ainar/core/src/write-file.ts";

import { storeFor } from "./workspace.js";

export const TICK_MS = 5 * 60_000;

const DAY = 86_400_000;

// ------------------------------------------------------------ what was acted on

export const triggersDir = () => ainarFolder("AINAR_TRIGGERS_DIR", "triggers");
const stateFile = (run) => join(triggersDir(), `${run.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

export const triggerState = (run) => {
  try {
    const state = JSON.parse(readFileSync(stateFile(run), "utf-8"));
    return { fired: state.fired ?? {}, dismissed: state.dismissed ?? {}, sent: state.sent ?? {} };
  } catch {
    return { fired: {}, dismissed: {}, sent: {} };
  }
};

const saveState = (run, state) => {
  mkdirSync(triggersDir(), { recursive: true });
  writeFileWhole(stateFile(run), JSON.stringify(state, null, 2) + "\n");
};

export const markTrigger = (run, key, field, value, now = new Date()) => {
  const state = triggerState(run);
  state[field][key] = value ?? now.toISOString();
  saveState(run, state);
};

// ------------------------------------------------------------ the runs to look at

/** The runs of a workspace whose dates are near enough to trigger anything. */
export const liveRuns = (root, now) => {
  const workspace = new Workspace(storeFor(root), "session");
  const out = [];
  for (const courseId of workspace.courseIds()) {
    let bundle;
    try {
      bundle = workspace.load(courseId).bundle;
    } catch {
      continue;
    }
    if (!bundle) continue;
    for (const run of runById(bundle).values()) {
      const starts = Date.parse(`${run.start_date}T00:00:00Z`);
      const ends = Date.parse(`${run.end_date}T00:00:00Z`);
      // Triggers reach 14 days before a run (questions) and a week after it.
      if (now < starts - 21 * DAY || now > ends + 14 * DAY) continue;
      out.push({ root, bundle, run, courseTitle: bundle.course?.title ?? courseId });
    }
  }
  return out;
};

/** The message id `publish telegram` printed, or null. */
export const sentMessageId = (output) => /sent message (\d+)/.exec(String(output ?? ""))?.[1] ?? null;

/** The argv that sends a reminder, its text the template filled in. */
export const reminderArgv = (trigger, run, template, courseTitle) => [
  "publish",
  "telegram",
  trigger.run,
  "--message",
  reminderText(template, { title: trigger.subject, due: trigger.due, hours: trigger.hours, course: courseTitle }, run.timezone),
  "--confirm",
];

// ------------------------------------------------------------ the scheduler

/**
 * `deps`:
 *   roots()          the workspace roots open now
 *   runsOf(root, now) the runs to look at (default `liveRuns`; tests give bundles)
 *   run(argv, root)  `runScans`: the CLI, spawned with the harness's press
 *   telegram         { notify(text), offerCommand({argv, root, title}), offerPrompt({root, run, title, detail, prompt}) } or null
 *   now()            for tests
 *   say(line)        the log
 */
export const createScheduler = (deps) => {
  const now = deps.now ?? Date.now;
  const say = deps.say ?? (() => {});
  let running = null;

  const act = async (live, trigger) => {
    const runId = live.run.course_version_id;
    if (trigger.kind === "reminder") {
      // The run's day, not UTC's: an order's last day ends at the run's midnight.
      const day = localDate(new Date(now()).toISOString(), live.run.timezone);
      const order = standingOrder("reminder.deadline", runId, day);
      if (order && order.hours.includes(trigger.hours)) {
        let argv;
        try {
          argv = reminderArgv(trigger, live.run, order.template, live.courseTitle);
        } catch (error) {
          await deps.telegram?.notify(`Не отправил напоминание «${trigger.subject}»: ${error.message}. Поправьте шаблон поручения в панели.`);
          return;
        }
        const result = await deps.run(argv, live.root);
        const messageId = result.ok ? sentMessageId(result.output) : null;
        if (result.ok) {
          markTrigger(runId, trigger.key, "sent", messageId ?? "sent");
          noteDid({
            run: runId,
            by: { order: order.id, trigger: trigger.key },
            action: "reminder.deadline",
            title: `Reminded students: ${trigger.subject} is due in ${trigger.hours} hours`,
            detail: argv[4],
            undo: messageId
              ? { argv: ["publish", "telegram", runId, "--delete", messageId, "--confirm"], label: "Delete the message" }
              : null,
            ...(messageId ? {} : { no_undo: "Telegram did not say which message it was" }),
          });
        }
        await deps.telegram?.notify(
          result.ok
            ? `📣 По вашему поручению напомнил студентам: «${trigger.subject}», срок через ${trigger.hours} ч.\n\n${argv[4]}\n\nОтменить — в панели, Today · What I did.`
            : `❌ Не смог напомнить о «${trigger.subject}»: ${(result.output || result.error || "").slice(-400)}`,
        );
        return;
      }
      const argv = reminderArgv(trigger, live.run, DEFAULT_REMINDER_TEMPLATE, live.courseTitle);
      await deps.telegram?.offerCommand({
        argv,
        root: live.root,
        title: `Напомнить о «${trigger.subject}» (срок через ${trigger.hours} ч)`,
        // Sent meanwhile from Today's Send: the card must not send it again.
        stillWanted: () => !triggerState(runId).sent[trigger.key],
        onDone: (result) => result.ok && markTrigger(runId, trigger.key, "sent", sentMessageId(result.output) ?? "sent"),
      });
      return;
    }
    await deps.telegram?.offerPrompt({ root: live.root, run: runId, title: trigger.title, detail: trigger.detail, prompt: trigger.prompt });
  };

  const tick = async () => {
    const at = now();
    for (const root of deps.roots()) {
      let runs;
      try {
        runs = (deps.runsOf ?? liveRuns)(root, at);
      } catch (error) {
        say(`scheduler: ${root}: ${error?.message ?? error}`);
        continue;
      }
      for (const live of runs) {
        const runId = live.run.course_version_id;
        const state = triggerState(runId);
        for (const trigger of standingTriggers(live.bundle, runId, at)) {
          if (state.fired[trigger.key] || state.dismissed[trigger.key]) continue;
          // Marked first: a crash mid-send must not become a second send.
          markTrigger(runId, trigger.key, "fired", null, new Date(at));
          try {
            await act(live, trigger);
          } catch (error) {
            say(`scheduler: ${trigger.key}: ${error?.message ?? error}`);
          }
        }
      }
    }
  };

  /** One tick at a time; a tick still running when the next is due is left to finish. */
  const once = () => {
    if (!running) running = tick().finally(() => (running = null));
    return running;
  };

  return { tick: once };
};

/** Whether a run has anything kept here at all — for tests and the pane. */
export const hasState = (run) => existsSync(stateFile(run));
