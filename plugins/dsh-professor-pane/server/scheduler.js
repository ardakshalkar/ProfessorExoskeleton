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

// ------------------------------------------------------------ the class list (POL-12)

/**
 * The class list read from Canvas on the harness's own schedule. Decided
 * 2026-12-20: the roster changes little — daily in a run's first three weeks
 * (and the week before it), weekly after, until it ends; otherwise when the
 * professor asks (`/sync-roster`, Sync all).
 *
 * `roster sync --unattended` adds who is new and nothing else: a close
 * spelling is held for the professor, nobody is dropped, a student they
 * dropped stays dropped. What it added is one commit of the assistant's
 * (course-git.js `aroundOwn`) — unless `enrollments.yaml` was already
 * uncommitted, which is then left to them — and a line in "What I did" whose
 * Undo is `roster unadd`. Who is no longer in Canvas is only proposed (Today,
 * "Class list"): taking a student off is the professor's word.
 *
 * Never while a turn runs in the workspace: its changes would read as the turn's.
 */
export const ROSTER_FIRST_DAYS = 21;

const rosterFile = (run) => join(triggersDir(), `${run.replace(/[^A-Za-z0-9_-]/g, "_")}.roster.json`);

/** `{ at, ok, error, held, kept }` of the run's last unattended sync. */
export const rosterState = (run) => {
  try {
    const state = JSON.parse(readFileSync(rosterFile(run), "utf-8"));
    return { at: state.at ?? null, ok: state.ok ?? null, error: state.error ?? null, held: state.held ?? [], kept: state.kept ?? {}, uncommitted: state.uncommitted ?? [] };
  } catch {
    return { at: null, ok: null, error: null, held: [], kept: {}, uncommitted: [] };
  }
};

export const saveRosterState = (run, change) => {
  mkdirSync(triggersDir(), { recursive: true });
  writeFileWhole(rosterFile(run), JSON.stringify({ ...rosterState(run), ...change }, null, 2) + "\n");
};

/** Whether the run has a Canvas course to read. */
export const hasCanvasCourse = (run) => {
  const lms = run?.extensions?.lms ?? {};
  return Boolean(lms.canvas_course_id) || Object.keys(lms.canvas_courses ?? {}).length > 0;
};

/** Whether the run's class list is due for a look now. */
export const rosterDue = (run, last, now) => {
  const starts = Date.parse(`${run.start_date}T00:00:00Z`);
  const ends = Date.parse(`${run.end_date}T23:59:59Z`);
  if (!(now >= starts - 7 * DAY && now <= ends)) return false;
  if (!last) return true;
  const every = now < starts + ROSTER_FIRST_DAYS * DAY ? DAY : 7 * DAY;
  // An hour's slack, so a daily look does not creep later each day.
  return now - Date.parse(last) >= every - 3_600_000;
};

/** The JSON line `roster sync --unattended` ends with, or null. */
export const rosterReport = (output) => {
  const line = String(output ?? "").split("\n").find((entry) => entry.startsWith("ainar-roster-sync: "));
  if (!line) return null;
  try {
    return JSON.parse(line.slice("ainar-roster-sync: ".length));
  } catch {
    return null;
  }
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Russian: 1 студент, 2 студента, 5 студентов. */
const ru = (count, one, few, many) => {
  const ten = count % 10;
  const hundred = count % 100;
  return `${count} ${ten === 1 && hundred !== 11 ? one : ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? few : many}`;
};

/**
 * Students an unattended sync added, as a line in "What I did" whose Undo
 * takes them back off — whoever started the sync: the schedule, or the
 * professor's "Yes, it's them", which may bring newcomers in with it.
 */
export const noteRosterAdded = (runId, added, { by, note = null }) => {
  if (!added?.length) return null;
  return noteDid({
    run: runId,
    by,
    action: "roster.add",
    title: `Added ${plural(added.length, "student", "students")} from Canvas`,
    detail: [added.join(", "), note].filter(Boolean).join(" · "),
    undo: { argv: ["roster", "unadd", runId, "--student", added.join(",")], label: "Take them back off" },
  });
};

/**
 * One unattended sync of one run. `deps`: runOwn(argv, root), aroundOwn(root,
 * run, {message, trailer}), telegram, say, now.
 */
export const syncRoster = async (live, deps) => {
  const runId = live.run.course_version_id;
  const at = new Date(deps.now?.() ?? Date.now()).toISOString();
  const argv = ["roster", "sync", "--run", runId, "--unattended"];
  const own = await deps.aroundOwn(live.root, () => deps.runOwn(argv, live.root), { message: "Assistant: the class list from Canvas", trailer: "roster-sync" });
  const output = String(own.result?.output ?? own.result?.error ?? "");
  const report = own.result?.ok ? rosterReport(output) : null;
  if (!report) {
    const error = output.split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 400) || "the sync said nothing";
    const before = rosterState(runId);
    saveRosterState(runId, { at, ok: false, error });
    // Told once, when it starts failing; not every day it still does.
    if (before.ok !== false) await deps.telegram?.notify(`❌ Не смог сверить состав ${runId} с Canvas: ${error}`);
    return { ok: false, error };
  }
  saveRosterState(runId, { at, ok: true, error: null, held: report.held ?? [], uncommitted: own.held ?? [] });
  const added = report.added ?? [];
  noteRosterAdded(runId, added, {
    by: { trigger: "schedule:sync" },
    note: own.commit ? own.commit.slice(0, 7) : own.held?.length ? `not committed: ${own.held.join(", ")} had your uncommitted changes` : null,
  });
  const news = [
    added.length ? `добавил ${ru(added.length, "студента", "студентов", "студентов")}` : null,
    report.missing?.length ? `${report.missing.length} больше нет в Canvas — снять или оставить, решаете вы` : null,
    report.held?.length ? `${ru(report.held.length, "совпадение", "совпадения", "совпадений")} по похожему имени ждут вашего подтверждения` : null,
  ].filter(Boolean);
  if (news.length) await deps.telegram?.notify(`👥 Сверил состав ${runId} с Canvas: ${news.join("; ")}.\n\nПодробности и Undo — в панели, Today.`);
  return { ok: true, report, commit: own.commit };
};

// ------------------------------------------------------------ the scheduler

/**
 * `deps`:
 *   roots()          the workspace roots open now
 *   runsOf(root, now) the runs to look at (default `liveRuns`; tests give bundles)
 *   run(argv, root)  `runScans`: the CLI, spawned with the harness's press
 *   runOwn(argv, root), aroundOwn(root, run, opts), busy(root)
 *                    the unattended roster sync (POL-12); left out, it is not run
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
        // A course whose dates cannot be read still has its class list looked at.
        let standing = [];
        try {
          standing = standingTriggers(live.bundle, runId, at);
        } catch (error) {
          say(`scheduler: ${runId}: ${error?.message ?? error}`);
        }
        for (const trigger of standing) {
          if (state.fired[trigger.key] || state.dismissed[trigger.key]) continue;
          // Marked first: a crash mid-send must not become a second send.
          markTrigger(runId, trigger.key, "fired", null, new Date(at));
          try {
            await act(live, trigger);
          } catch (error) {
            say(`scheduler: ${trigger.key}: ${error?.message ?? error}`);
          }
        }
        // POL-12: the class list, when it is due and no turn is running here.
        if (deps.runOwn && hasCanvasCourse(live.run) && rosterDue(live.run, rosterState(runId).at, at) && !deps.busy?.(root)) {
          try {
            await syncRoster(live, { ...deps, now: () => at });
          } catch (error) {
            say(`scheduler: roster ${runId}: ${error?.message ?? error}`);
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
