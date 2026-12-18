/**
 * What the assistant may do alone, and what waits on the professor's word
 * (POL-1, E46). docs/AGENT-MATRIX.md is the table argued over with the
 * professor; this is the part of it the harness checks, as data. Changing a
 * level is changing a line here.
 *
 * Levels:
 *
 *   silent   the assistant does it and notes it
 *   report   it does it and says so, with Undo ("What I did", POL-7)
 *   word     it prepares everything and acts on the professor's word: a press
 *            in the pane, or a request in chat (POL-5). Never on silence.
 *   never    not the assistant's, whoever asks
 *
 * `enforced` says, honestly, what holds a rule today:
 *
 *   press    the CLI refuses unless the pane signed the command (press.ts)
 *   prompt   only the persona and the skills say so. For a `word` action this
 *            means the chat request is the word and nothing checks it yet;
 *            POL-5 checks it, and POL-3 then moves these to `press`.
 *   sandbox  the operating system's sandbox (DSH) refuses; Claude Code has none
 *            until POL-13
 *
 * Since POL-16 (2026-12-18) the professor's own terminal is not a way to give
 * the word. Only the pane and the chat are.
 *
 * Only the actions the harness can name are here. Most of the matrix's
 * level-0 and level-1 actions are what the skills already do, and need no
 * entry until something checks them.
 */

export type Level = "silent" | "report" | "word" | "never";
export type Enforced = "press" | "prompt" | "sandbox";

export interface Action {
  id: string;
  level: Level;
  enforced: Enforced;
  /** What it is, in the professor's words. */
  title: string;
  /**
   * The CLI command that does it: the leading positional words, and the flags
   * that must all be present for this to be the action (a plan without
   * `--confirm` is not a send).
   */
  cli?: { command: readonly string[]; flags?: readonly string[] };
}

export const ACTIONS: readonly Action[] = [
  // ------------------------------------------------------------ grades: the pane's press
  { id: "grade.decide", level: "word", enforced: "press", title: "Decide or change a mark", cli: { command: ["grade", "decide"] } },
  {
    id: "defence.mark_criterion",
    level: "word",
    enforced: "press",
    title: "Change a mark after a defence",
    cli: { command: ["defence", "mark"], flags: ["--criterion"] },
  },
  { id: "grade.curve", level: "word", enforced: "press", title: "Curve an assessment", cli: { command: ["curve"] } },
  { id: "integrity.open", level: "word", enforced: "press", title: "Open an integrity case", cli: { command: ["integrity", "open"] } },
  { id: "integrity.decide", level: "word", enforced: "press", title: "Decide an integrity case", cli: { command: ["integrity", "decide"] } },
  { id: "decisions.adopt", level: "word", enforced: "press", title: "Adopt the course's decisions into the ledger", cli: { command: ["decisions", "adopt"] } },
  { id: "lms.push", level: "word", enforced: "press", title: "Send grades to Canvas or the grade sheet", cli: { command: ["lms", "push"], flags: ["--confirm"] } },
  {
    id: "lms.send_reports",
    level: "word",
    enforced: "press",
    title: "Send exam reports to students",
    cli: { command: ["lms", "send-reports"], flags: ["--confirm"] },
  },
  { id: "sync.run", level: "word", enforced: "press", title: "Run a sync that writes", cli: { command: ["sync", "run"], flags: ["--confirm"] } },

  // ------------------------------------------------------------ the word, from chat until POL-5
  { id: "rubric.accept", level: "word", enforced: "prompt", title: "Accept a rubric", cli: { command: ["grade", "accept-rubric"] } },
  { id: "publish", level: "word", enforced: "prompt", title: "Publish to students (page, Telegram, homework, Canvas)", cli: { command: ["publish"], flags: ["--confirm"] } },
  {
    id: "homework.publish",
    level: "word",
    enforced: "prompt",
    title: "Create and push a homework repository",
    cli: { command: ["homework", "publish"], flags: ["--confirm"] },
  },
  {
    id: "lms.assignment_push",
    level: "word",
    enforced: "prompt",
    title: "Create or update an assignment in Canvas",
    cli: { command: ["lms", "assignment-push"], flags: ["--confirm"] },
  },
  {
    id: "defence.batch_transcribe",
    level: "word",
    enforced: "prompt",
    title: "Send defence recordings to be transcribed",
    cli: { command: ["defence", "batch"], flags: ["--confirm"] },
  },
  { id: "roster.remove", level: "word", enforced: "prompt", title: "Take a student off the roster" },

  // ------------------------------------------------------------ the assistant's own, agreed 2026-12-18
  { id: "roster.add", level: "report", enforced: "prompt", title: "Add new students found by a roster sync" },
  { id: "course.commit", level: "report", enforced: "prompt", title: "Commit its own drafts to the course's git" },
  { id: "derived.write", level: "silent", enforced: "prompt", title: "Write evidence and roll-ups from accepted decisions" },
  { id: "draft.write", level: "report", enforced: "prompt", title: "Draft any record it may write, marked approval: draft" },
  { id: "propose.change", level: "report", enforced: "prompt", title: "Propose a change to anything, beside the original" },

  // ------------------------------------------------------------ never
  { id: "roster.read", level: "never", enforced: "sandbox", title: "Read the roster with names directly" },
  { id: "credentials.read", level: "never", enforced: "prompt", title: "Read connections.json or .credentials.yaml" },
  { id: "decision.forge", level: "never", enforced: "prompt", title: "Write decided_by or a professor_decision itself" },
  { id: "student.accuse", level: "never", enforced: "prompt", title: "Accuse a student of anything" },
  { id: "workspace.tooling", level: "never", enforced: "prompt", title: "Edit a course's AGENTS.md, skills or scripts" },
];

const byId = new Map(ACTIONS.map((action) => [action.id, action]));

export const actionById = (id: string): Action | undefined => byId.get(id);

/** The action a CLI command line is, or null when it is none the policy names. */
export const actionForCli = (positional: readonly string[], args: readonly string[]): Action | null => {
  for (const action of ACTIONS) {
    if (!action.cli) continue;
    const { command, flags = [] } = action.cli;
    if (!command.every((word, at) => positional[at] === word)) continue;
    if (!flags.every((flag) => args.includes(flag))) continue;
    return action;
  }
  return null;
};

/** The command, as the refusal names it: `grade decide`, `lms push --confirm`. */
export const cliLabel = (action: Action): string =>
  [...(action.cli?.command ?? [action.id]), ...(action.cli?.flags ?? [])].join(" ");
