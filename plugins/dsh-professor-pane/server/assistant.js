/**
 * Today's assistant half (E46): what the course's dates propose (POL-9),
 * what was done without the professor in the moment (POL-7), and the
 * standing orders that let it (POL-6).
 *
 * The document is a read; the four writes are the professor's presses, each
 * behind `notFromThePane` in routes/assistant.js:
 *
 * - **send** a reminder now, from the standing order's template or the
 *   default one — `publish telegram … --confirm`, signed as a press;
 * - **dismiss** a proposal (also what "Prepare" does once the prompt is in
 *   the composer);
 * - **give** or **revoke** a standing order;
 * - **undo** a line of "What I did", by running its inverse as a press.
 */

import { didById, didOf, noteDid, noteUndone } from "@ainar/core/src/did.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";
import { giveOrder, listOrders, revokeOrder, standingOrder } from "@ainar/core/src/orders.ts";
import { DEFAULT_REMINDER_TEMPLATE, REMINDER_HOURS, TEMPLATE_FIELDS, reminderText, standingTriggers } from "@ainar/core/src/triggers.ts";
import { runById } from "@ainar/core/src/bundle.ts";
import { describeRecordImpact, recordImpact } from "@ainar/core/src/record-impact.ts";
import { applyRecordProposal, dropRecordProposal, proposalsIn } from "@ainar/core/src/record-proposals.ts";
import { localDate } from "@ainar/core/src/dates.ts";

import { runScans } from "./actions.js";
import { revertCommit } from "./course-git.js";
import { planLocks, taught } from "./plan-writes.js";
import { markTrigger, noteRosterAdded, reminderArgv, rosterReport, rosterState, saveRosterState, sentMessageId, triggerState } from "./scheduler.js";
import { loadedRun, rosterPeople, storeFor } from "./workspace.js";

/** The day it is in the run's timezone: an order's last day is the run's day, not UTC's. */
const today = (now, run) => localDate(new Date(now).toISOString(), run?.timezone);

const bundleOf = (workspace, runId) => {
  const loaded = loadedRun(workspace, runId);
  const run = runById(loaded.bundle).get(runId);
  return { bundle: loaded.bundle, run, courseTitle: loaded.bundle.course?.title ?? "" };
};

// ---------------------------------------------------------------- POL-12

/**
 * The class list's open questions: students the unattended sync found close
 * to someone enrolled (held until the professor says it is them), and
 * students no longer in Canvas (still active until the professor drops them
 * or keeps them). Names only when the pane shows names.
 */
export const classListOf = (bundle, runId, { names = false } = {}) => {
  const state = rosterState(runId);
  const people = names ? rosterPeople() || {} : {};
  const nameOf = (student) => (people[student] && people[student].name ? String(people[student].name) : null);
  const enrolled = (bundle.enrollments ?? []).filter((entry) => entry.course_version_id === runId);
  const active = new Set(enrolled.filter((entry) => entry.status === "active").map((entry) => entry.student_id));
  return {
    last: state.at ? { at: state.at, ok: state.ok, error: state.error } : null,
    uncommitted: state.uncommitted,
    held: state.held
      .filter((entry) => active.has(entry.student))
      .map((entry) => ({ canvas_id: String(entry.canvas_id), student: entry.student, group: entry.group ?? null, name: nameOf(entry.student) })),
    missing: enrolled
      .filter((entry) => entry.status === "active" && entry.lms && entry.lms.in_course === false)
      .filter((entry) => state.kept[entry.student_id] !== entry.lms.since)
      .map((entry) => ({ student: entry.student_id, since: entry.lms.since, group: entry.group ?? null, name: nameOf(entry.student_id) })),
  };
};

const STUDENT = /^STUDENT-[A-Z0-9]+$/;

/** "Yes, it's them": a held close match, linked and brought in by an unattended sync with --link, as a press. */
export const rosterLink = async (root, runId, body) => {
  const canvasId = String(body.canvas_id ?? "");
  const student = String(body.student ?? "");
  if (!/^\d+$/.test(canvasId) || !STUDENT.test(student)) return { error: "Which student?" };
  if (!rosterState(runId).held.some((entry) => String(entry.canvas_id) === canvasId && entry.student === student)) {
    return { error: "That match is not waiting any more. The next sync shows it again if it still stands." };
  }
  const result = await runScans(["roster", "sync", "--run", runId, "--unattended", "--link", `${canvasId}=${student}`], root);
  const report = rosterReport(result.output);
  if (result.ok && report) {
    saveRosterState(runId, { held: report.held ?? [] });
    // Newcomers Canvas showed meanwhile came in with it: noted, with Undo, like the schedule's.
    noteRosterAdded(runId, (report.added ?? []).filter((id) => id !== student), { by: { trigger: "roster:link" } });
  }
  return result.ok ? { ok: true, output: `Linked Canvas user ${canvasId} to ${student}.` } : { error: String(result.output || result.error || "").split("\n").slice(-3).join(" ") };
};

/** "Mark dropped": the professor's word, one student (`roster drop`, held by the CLI). */
export const rosterDrop = async (root, runId, body) => {
  const student = String(body.student ?? "");
  if (!STUDENT.test(student)) return { error: "Which student?" };
  return runScans(["roster", "drop", runId, "--student", student], root);
};

/** "Keep": not asked again about this absence; a later one (another date) asks again. */
export const rosterKeep = (workspace, runId, body) => {
  const student = String(body.student ?? "");
  if (!STUDENT.test(student)) return { error: "Which student?" };
  const { bundle } = bundleOf(workspace, runId);
  const entry = (bundle.enrollments ?? []).find((row) => row.course_version_id === runId && row.student_id === student);
  if (!entry?.lms || entry.lms.in_course !== false) return { error: "That student is not missing from Canvas." };
  saveRosterState(runId, { kept: { ...rosterState(runId).kept, [student]: entry.lms.since } });
  return { ok: true };
};

/** `{ proposals, did, orders, reminder, roster }` for one run. */
export const assistantDocument = (workspace, runId, now = Date.now(), { names = false } = {}) => {
  const { bundle, run, courseTitle } = bundleOf(workspace, runId);
  const state = triggerState(runId);
  const did = didOf(runId, 30);
  const doneBy = new Set(did.map((line) => line.by?.trigger).filter(Boolean));
  const order = standingOrder("reminder.deadline", runId, today(now, run));
  const proposals = standingTriggers(bundle, runId, now)
    .filter((trigger) => !state.dismissed[trigger.key])
    .filter((trigger) => trigger.kind !== "reminder" || (!state.sent[trigger.key] && !doneBy.has(trigger.key)))
    .map((trigger) => {
      const base = { key: trigger.key, kind: trigger.kind, title: trigger.title, detail: trigger.detail, until: new Date(trigger.until).toISOString() };
      if (trigger.kind !== "reminder") return { ...base, prompt: trigger.prompt };
      let text = null;
      try {
        text = reminderArgv(trigger, run, order?.template ?? DEFAULT_REMINDER_TEMPLATE, courseTitle)[4];
      } catch (error) {
        text = `The template cannot be filled: ${error.message}`;
      }
      // An order covering this offset sends it on the next tick by itself.
      return { ...base, text, by_order: Boolean(order && order.hours.includes(trigger.hours)) };
    });
  return {
    proposals,
    // POL-8: changes the assistant proposed to accepted records, kept beside them.
    changes: proposalsIn(bundle).map((line) => ({
      collection: line.collection,
      record: line.record,
      title: line.title,
      stale: line.stale,
      ...line.proposal,
    })),
    did,
    roster: classListOf(bundle, runId, { names }),
    orders: listOrders(runId).filter((entry) => !entry.revoked_at),
    reminder: {
      default_template: DEFAULT_REMINDER_TEMPLATE,
      fields: TEMPLATE_FIELDS,
      hours: REMINDER_HOURS,
      run_ends: run?.end_date ?? null,
      sample: (() => {
        try {
          return reminderText(order?.template ?? DEFAULT_REMINDER_TEMPLATE, { title: "HW 1", due: new Date(now + 2 * 86_400_000).toISOString(), hours: 48, course: courseTitle }, run?.timezone);
        } catch (error) {
          return String(error.message);
        }
      })(),
    },
  };
};

/** Send a standing reminder now, as the professor's press. */
export const sendReminder = async (workspace, root, runId, key, now = Date.now()) => {
  const { bundle, run, courseTitle } = bundleOf(workspace, runId);
  const trigger = standingTriggers(bundle, runId, now).find((candidate) => candidate.key === key && candidate.kind === "reminder");
  if (!trigger) return { error: "That reminder no longer stands: its deadline has passed, or it was changed." };
  if (triggerState(runId).sent[key]) return { error: "That reminder has already been sent." };
  const order = standingOrder("reminder.deadline", runId, today(now, run));
  let argv;
  try {
    argv = reminderArgv(trigger, run, order?.template ?? DEFAULT_REMINDER_TEMPLATE, courseTitle);
  } catch (error) {
    return { error: String(error.message) };
  }
  const result = await runScans(argv, root);
  if (result.ok) {
    markTrigger(runId, key, "fired", null);
    markTrigger(runId, key, "sent", sentMessageId(result.output) ?? "sent");
  }
  return result;
};

export const dismissProposal = (runId, key) => {
  if (!/^[a-z_]+:[A-Za-z0-9_.-]+(:\d+h:\d+)?$/.test(key)) return { error: "Which proposal?" };
  markTrigger(runId, key, "dismissed", null);
  return { ok: true };
};

export const giveReminderOrder = (runId, workspace, body) => {
  const { run } = bundleOf(workspace, runId);
  const template = String(body.template ?? "").trim();
  const hours = (Array.isArray(body.hours) ? body.hours : REMINDER_HOURS).map(Number).filter((hour) => REMINDER_HOURS.includes(hour));
  if (!hours.length) return { error: "Choose 48 hours, 24 hours or both." };
  try {
    reminderText(template, { title: "x", due: new Date().toISOString(), hours: 24, course: "x" }, run?.timezone);
  } catch (error) {
    return { error: String(error.message) };
  }
  const until = typeof body.until === "string" && body.until ? body.until : run?.end_date;
  try {
    return { order: giveOrder({ action: "reminder.deadline", run: runId, template, hours, until }) };
  } catch (error) {
    return { error: String(error.message) };
  }
};

export const revokeStandingOrder = (runId, id) => {
  const order = listOrders(runId).find((entry) => entry.id === id);
  if (!order) return { error: "No such order for this run." };
  return { order: revokeOrder(id) };
};

/**
 * The one Undo there is: delete a reminder's message, rebuilt here from the
 * message id alone. The file's argv is never run as it stands — in Claude
 * Code the assistant's shell can write `~/.ainar`, and a line whose button
 * says "Delete the message" must not be able to carry `lms push … --confirm`
 * into a signed press.
 */
export const undoArgv = (runId, did) => {
  const argv = did?.undo?.argv;
  // POL-12: students an unattended sync added, taken back. Pseudonyms only.
  if (Array.isArray(argv) && argv.length === 5 && argv[0] === "roster" && argv[1] === "unadd" && argv[2] === runId && argv[3] === "--student") {
    const students = String(argv[4]).split(",");
    return students.length && students.every((student) => STUDENT.test(student)) ? ["roster", "unadd", runId, "--student", students.join(",")] : null;
  }
  if (!Array.isArray(argv) || argv.length !== 6) return null;
  const [command, target, run, flag, messageId, confirm] = argv;
  if (command !== "publish" || target !== "telegram" || run !== runId || flag !== "--delete" || confirm !== "--confirm") return null;
  if (!/^\d+$/.test(String(messageId))) return null;
  return ["publish", "telegram", runId, "--delete", String(messageId), "--confirm"];
};

/** Run a line's Undo as the professor's press, and note what Telegram (or the CLI) said. */
export const undoDid = async (root, runId, id) => {
  const did = didById(runId, id);
  if (!did) return { error: "No such line." };
  if (!did.undo) return { error: did.no_undo ?? "This has no Undo." };
  if (did.undone?.ok) return { error: "Already undone." };
  // POL-11: a turn's commit, reverted. Only a commit the harness made for the assistant (course-git.js).
  const undo = did.undo.argv;
  if (Array.isArray(undo) && undo.length === 3 && undo[0] === "git" && undo[1] === "revert") {
    const result = await revertCommit(root, String(undo[2]));
    noteUndone(runId, id, result.ok, result.output);
    return result.ok ? { ok: true, output: result.output } : { error: result.output };
  }
  const argv = undoArgv(runId, did);
  if (!argv) return { error: "This line's Undo is not one the pane knows, so it is not run." };
  const result = await runScans(argv, root);
  noteUndone(runId, id, Boolean(result.ok), String(result.output ?? result.error ?? ""));
  return result;
};

// ---------------------------------------------------------------- POL-8

/** Fields that put a thing on the calendar, held to Planning's own guards. */
const DATED = { assessments: ["opens_at", "due_at", "closes_at"], activities: ["scheduled_at"] };
const IMPACT_KIND = { modules: "module", assessments: "assessment" };

/**
 * Why this proposal may not be applied from here, or null. The same walls the
 * pane's own writes keep (plan-writes.js): work with results keeps its dates,
 * and nothing in a week already taught moves, or moves into one. A proposal
 * is not a way round them; such a change is made in Planning, where the
 * warning is read and can be overridden.
 */
const guardOf = (bundle, runId, line) => {
  const locks = planLocks(bundle, runId);
  const dated = line.proposal.changes.filter((change) => (DATED[line.collection] ?? []).includes(change.field));
  if (dated.length && line.collection === "assessments" && locks.results.has(line.record)) {
    return `${line.record} already has results; its dates stay as they are.`;
  }
  for (const change of dated) {
    if (taught(locks, change.from) || taught(locks, change.to)) {
      return `That moves ${change.field} in or into a week already taught. Make it in Planning, where you can override it.`;
    }
  }
  const week = line.proposal.changes.find((change) => change.field === "week");
  if (week && locks.currentWeek && [week.from, week.to].some((value) => Number(value) < locks.currentWeek)) {
    return "That moves a topic in or into a week already taught. Make it in Planning.";
  }
  return null;
};

const proposalLine = (bundle, body) => {
  const collection = String(body?.collection ?? "");
  const record = String(body?.record ?? "");
  const id = String(body?.proposal ?? "");
  if (!/^RP-[0-9A-F]{8}$/.test(id)) return { error: "Which proposal?" };
  const line = proposalsIn(bundle).find((entry) => entry.collection === collection && entry.record === record && entry.proposal.id === id);
  return line ? { line } : { error: "That proposal is no longer there." };
};

/** Accept a proposed change, as the professor's press: through the guards, then applied with its removal. */
export const acceptChange = (workspace, root, runId, body) => {
  const { bundle } = bundleOf(workspace, runId);
  const found = proposalLine(bundle, body);
  if (found.error) return found;
  const { line } = found;
  if (line.stale.length) return { error: `${line.stale.join(", ")} changed since this was proposed. Reject it; the assistant can propose again.` };
  const refused = guardOf(bundle, runId, line);
  if (refused) return { error: refused };
  try {
    const { changes } = applyRecordProposal({ root, bundle, collection: line.collection, id: line.record, proposal: line.proposal.id, store: workspace.store });
    const kind = IMPACT_KIND[line.collection];
    // What else points at it, for the professor (and the session) to weigh.
    const followed = kind ? recordImpact(bundle, runId, kind, line.record) : null;
    return { accepted: line.proposal.id, record: line.record, changes, impact: followed ? describeRecordImpact(followed) : [] };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
};

/** Reject a proposed change: it is removed, and the record stays as it is. */
export const rejectChange = (workspace, root, runId, body) => {
  const { bundle } = bundleOf(workspace, runId);
  const found = proposalLine(bundle, body);
  if (found.error) return found;
  try {
    dropRecordProposal({ root, bundle, collection: found.line.collection, id: found.line.record, proposal: found.line.proposal.id, store: workspace.store });
    return { rejected: found.line.proposal.id };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
};

// ---------------------------------------------------------------- POL-11

/**
 * A turn's commit, as a line in "What I did" for each course it touched —
 * under the course's run that is on now, else its latest. Undo reverts it.
 */
export const noteCommit = ({ root, commit, paths, courses, sessionId, title }, now = Date.now()) => {
  const workspace = new Workspace(storeFor(root), "session");
  for (const courseId of courses) {
    let runs = [];
    try {
      runs = [...runById(workspace.load(courseId).bundle).values()];
    } catch {
      continue;
    }
    const day = new Date(now).toISOString().slice(0, 10);
    const run = runs.find((entry) => entry.start_date <= day && day <= entry.end_date) ?? runs.sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))[0];
    if (!run) continue;
    const mine = paths.filter((path) => path.includes(`/${courseId}/`));
    noteDid({
      run: run.course_version_id,
      by: { session: sessionId },
      action: "course.commit",
      title: `Committed my work${title ? ` in «${title}»` : ""}: ${mine.length} file${mine.length === 1 ? "" : "s"}`,
      detail: `${commit.slice(0, 7)} · ${mine.slice(0, 4).map((path) => path.split("/").slice(-2).join("/")).join(", ")}${mine.length > 4 ? ", …" : ""}`,
      undo: { argv: ["git", "revert", commit], label: "Revert" },
    });
  }
};
