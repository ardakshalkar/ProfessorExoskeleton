/**
 * What the assistant may do alone, and what waits on the professor's word
 * (POL-1, E46). docs/AGENT-MATRIX.md is the table argued over with the
 * professor; this is the part of it the harness checks, as data. Changing a
 * level is changing a line here.
 *
 * It is TypeScript rather than the `policy.yaml` the matrix first named, on
 * purpose: the CLI is what reads it, and a file an agent can edit should not
 * be what decides what that agent may do.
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
 *   none     nothing needs holding: reading, previewing
 *
 * Since POL-16 (2026-12-18) the professor's own terminal is not a way to give
 * the word. Only the pane and the chat are.
 *
 * Every surface asks the same question, `mayRun`, of the action a request is:
 *
 *   the CLI            `actionForArgv` on its own command line (press.ts)
 *   the MCP server     `actionForMcp` on each tool call; a tool the policy
 *                      does not name is refused (mcp/server.ts)
 *   the pane           `actionForArgv` on each `ainar` it spawns, which it
 *                      signs as the professor's press (server/actions.js)
 *   Telegram cards     `actionForArgv` on a refused command (telegram/cards.js)
 *
 * `trigger` is when the assistant takes an action up unasked: the matrix's
 * "Сам, когда" column. POL-9 runs them as jobs; here they are only named.
 * A trigger on a `word` action prepares (a draft, a card) and never does: the
 * word is still the professor's.
 */

import { positionalOf } from "./argv.ts";

export type Level = "silent" | "report" | "word" | "never";
export type Enforced = "press" | "prompt" | "sandbox" | "none";

/** What starts a trigger. A closed list, so POL-9 can schedule each one. */
export type Trigger =
  /** `days` or `hours` before a course event. */
  | { before: "session" | "assessment" | "deadline" | "homework.opens"; days?: number; hours?: readonly number[] }
  /** When something has happened. */
  | {
      after:
        | "deadline"
        | "homework.closes"
        | "answers.read"
        | "grade.accepted"
        | "class.misled"
        | "accepted.changed"
        | "defence.sampled"
        | "scans.arrived";
    }
  /** On the harness's schedule (E32). */
  | { schedule: "sync" | "digest" }
  /** At the end of the assistant's session, or of one of its turns. */
  | { end: "session" | "turn" };

export const TRIGGER_EVENTS = {
  before: ["session", "assessment", "deadline", "homework.opens"],
  after: ["deadline", "homework.closes", "answers.read", "grade.accepted", "class.misled", "accepted.changed", "defence.sampled", "scans.arrived"],
  schedule: ["sync", "digest"],
  end: ["session", "turn"],
} as const;

/** One MCP tool call that is this action: the tool, and argument values that must all match. */
export interface McpCall {
  tool: string;
  args?: Readonly<Record<string, unknown>>;
}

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
  /** The MCP tool calls that are this action. */
  mcp?: readonly McpCall[];
  /**
   * When the assistant takes it up unasked, and what it does then: `does` the
   * action, or `prepares` it for the professor's word. A `word` action only
   * ever prepares.
   */
  trigger?: { on: Trigger; then: "does" | "prepares" };
  /**
   * How the professor says it in chat, for the word from chat (POL-5,
   * word.ts). Only an action with this can be granted from chat; since
   * 2026-12-19 that is publishing and sending, never deciding a mark.
   *
   *   verbs  whole words, an order and nothing else: "опубликуй", "publish"
   *   nouns  groups of word beginnings; each group must be in the clause
   *   subs   for a command whose second word chooses what (`publish page`):
   *          the word beginnings that name each one. An unnamed sub is not
   *          granted.
   *   unless word beginnings that make a clause about something else:
   *          "отправь оценки за задание 3" sends marks, not the assignment
   */
  chat?: ChatWords;
}

export interface ChatWords {
  verbs: readonly string[];
  nouns?: readonly (readonly string[])[];
  subs?: Readonly<Record<string, readonly string[]>>;
  unless?: readonly string[];
}

/** Orders, not infinitives: "опубликовать HW3?" asks, "опубликуй HW3" says. */
const PUBLISH = ["опубликуй", "опубликуйте", "публикуй", "публикуйте", "выложи", "выложите", "выкладывай", "опубликуем", "publish", "post"];
const SEND = ["отправь", "отправьте", "отправляй", "отправим", "выгрузи", "выгрузите", "загрузи", "загрузите", "залей", "залейте", "send", "push", "upload"];

/** The course model's read tools (tools/index.ts): reading is the assistant's own. */
const READ_TOOLS = [
  "list_courses",
  "course_context",
  "course_outline",
  "validate_course",
  "assessment_rubric",
  "pending_judgements",
  "gradebook",
  "assessment_blueprint",
  "student",
  "class_progress",
  "action_inbox",
  "calibration",
  "syllabus",
  "alignment_report",
  "model_schema",
  "course_stats",
] as const;

export const ACTIONS: readonly Action[] = [
  // ------------------------------------------------------------ grades: the pane's press
  { id: "grade.decide", level: "word", enforced: "press", title: "Decide or change a mark", cli: { command: ["grade", "decide"] } },
  { id: "grade.spot_check", level: "word", enforced: "press", title: "Draw or skip the spot check before Accept all", cli: { command: ["grade", "spot-check"] } },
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
  {
    id: "lms.push",
    level: "word",
    enforced: "press",
    title: "Send grades to Canvas or the grade sheet",
    cli: { command: ["lms", "push"], flags: ["--confirm"] },
    chat: { verbs: SEND, nouns: [["оценк", "балл", "mark", "grade", "score"]] },
  },
  {
    id: "lms.send_reports",
    level: "word",
    enforced: "press",
    title: "Send exam reports to students",
    cli: { command: ["lms", "send-reports"], flags: ["--confirm"] },
    chat: { verbs: [...SEND, "разошли", "разошлите"], nouns: [["отчёт", "отчет", "report"], ["студент", "student", "экзамен", "exam"]] },
  },
  {
    id: "sync.run",
    level: "word",
    enforced: "press",
    title: "Run a sync that writes",
    cli: { command: ["sync", "run"], flags: ["--confirm"] },
    chat: { verbs: ["синхронизируй", "синхронизируйте", "засинхронизируй", "sync"] },
  },

  // ------------------------------------------------------------ the word: a press, a card, or (POL-5) chat; held by the CLI since POL-3
  { id: "rubric.accept", level: "word", enforced: "press", title: "Accept a rubric", cli: { command: ["grade", "accept-rubric"] } },
  // POL-8: only the pane applies a proposal (its date and week guards are the
  // pane's), so there is no command to hold.
  { id: "proposal.accept", level: "word", enforced: "press", title: "Accept a proposed change to an accepted record" },
  {
    id: "publish",
    level: "word",
    enforced: "press",
    title: "Publish to students (page, Telegram, homework, Canvas)",
    cli: { command: ["publish"], flags: ["--confirm"] },
    chat: {
      verbs: PUBLISH,
      subs: {
        page: ["страниц", "сайт", "page", "site"],
        telegram: ["телеграм", "telegram", "объявлени", "announcement", "канал"],
        homework: ["репозитори", "repo"],
        canvas: ["canvas", "канвас"],
      },
    },
    mcp: [{ tool: "publish_telegram", args: { confirm: true } }],
    trigger: { on: { after: "accepted.changed" }, then: "prepares" },
  },
  // MYC-5: marks and addresses leave this machine, so no word from chat.
  {
    id: "my_course.send",
    level: "word",
    enforced: "press",
    title: "Send every student's own page to the students' site",
    cli: { command: ["my-course", "send"], flags: ["--confirm"] },
  },
  {
    id: "my_course.withdraw",
    level: "word",
    enforced: "press",
    title: "Take a course's student pages off the students' site",
    cli: { command: ["my-course", "withdraw"], flags: ["--confirm"] },
  },
  // MYC-8: with it on, a student's marks go to a model provider when they ask.
  {
    id: "my_course.assistant",
    level: "word",
    enforced: "press",
    title: "Turn the assistant on the students' own pages on or off",
    cli: { command: ["my-course", "assistant"], flags: ["--confirm"] },
  },
  {
    id: "homework.publish",
    level: "word",
    enforced: "press",
    title: "Create and push a homework repository",
    cli: { command: ["homework", "publish"], flags: ["--confirm"] },
    chat: { verbs: PUBLISH, nouns: [["репозитори", "repo"]] },
    trigger: { on: { before: "homework.opens", days: 3 }, then: "prepares" },
  },
  {
    id: "lms.assignment_push",
    level: "word",
    enforced: "press",
    title: "Create or update an assignment in Canvas",
    cli: { command: ["lms", "assignment-push"], flags: ["--confirm"] },
    chat: {
      verbs: [...SEND, ...PUBLISH],
      nouns: [["задани", "assignment"], ["canvas", "канвас"]],
      unless: ["оценк", "балл", "mark", "grade", "score", "отчет", "отчёт", "report"],
    },
    trigger: { on: { after: "accepted.changed" }, then: "prepares" },
  },
  {
    id: "defence.batch_transcribe",
    level: "word",
    enforced: "press",
    title: "Send defence recordings to be transcribed",
    cli: { command: ["defence", "batch"], flags: ["--confirm"] },
    chat: { verbs: SEND, nouns: [["запис", "recording"], ["расшифров", "transcri"]] },
  },
  // POL-12: one student at a time, from Today's "Class list" card; and
  // everyone absent from Canvas at once, which is the same removal.
  { id: "roster.remove", level: "word", enforced: "press", title: "Take a student off the roster", cli: { command: ["roster", "drop"] } },
  {
    id: "roster.drop_absent",
    level: "word",
    enforced: "press",
    title: "Mark everyone absent from Canvas dropped",
    cli: { command: ["roster", "sync"], flags: ["--drop-absent"] },
  },
  // The Undo of an unattended sync's additions, from "What I did".
  { id: "roster.unadd", level: "word", enforced: "press", title: "Take back students a roster sync added", cli: { command: ["roster", "unadd"] } },
  // Who a scanned paper is: the pane's Scans tab. `scan_pile` does not offer
  // it, and the sandbox refuses the shell's write to the submissions folder.
  { id: "scans.assign", level: "word", enforced: "sandbox", title: "Say which student a scanned paper is", cli: { command: ["scans", "assign"] } },
  {
    // Sent as `publish telegram … --confirm`, which the CLI holds (POL-3): by
    // the harness under a standing order (POL-6, orders.ts), else on a card.
    id: "reminder.deadline",
    level: "word",
    enforced: "press",
    title: "Remind students of a deadline in Telegram (or by a standing order, POL-6)",
    trigger: { on: { before: "deadline", hours: [48, 24] }, then: "prepares" },
  },
  {
    id: "defence.invite",
    level: "word",
    enforced: "prompt",
    title: "Invite the sampled students to defend",
    trigger: { on: { after: "defence.sampled" }, then: "prepares" },
  },

  // ------------------------------------------------------------ the assistant's own, agreed 2026-12-18
  {
    id: "roster.add",
    level: "report",
    // POL-12: the harness runs `roster sync --unattended` on its schedule
    // (server/scheduler.js) — daily in a run's first three weeks, weekly
    // after — and notes what it added in "What I did", with Undo.
    enforced: "none",
    title: "Add new students found by a roster sync",
    trigger: { on: { schedule: "sync" }, then: "does" },
  },
  {
    id: "course.commit",
    level: "report",
    // POL-11: the harness commits, not the assistant (plugins/dsh-professor-pane/server/course-git.js).
    enforced: "none",
    title: "Commit its own drafts to the course's git",
    // Decided 2026-12-19: each turn, so an Undo takes back one step.
    trigger: { on: { end: "turn" }, then: "does" },
  },
  {
    id: "derived.write",
    level: "silent",
    enforced: "prompt",
    title: "Write evidence and roll-ups from accepted decisions",
    trigger: { on: { after: "grade.accepted" }, then: "does" },
  },
  { id: "draft.write", level: "report", enforced: "prompt", title: "Draft any record it may write, marked approval: draft" },
  {
    id: "propose.change",
    level: "report",
    enforced: "prompt",
    title: "Propose a change to anything, beside the original",
    // POL-8: kept on the record (`extensions.proposals`); the record is unchanged.
    cli: { command: ["propose"] },
    trigger: { on: { after: "class.misled" }, then: "does" },
  },
  {
    id: "materials.draft",
    level: "report",
    enforced: "prompt",
    title: "Draft a session's material when it has none",
    // Decided 2026-12-19: a trigger proposes; the professor starts the work.
    trigger: { on: { before: "session", days: 7 }, then: "prepares" },
  },
  {
    id: "assessment.draft",
    level: "report",
    enforced: "prompt",
    title: "Draft an assessment's questions when it has none",
    trigger: { on: { before: "assessment", days: 14 }, then: "prepares" },
  },
  {
    id: "submissions.pull",
    level: "silent",
    enforced: "prompt",
    title: "Pull the submitted work after a deadline",
    trigger: { on: { after: "deadline" }, then: "prepares" },
  },
  {
    id: "marks.suggest",
    level: "silent",
    enforced: "prompt",
    title: "Suggest marks for the answers read",
    trigger: { on: { after: "answers.read" }, then: "does" },
  },
  {
    // `scan_pile`'s steps (plugins/dsh-professor-scan-steps); `scans assign`
    // above is matched first.
    id: "scans.sort",
    level: "silent",
    enforced: "prompt",
    title: "File, split and name a pile of scanned papers",
    cli: { command: ["scans"] },
    trigger: { on: { after: "scans.arrived" }, then: "does" },
  },
  {
    id: "defence.sample",
    level: "report",
    enforced: "prompt",
    title: "Draw who defends a homework, with the seed recorded",
    trigger: { on: { after: "homework.closes" }, then: "prepares" },
  },

  // ------------------------------------------------------------ reading and previewing
  { id: "course.read", level: "silent", enforced: "none", title: "Read the course, its records and pseudonyms", mcp: READ_TOOLS.map((tool) => ({ tool })) },
  {
    id: "telegram.preview",
    level: "silent",
    enforced: "none",
    title: "Preview an announcement and the channel it would go to",
    // Any call that is not `confirm: true`, which `publish` above matches first.
    mcp: [{ tool: "publish_telegram" }],
  },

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

/** The action an `ainar` argv (what follows the script) is, read as the CLI reads it. */
export const actionForArgv = (argv: readonly string[]): Action | null => actionForCli(positionalOf(argv), argv);

/**
 * The action an MCP tool call is, or null when the policy names no such call.
 * An entry that pins arguments (`confirm: true`) is the call only when every
 * pinned value is exactly that; the first entry that fits wins, so a narrow
 * entry comes before the tool's catch-all.
 */
export const actionForMcp = (tool: string, args: Readonly<Record<string, unknown>> = {}): Action | null => {
  for (const action of ACTIONS) {
    for (const call of action.mcp ?? []) {
      if (call.tool !== tool) continue;
      const pinned = Object.entries(call.args ?? {});
      if (pinned.every(([name, value]) => args[name] === value)) return action;
    }
  }
  return null;
};

/** The command, as the refusal names it: `grade decide`, `lms push --confirm`. */
export const cliLabel = (action: Action): string =>
  [...(action.cli?.command ?? [action.id]), ...(action.cli?.flags ?? [])].join(" ");

export type Verdict = { ok: true } | { ok: false; why: string };

/**
 * How the professor's word reached a command: `press`, signed by the pane (or
 * a Telegram card's tap, which the harness signs the same way); `grant`, a
 * request in chat the harness read and signed (POL-5, word.ts) and that names
 * this command; null when nothing carries it.
 */
export type Via = "press" | "grant" | null;

/**
 * Whether an action may run, asked by whoever is about to run it.
 *
 * What this refuses is exactly what is held by code today: `never`, and a
 * `word` action `enforced: "press"` that carries neither a press nor, for an
 * action the professor may give in chat (`chat`), a grant. A `word` action
 * held only by prompt passes, as it does now; POL-3 moves those to `press`,
 * here, for every surface at once.
 */
export const mayRun = (action: Action, via: Via): Verdict => {
  if (action.level === "never") return { ok: false, why: `"${action.title}" is never the assistant's, whoever asks` };
  if (action.level === "word" && action.enforced === "press") {
    if (via === "press") return { ok: true };
    if (via === "grant" && action.chat) return { ok: true };
    return {
      ok: false,
      why: action.chat
        ? `"${action.title}" runs only on the professor's word: pressed in the pane, or asked for in chat by name`
        : `"${action.title}" runs only on the professor's word, pressed in the pane`,
    };
  }
  return { ok: true };
};
