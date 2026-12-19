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

import { didById, didOf, noteUndone } from "@ainar/core/src/did.ts";
import { giveOrder, listOrders, revokeOrder, standingOrder } from "@ainar/core/src/orders.ts";
import { DEFAULT_REMINDER_TEMPLATE, REMINDER_HOURS, TEMPLATE_FIELDS, reminderText, standingTriggers } from "@ainar/core/src/triggers.ts";
import { runById } from "@ainar/core/src/bundle.ts";
import { localDate } from "@ainar/core/src/dates.ts";

import { runScans } from "./actions.js";
import { markTrigger, reminderArgv, sentMessageId, triggerState } from "./scheduler.js";
import { loadedRun } from "./workspace.js";

/** The day it is in the run's timezone: an order's last day is the run's day, not UTC's. */
const today = (now, run) => localDate(new Date(now).toISOString(), run?.timezone);

const bundleOf = (workspace, runId) => {
  const loaded = loadedRun(workspace, runId);
  const run = runById(loaded.bundle).get(runId);
  return { bundle: loaded.bundle, run, courseTitle: loaded.bundle.course?.title ?? "" };
};

/** `{ proposals, did, orders, reminder }` for one run. */
export const assistantDocument = (workspace, runId, now = Date.now()) => {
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
    did,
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
  const argv = undoArgv(runId, did);
  if (!argv) return { error: "This line's Undo is not one the pane knows, so it is not run." };
  const result = await runScans(argv, root);
  noteUndone(runId, id, Boolean(result.ok), String(result.output ?? result.error ?? ""));
  return result;
};
