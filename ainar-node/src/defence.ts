/**
 * Preparing an oral defence of a homework fork.
 *
 * BACKLOG E26: DEF-2, DEF-3 with VIV-1. The professor presses *Start defence*
 * beside a student's submission in the pane, and two things happen, split the
 * way the Scans tab splits reading from judging:
 *
 * 1. **`ainar defence prepare`**, run by the pane in the harness's own process:
 *    clone the repository the student handed in and pin it to the code as it
 *    was at the hand-in. No judgement, so no model.
 * 2. **`/defend-submission`**, sent into the open session: the model the
 *    professor is already talking to reads that code (`ainar defence code`)
 *    against the brief and the rubric and drafts the questions, which
 *    `ainar defence questions --from` checks and writes. Whichever model the
 *    session runs drafts them; nothing here calls one.
 *
 * Where each half lives, and why it is two places:
 *
 *     ~/.ainar/submissions/<RUN>/<ASSESSMENT>/<STUDENT>/defence/
 *       repo/        the clone, detached at the pinned commit
 *       pin.yaml     which commit, and why that one
 *     <workspace>/output/<RUN>/defence/<ASSESSMENT>/<STUDENT>.yaml
 *                  the questions
 *
 * The clone is the student's work and stays with the rest of it in the private
 * folder; seventy-four clones do not belong in a synced workspace. The
 * questions are pseudonymous drafts, like an Evaluation, and the session's
 * sandbox can write `output/` without asking — it can never write `~/.ainar`,
 * so questions kept there would cost the professor an approval per student.
 * When DEF-4 records spoken answers, those go to the private folder, written
 * by the pane.
 *
 * Which commit. The last one at or before `submitted_at`, when the submission
 * has a time — a student who keeps pushing after the deadline is defended on
 * what they handed in (LAT-2's rule). Without a time, the head of the default
 * branch, and `pin.yaml` says so.
 *
 * Every question is `approval: draft`. The professor edits or cuts them before
 * asking any (VIV-4); writing over questions already there is refused unless
 * forced, because those may be the professor's edits.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { parse, stringify } from "yaml";
import { type CourseBundle, enrolledIn } from "./bundle.ts";
import { pulledSubmissionId } from "./lms/pull.ts";
import { type CourseStore, writeStore } from "./store/course.ts";
import { parseReply } from "./scan-read.ts";
import { evaluationId } from "./grade-board.ts";
import { ensureLocal } from "./storage/resolve.ts";
import { type Range, type Segment, type Transcriber, type Transcript, labelSpeakers, studentWords } from "./transcribe.ts";
import { writeFileWhole } from "./write-file.ts";

const execFileAsync = promisify(execFile);

// --------------------------------------------------------------------------
// Where
// --------------------------------------------------------------------------

export interface DefencePlace {
  /** The private submissions folder the rest are under, for `ensureLocal`. */
  submissions: string;
  /** `~/.ainar/submissions/<RUN>/<ASSESSMENT>/<STUDENT>/defence` */
  dir: string;
  repo: string;
  pin: string;
  /** The recordings, one file per take. Private: a student's voice. */
  answers: string;
  /** What was asked and answered, with each transcript. Private for the same reason. */
  session: string;
  /** `<workspace>/output/<RUN>/defence/<ASSESSMENT>/<STUDENT>.yaml` */
  questions: string;
}

export const defencePlace = (
  submissions: string,
  root: string,
  runId: string,
  assessmentId: string,
  studentId: string,
): DefencePlace => {
  const dir = join(submissions, runId, assessmentId, studentId, "defence");
  return {
    submissions,
    dir,
    repo: join(dir, "repo"),
    pin: join(dir, "pin.yaml"),
    answers: join(dir, "answers"),
    session: join(dir, "session.yaml"),
    questions: join(root, "output", runId, "defence", assessmentId, `${studentId}.yaml`),
  };
};

// --------------------------------------------------------------------------
// The repository
// --------------------------------------------------------------------------

/**
 * The repository a handed-in link names, as a URL `git clone` can take.
 *
 * Only `https`. A `file://` or a local path would have the clone read this
 * machine, and an `ssh` URL needs a key the harness should not be lending to
 * whatever a student typed. A GitHub link to a page inside the repository —
 * `/tree/main/src`, `/blob/…` — is cut back to the repository itself, because
 * that is what students paste.
 */
export const repoUrl = (handedIn: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(handedIn.trim());
  } catch {
    throw new Error(`"${handedIn}" is not a link to a repository`);
  }
  if (parsed.protocol !== "https:") throw new Error(`${handedIn}: only https links are cloned`);
  if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
    throw new Error(`${handedIn}: a link to this machine is not a student's repository`);
  }
  if (parsed.hostname === "github.com" || parsed.hostname === "www.github.com") {
    const [owner, name] = parsed.pathname.split("/").filter(Boolean);
    if (!owner || !name) throw new Error(`${handedIn}: names no repository (expected github.com/<owner>/<repo>)`);
    return `https://github.com/${owner}/${name.replace(/\.git$/, "")}`;
  }
  parsed.hash = "";
  parsed.search = "";
  return parsed.toString().replace(/\/+$/, "");
};

export type Git = (args: string[], cwd?: string) => Promise<string>;

/** `git`, never prompting: a private or missing repository fails rather than waits for a password. */
export const runGit: Git = async (args, cwd) => {
  // Long paths on: the clone sits four folders deep in the submissions folder,
  // and on Windows a student's nested project then passes 260 characters.
  const { stdout } = await execFileAsync("git", ["-c", "core.longpaths=true", ...args], {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 300000,
  });
  return stdout.trim();
};

export interface Pin {
  url: string;
  commit: string;
  committed_at: string | null;
  head: string;
  /** `submitted_at` when the commit was chosen by the hand-in time, else `head`. */
  pinned_by: "submitted_at" | "head";
  cloned_at: string;
  /** Why the head was used although there was a hand-in time. */
  note?: string;
}

/**
 * Clone `url` into `place.repo` and detach it at the code as handed in.
 *
 * A blobless clone: every commit, so the hand-in commit can be found, and the
 * file contents of only the one checked out. An existing clone is reused with
 * its pin unless `refresh` — the questions cite that commit, and moving it
 * under them would make the line numbers point at different code.
 */
export const cloneAtHandIn = async (options: {
  url: string;
  repoDir: string;
  submittedAt?: string | null;
  refresh?: boolean;
  previous?: Pin | null;
  git?: Git;
  now?: Date;
}): Promise<Pin> => {
  const git = options.git ?? runGit;
  const url = repoUrl(options.url);
  if (existsSync(join(options.repoDir, ".git")) && options.previous && !options.refresh && options.previous.url === url) {
    return options.previous;
  }
  rmSync(options.repoDir, { recursive: true, force: true });
  mkdirSync(join(options.repoDir, ".."), { recursive: true });
  try {
    await git(["clone", "--quiet", "--filter=blob:none", "--no-checkout", url, options.repoDir]);
  } catch (error) {
    throw new Error(
      `could not clone ${url}: ${String((error as any)?.stderr ?? (error as Error).message).trim().split("\n").pop()} ` +
        "— is the fork public, and is the link the repository?",
    );
  }
  const head = await git(["rev-parse", "HEAD"], options.repoDir);
  let commit = head;
  let pinnedBy: Pin["pinned_by"] = "head";
  let note: string | undefined;
  if (options.submittedAt) {
    const before = await git(["rev-list", "-1", `--before=${options.submittedAt}`, "HEAD"], options.repoDir);
    if (before) {
      commit = before;
      pinnedBy = "submitted_at";
    } else {
      // The link was handed in before anything was pushed. The head is all
      // there is to defend, and the professor should know it came later.
      note = `no commit at or before the hand-in (${options.submittedAt}); every commit came after it`;
    }
  }
  await git(["checkout", "--quiet", "--detach", commit], options.repoDir);
  const committedAt = (await git(["show", "-s", "--format=%cI", commit], options.repoDir)) || null;
  return {
    url,
    commit,
    committed_at: committedAt,
    head,
    pinned_by: pinnedBy,
    cloned_at: (options.now ?? new Date()).toISOString(),
    ...(note ? { note } : {}),
  };
};

// --------------------------------------------------------------------------
// The code, as the session's model reads it
// --------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  ".git", "node_modules", "__pycache__", ".venv", "venv", "env", ".ipynb_checkpoints",
  "dist", "build", ".idea", ".vscode", ".pytest_cache", ".mypy_cache", "site-packages",
]);

const CODE = new Set([
  ".py", ".ipynb", ".r", ".rmd", ".jl", ".m", ".js", ".ts", ".jsx", ".tsx", ".java", ".kt",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".go", ".rs", ".rb", ".php", ".scala", ".sql", ".sh",
  ".html", ".css", ".vue", ".svelte",
]);
const PROSE = new Set([".md", ".txt", ".rst"]);
const CONFIG = new Set([".toml", ".cfg", ".ini", ".yaml", ".yml"]);

export interface CodeFile {
  path: string;
  /** Numbered lines, so a question can cite `lines: 12-30` and mean it. */
  text: string;
  lines: number;
}

/** A notebook as its cells' source, numbered as one file; outputs are left out. */
export const notebookSource = (raw: string): string => {
  const notebook = JSON.parse(raw);
  return (notebook.cells ?? [])
    .map((cell: any, index: number) => {
      const source = Array.isArray(cell.source) ? cell.source.join("") : String(cell.source ?? "");
      return `# ── cell ${index + 1} (${cell.cell_type ?? "?"}) ──\n${source}`;
    })
    .join("\n\n");
};

const numbered = (text: string): { text: string; lines: number } => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const width = String(lines.length).length;
  return { text: lines.map((line, index) => `${String(index + 1).padStart(width)}│ ${line}`).join("\n"), lines: lines.length };
};

/**
 * The repository's readable files, code first, inside a character budget.
 *
 * Code before prose before configuration, and the student's own files before
 * anything that looks vendored. What does not fit is listed by name, so the
 * model knows it exists and the professor can see what was not read.
 */
export const collectCode = (
  repoDir: string,
  budget = 160_000,
  perFile = 40_000,
): { files: CodeFile[]; unread: string[] } => {
  const found: { path: string; rank: number; size: number }[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 8) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), depth + 1);
        continue;
      }
      const full = join(dir, entry.name);
      const extension = extname(entry.name).toLowerCase();
      const rank = CODE.has(extension) ? 0 : PROSE.has(extension) ? 1 : CONFIG.has(extension) ? 2 : -1;
      if (rank < 0) continue;
      found.push({ path: relative(repoDir, full).split(sep).join("/"), rank, size: statSync(full).size });
    }
  };
  walk(repoDir, 0);
  found.sort((a, b) => a.rank - b.rank || a.size - b.size || a.path.localeCompare(b.path));

  const files: CodeFile[] = [];
  const unread: string[] = [];
  let used = 0;
  for (const entry of found) {
    let raw: string;
    try {
      raw = readFileSync(join(repoDir, entry.path), "utf-8");
      if (entry.path.toLowerCase().endsWith(".ipynb")) raw = notebookSource(raw);
    } catch {
      unread.push(entry.path);
      continue;
    }
    const { text, lines } = numbered(raw);
    if (text.length > perFile || used + text.length > budget) {
      unread.push(entry.path);
      continue;
    }
    files.push({ path: entry.path, text, lines });
    used += text.length;
  }
  return { files, unread };
};

/**
 * Everything the drafting needs, as one text: the brief, the rubric, and the
 * code with its lines numbered. `ainar defence code` prints it, so the
 * session's model reads the clone without reading the private folder itself.
 */
export const codeDigest = (context: {
  title: string;
  assessmentId: string;
  studentId: string;
  brief: string | null;
  criteria: Criterion[];
  pin: Pin;
  files: CodeFile[];
  unread: string[];
}): string =>
  [
    `# ${context.title} (${context.assessmentId}) — ${context.studentId}`,
    `Repository: ${context.pin.url}`,
    `Commit: ${context.pin.commit}` +
      (context.pin.pinned_by === "submitted_at"
        ? ` (the last commit at or before the hand-in${context.pin.committed_at ? `, committed ${context.pin.committed_at}` : ""})`
        : ` (the head of the default branch: ${context.pin.note ?? "the submission has no time"})`) +
      (context.pin.head !== context.pin.commit ? `. The fork has moved on since, to ${context.pin.head.slice(0, 7)}.` : ""),
    "",
    "## Brief",
    context.brief?.trim() || "(no brief on record)",
    "",
    "## Rubric criteria",
    context.criteria.length
      ? context.criteria
          .map((c) => `- ${c.criterion_id}: ${c.title}${c.description ? ` — ${c.description}` : ""}`)
          .join("\n")
      : "(no rubric on record: leave criterion_id null)",
    "",
    "## Code (line numbers are this commit's)",
    ...context.files.map((file) => `\n=== ${file.path} (${file.lines} lines) ===\n${file.text}`),
    ...(context.unread.length ? ["", `## In the repository, not shown\n${context.unread.join("\n")}`] : []),
  ].join("\n");

// --------------------------------------------------------------------------
// The questions
// --------------------------------------------------------------------------

export interface Criterion {
  criterion_id: string;
  title: string;
  description?: string | null;
  maximum_score?: number;
}

export interface Question {
  id: string;
  /** `follow_up`: asked after an answer, about that answer; `follows` names the question. */
  /** `whole`: Q0, the whole defence in one recording, the professor asking as they go. */
  kind: "opening" | "probe" | "follow_up" | "whole";
  follows?: string;
  text: string;
  criterion_id: string | null;
  why: string;
  evidence: { path: string; lines: string }[];
  approval: "draft";
}

/**
 * Drafted questions, checked rather than trusted.
 *
 * A criterion the rubric does not have becomes null, and a citation of a file
 * that was not in the code shown is dropped, each with a note: a question is still worth
 * asking when its reference was wrong, but a wrong reference must not reach
 * the professor looking like a right one.
 */
export const checkQuestions = (
  reply: any,
  criteria: Criterion[],
  files: CodeFile[],
  /** Questions already asked: appended ones number after them, and may follow one of them. */
  existing: Question[] = [],
): { questions: Question[]; notes: string[] } => {
  const notes: string[] = [];
  const known = new Set(criteria.map((c) => c.criterion_id));
  const lengths = new Map(files.map((f) => [f.path, f.lines]));
  const raw = Array.isArray(reply?.questions) ? reply.questions : [];
  const questions: Question[] = [];
  for (const entry of raw) {
    const text = String(entry?.text ?? "").trim();
    if (!text) continue;
    const id = `Q${existing.length + questions.length + 1}`;
    let criterion = entry?.criterion_id ? String(entry.criterion_id) : null;
    if (criterion && !known.has(criterion)) {
      notes.push(`${id}: criterion ${criterion} is not in the rubric, left unset`);
      criterion = null;
    }
    const evidence: Question["evidence"] = [];
    for (const cite of Array.isArray(entry?.evidence) ? entry.evidence : []) {
      const path = String(cite?.path ?? "");
      const lines = String(cite?.lines ?? "").trim();
      const length = lengths.get(path);
      const first = Number(/^(\d+)/.exec(lines)?.[1] ?? NaN);
      if (length === undefined) {
        notes.push(`${id}: cited ${path || "a file"}, which was not shown — dropped`);
      } else if (lines && !(first >= 1 && first <= length)) {
        notes.push(`${id}: lines ${lines} are not in ${path} (${length} lines) — dropped`);
      } else {
        evidence.push({ path, lines });
      }
    }
    // A follow-up must follow something: a question already there, or one
    // written earlier in the same reply.
    const follows = entry?.follows ? String(entry.follows) : null;
    const before = new Set([...existing, ...questions].map((question) => question.id));
    let kind: Question["kind"] = existing.length + questions.length === 0 ? "opening" : "probe";
    if (follows && before.has(follows)) kind = "follow_up";
    else if (follows) notes.push(`${id}: follows ${follows}, which is not a question here — kept as a probe`);
    questions.push({
      id,
      kind,
      ...(kind === "follow_up" ? { follows: follows! } : {}),
      text,
      criterion_id: criterion,
      why: String(entry?.why ?? "").trim(),
      evidence,
      approval: "draft",
    });
  }
  return { questions, notes };
};

// --------------------------------------------------------------------------
// The files
// --------------------------------------------------------------------------

const PIN_HEADER =
  "# The code this student is defended on: a clone beside this file, detached\n" +
  "# at `commit`. Written by `ainar defence prepare`; `--refresh` clones again.\n\n";

const QUESTIONS_HEADER =
  "# One student's oral defence: the questions to ask. Pseudonymous; the code\n" +
  "# they are about is in the private submissions folder, pinned at `commit`,\n" +
  "# and the line numbers in `evidence` are that commit's. Every question is\n" +
  "# `approval: draft` until the professor has read it: edit `text`, delete a\n" +
  "# question, or add one.\n\n";

export const readPin = (file: string): Pin | null => {
  if (!existsSync(file)) return null;
  const value = parse(readFileSync(file, "utf-8"));
  return value && typeof value === "object" && typeof value.commit === "string" ? (value as Pin) : null;
};

export const writePin = (file: string, pin: Pin): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, PIN_HEADER + stringify(pin, { lineWidth: 0 }), "utf-8");
};

export interface DefenceFile {
  submission_id: string;
  assessment_id: string;
  student_id: string;
  repo: { url: string; commit: string };
  drafted?: { by?: string; at: string; unread?: string[]; notes?: string[] };
  questions: Question[];
}

export const readDefence = (file: string): DefenceFile | null => {
  if (!existsSync(file)) return null;
  const value = parse(readFileSync(file, "utf-8"));
  return value && typeof value === "object" ? (value as DefenceFile) : null;
};

export const writeDefence = (file: string, value: DefenceFile): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, QUESTIONS_HEADER + stringify(value, { lineWidth: 0 }), "utf-8");
};

// --------------------------------------------------------------------------
// The answers
// --------------------------------------------------------------------------

/**
 * One recorded answer to one question.
 *
 * A question can be answered more than once — the student asks to start
 * again, the professor presses record twice — and every take is kept, in
 * order, rather than the last overwriting the first: a regrade or an appeal
 * replays what was actually said (LIV-3).
 */
export interface Answer {
  question_id: string;
  take: number;
  /** Relative to the defence folder: `answers/Q2-1.webm`. */
  audio: string;
  mime: string;
  recorded_at: string;
  /** When the question was put up and listening began, if the desk said. */
  asked_at?: string;
  seconds: number | null;
  transcript: Transcript | null;
  /** Recorded before the student withdrew consent (AGT-7): kept, never cited. */
  withdrawn?: boolean;
  /**
   * Where the professor held the speak key during this take, in seconds from
   * its start (AGT-6): those stretches are theirs, never the student's.
   */
  professor_spoke?: Range[];
  /**
   * LVE: where the live examiner's voice was playing during this take, in
   * seconds from its start. Those words are the assistant's, never the
   * student's, and its voice is not taken for the student's.
   */
  assistant_spoke?: Range[];
  /**
   * In a whole defence, where the professor pressed for a new question, in
   * seconds from the start of the take, and which prepared question it was
   * when they picked one. Hints for the split, not cuts: a press a little
   * late, or one missed, costs nothing.
   */
  marks?: Mark[];
  /** Why there is no transcript: no provider configured, or the provider refused. */
  error?: string;
}

export interface Mark {
  at: number;
  question_id?: string;
}

export interface Session {
  submission_id: string;
  assessment_id: string;
  student_id: string;
  answers: Answer[];
  /** A whole defence divided into its questions, one per take that was split. */
  splits?: Split[];
  /** What the hands-free desk chose to ask, why, and what the professor did about it (AGT-2, AGT-7). */
  decisions?: Decision[];
  /** Whether the student agreed to be recorded, to what, and when (AGT-7). */
  consent?: Consent;
  /** LVE: what the professor told the live examiner, so a question it asked on their word is not taken for its own. */
  steering?: Steering[];
}

/**
 * One instruction from the professor to the live examiner (LVE): made it
 * wait, handed back, or told it something the student did not hear. Kept
 * beside the decisions, so an appeal reads "the professor told it to ask
 * about the metric" before "it asked about the metric".
 */
export interface Steering {
  at: string;
  /** Seconds into the whole take, when it was recording. */
  take_seconds: number | null;
  action: "wait" | "continue" | "tell";
  text?: string;
}

/** Keep one instruction to the examiner. */
export const recordSteering = (
  place: DefencePlace,
  ids: { submission_id: string; assessment_id: string; student_id: string },
  entry: Steering,
): void => {
  const session = readSession(place.session) ?? { ...ids, answers: [] };
  session.steering = [...(session.steering ?? []), entry];
  writeSession(place.session, session);
};

/**
 * The student's agreement to be recorded (AGT-7), as the professor confirmed
 * it. `statement` is what the student was told, written by the server from
 * the transcription provider actually configured, so it cannot claim the
 * voice stays where it does not. No name: the professor confirms it, and the
 * session already says whose defence this is.
 */
export interface Consent {
  agreed: boolean;
  at: string;
  statement: string;
  /** The transcription connection named in the statement. */
  provider: string | null;
  /**
   * LVE: the live examiner connection named in the statement, when one was
   * set up. The examiner is opened only when the student agreed to a
   * statement that named it.
   */
  live?: string | null;
  /** When the student withdrew it. Recording stops; what was recorded is kept and marked. */
  withdrawn_at?: string;
}

/** Whether recording is allowed now: agreed, and not withdrawn since. */
export const consentGiven = (session: Session | null): boolean =>
  !!session?.consent?.agreed && !session.consent.withdrawn_at;

/**
 * What the student is told before they agree: what is recorded, who hears
 * it, and that they may stop. Built from the provider actually in use.
 */
export const consentStatement = (
  transcription: { name: string; provider: string; model: string; local: boolean } | null,
  /** LVE: the live examiner, when one is set up; the statement then says the questions may be asked by it. */
  live: { name: string; provider: string; model: string } | null = null,
): string =>
  [
    "This oral defence will be recorded: your spoken answers, as audio.",
    transcription
      ? transcription.local
        ? `The recordings are transcribed on this machine (${transcription.model}) and do not leave it.`
        : `The recordings are sent to ${transcription.provider === "elevenlabs" ? "ElevenLabs" : "the transcription provider"} (${transcription.name}, ${transcription.model}) to be transcribed.`
      : "No transcription service is set up yet; the recordings are kept on this machine until one is.",
    ...(live
      ? [
          `The questions may be asked aloud by an AI assistant: your voice is then streamed live to ${live.provider === "gemini" ? "Google (Gemini Live)" : live.provider} (${live.name}, ${live.model}) so it can hear your answers and ask the next question. It does not mark you.`,
        ]
      : []),
    "Your professor reads the transcripts and decides your mark; the system only proposes.",
    "You may ask to stop at any time.",
  ].join(" ");

/** Record the student's answer to the consent statement. A later answer replaces an earlier one. */
export const recordConsent = (
  place: DefencePlace,
  ids: { submission_id: string; assessment_id: string; student_id: string },
  consent: Omit<Consent, "withdrawn_at">,
): Session => {
  const session = readSession(place.session) ?? { ...ids, answers: [] };
  session.consent = consent;
  writeSession(place.session, session);
  return session;
};

/**
 * The student withdrew. Recording stops, every take so far is marked
 * `withdrawn` so nothing cites it, and the recordings stay: deleting a
 * student's recordings is the professor's decision under their university's
 * rules, not something the desk does on the way past.
 */
export const withdrawConsent = (place: DefencePlace, at: string): Session => {
  const session = readSession(place.session);
  if (!session?.consent?.agreed) throw new Error("there is no consent to withdraw");
  session.consent.withdrawn_at = at;
  for (const answer of session.answers) answer.withdrawn = true;
  writeSession(place.session, session);
  return session;
};

const SESSION_HEADER =
  "# PRIVATE — what one student said at their oral defence. Outside the\n" +
  "# repository, beside the recordings in answers/. A transcript is what a model\n" +
  "# heard; a segment marked `confidence: low` is to be listened to, not scored.\n\n";

export const readSession = (file: string): Session | null => {
  if (!existsSync(file)) return null;
  const value = parse(readFileSync(file, "utf-8"));
  return value && typeof value === "object" && Array.isArray(value.answers) ? (value as Session) : null;
};

export const writeSession = (file: string, session: Session): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileWhole(file, SESSION_HEADER + stringify(session, { lineWidth: 0 }));
};

const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

/** The audio types a recording is accepted in: what browsers record, and what phones save. */
export const audioExtension = (mime: string): string | null => EXTENSIONS[mime.split(";")[0]!.trim().toLowerCase()] ?? null;

/**
 * Keep one take: the audio under `answers/`, and an entry in the session with
 * no transcript yet. The transcript is added by `setTranscript` once the
 * provider has answered, so a provider that fails leaves the recording safe.
 */
export const saveAnswer = (options: {
  place: DefencePlace;
  ids: { submission_id: string; assessment_id: string; student_id: string };
  questionId: string;
  bytes: Uint8Array;
  mime: string;
  seconds?: number | null;
  professorSpoke?: Range[];
  assistantSpoke?: Range[];
  marks?: Mark[];
  askedAt?: string | null;
  now?: Date;
}): { answer: Answer; path: string } => {
  if (!/^Q\d+$/.test(options.questionId)) throw new Error(`${options.questionId} is not a question id`);
  const extension = audioExtension(options.mime);
  if (!extension) throw new Error(`${options.mime} is not an audio type this keeps`);
  const session = readSession(options.place.session) ?? { ...options.ids, answers: [] };
  // AGT-7: nothing is kept without the student's recorded agreement. The
  // bytes are not written at all, so a refused take leaves no trace.
  if (!consentGiven(session)) {
    throw new Error(
      session.consent?.withdrawn_at
        ? "the student withdrew consent; nothing more is recorded"
        : "no recorded consent: the student has to agree to be recorded first",
    );
  }
  const take = session.answers.filter((answer) => answer.question_id === options.questionId).length + 1;
  const audio = `answers/${options.questionId}-${take}.${extension}`;
  const path = join(options.place.dir, audio);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, options.bytes);
  const answer: Answer = {
    question_id: options.questionId,
    take,
    audio,
    mime: options.mime.split(";")[0]!.trim(),
    recorded_at: (options.now ?? new Date()).toISOString(),
    ...(options.askedAt ? { asked_at: options.askedAt } : {}),
    seconds: typeof options.seconds === "number" && options.seconds > 0 ? Math.round(options.seconds * 10) / 10 : null,
    transcript: null,
    ...(options.professorSpoke?.length ? { professor_spoke: options.professorSpoke } : {}),
    ...(options.assistantSpoke?.length ? { assistant_spoke: options.assistantSpoke } : {}),
    ...(options.marks?.length ? { marks: options.marks } : {}),
  };
  session.answers.push(answer);
  writeSession(options.place.session, session);
  return { answer, path };
};

/** Put a transcript, or the reason there is none, on one take. */
export const setTranscript = (
  place: DefencePlace,
  questionId: string,
  take: number,
  result: { transcript: Transcript } | { error: string },
): Answer => {
  const session = readSession(place.session);
  const answer = session?.answers.find((entry) => entry.question_id === questionId && entry.take === take);
  if (!session || !answer) throw new Error(`no take ${take} of ${questionId} in ${place.session}`);
  if ("transcript" in result) {
    answer.transcript = result.transcript;
    delete answer.error;
    if (answer.seconds === null && result.transcript.seconds !== null) answer.seconds = result.transcript.seconds;
  } else {
    answer.error = result.error;
  }
  writeSession(place.session, session);
  return answer;
};

/** The words a provider should expect: the question, and the names it cites. */
export const transcriptionPrompt = (question: Question | undefined): string | null =>
  question
    ? [question.text, ...question.evidence.map((cite) => cite.path)].join(" ").slice(0, 800)
    : null;

/**
 * Transcribe one take and write the result onto it. A provider that fails is
 * written down as the take's `error`, not thrown: the recording is already
 * safe, and the professor can transcribe it again later.
 */
export const transcribeTake = async (options: {
  place: DefencePlace;
  answer: Answer;
  transcribe: Transcriber;
  question?: Question;
  language?: string | null;
}): Promise<Answer> => {
  const { place, answer } = options;
  // AGT-7, read again here rather than trusted from whoever listed the take:
  // `defence batch transcribe` lists its takes before the first is sent, and
  // a student may withdraw while it runs.
  const session = readSession(place.session);
  if (!consentGiven(session)) {
    return setTranscript(place, answer.question_id, answer.take, {
      error: session?.consent?.withdrawn_at
        ? "the student withdrew consent; not sent for transcription"
        : "no recorded consent; not sent for transcription",
    });
  }
  try {
    // An archived and evicted take is fetched back, checked, before a provider hears it.
    const audio = await ensureLocal(join(place.dir, answer.audio), { submissions: place.submissions });
    const transcript = await options.transcribe(
      { path: audio, mime: answer.mime, seconds: answer.seconds },
      { language: options.language ?? null, prompt: transcriptionPrompt(options.question) },
    );
    return setTranscript(place, answer.question_id, answer.take, {
      transcript: labelSpeakers(transcript, answer.professor_spoke ?? [], {
        wholeDefence: answer.question_id === WHOLE_DEFENCE,
        assistant: answer.assistant_spoke ?? [],
      }),
    });
  } catch (error) {
    return setTranscript(place, answer.question_id, answer.take, { error: (error as Error).message });
  }
};

// --------------------------------------------------------------------------
// The brief
// --------------------------------------------------------------------------

/**
 * The brief students were given, as text, when the course holds it as a
 * markdown or text file in the workspace; else the assessment's description.
 */
export const briefText = (
  root: string,
  documents: { document_id: string; storage_key?: string }[],
  assessment: { instructions_document_id?: string | null; description?: string | null },
): string | null => {
  const document = documents.find((entry) => entry.document_id === assessment.instructions_document_id);
  const key = String(document?.storage_key ?? "");
  if (key && !key.includes("://") && /\.(md|txt)$/i.test(key) && existsSync(join(root, key))) {
    return readFileSync(join(root, key), "utf-8");
  }
  return assessment.description ?? null;
};

// --------------------------------------------------------------------------
// What to ask next (AGT-2)
// --------------------------------------------------------------------------

/**
 * One choice the hands-free desk made after an answer: ask a follow-up it
 * wrote, ask a prepared question, or stop. Kept in the session with the reason
 * and with what the professor did in the five seconds they had to step in, so
 * an appeal replays not only what was said but why each question came.
 */
export interface Decision {
  after: string | null;
  action: "follow_up" | "next" | "done";
  question_id: string | null;
  why: string;
  by: string;
  at: string;
  /** What the professor did instead, if anything. */
  overridden?: "skip" | "edit" | "ask_now" | "pause";
  notes?: string[];
}

/** How deep a chain of follow-ups may go before the desk moves on regardless. */
export const FOLLOW_UP_DEPTH = 2;

export const NEXT_SYSTEM = [
  "You run a short oral defence of one student's homework, one question at a time, for a university professor who is listening.",
  "After each answer you choose what is asked next: a follow-up on the answer just given, the next prepared question, or that the defence is done.",
  "You never grade, never tell the student whether they were right, and never accuse. Your only output is the choice, as JSON.",
].join(" ");

/** The prompt for one choice: the code first, which does not change, then the defence so far. */
export const nextPrompt = (context: {
  digest: string;
  questions: Question[];
  answers: Answer[];
  after: string | null;
}): string => {
  const said = (id: string): string => {
    const takes = context.answers.filter((answer) => answer.question_id === id);
    if (!takes.length) return "  (not asked yet)";
    return takes
      .map((take) => {
        if (!take.transcript) return "  (recorded, no transcript)";
        // Only the student's words are the answer. The professor's are shown
        // as theirs, so a follow-up is never built on what the professor said.
        const words = take.transcript.segments
          .map((segment) => {
            const text = segment.confidence === "low" ? `[unsure: ${segment.text}]` : segment.text;
            if (segment.speaker === "professor") return `[professor: ${segment.text}]`;
            if (segment.speaker === "assistant") return `[assistant: ${segment.text}]`;
            if (segment.speaker === "unknown") return `[another voice: ${segment.text}]`;
            return text;
          })
          .join(" ");
        return take.transcript.speakers?.unclear
          ? `  (voices unclear, not the student's answer for certain: ${take.transcript.speakers.note ?? ""}) ${words}`
          : "  " + words;
      })
      .join("\n");
  };
  const open = context.questions.filter((q) => !context.answers.some((answer) => answer.question_id === q.id));
  return [
    context.digest,
    "",
    "## The defence so far",
    ...context.questions.map(
      (question) =>
        `${question.id}${question.follows ? ` (follow-up on ${question.follows})` : ""}` +
        `${question.criterion_id ? ` [${question.criterion_id}]` : ""}: ${question.text}\n${said(question.id)}`,
    ),
    "",
    "## Now",
    context.after ? `The student has just answered ${context.after}.` : "The defence is starting.",
    `Prepared questions not asked yet: ${open.map((q) => q.id).join(", ") || "none"}.`,
    "",
    "Return only a JSON object, one of:",
    '{"action": "follow_up", "text": "...", "criterion_id": "CRIT-..." or null, "why": "..."}',
    '{"action": "next", "question_id": "Q3", "why": "..."}',
    '{"action": "done", "why": "..."}',
    "",
    "Rules:",
    "- A follow-up only when the answer just given left a gap that matters for a criterion: a claim not justified, a step skipped, something said that the code does not do. Otherwise move on.",
    "- A follow-up is one plain spoken question about that answer, in the language the student answered in. Never repeat a question already asked.",
    "- Words marked [unsure: ...] were hard to hear: do not build a question on them.",
    "- next names a prepared question not asked yet; prefer one whose criterion has no evidence so far.",
    "- done when every criterion has been asked about, or nothing useful is left to ask.",
    "- why is one sentence for the professor.",
  ].join("\n");
};

/**
 * The model's choice, checked rather than trusted, as the decision to record
 * and — for a follow-up — the question to add.
 *
 * Anything unusable falls back to the first prepared question not yet asked,
 * with a note: the defence must go on whatever the model replied. A follow-up
 * on a follow-up on a follow-up is refused for the same reason a person would
 * refuse it — the desk moves on.
 */
export const decideNext = (
  text: string,
  context: {
    questions: Question[];
    answers: Answer[];
    criteria: Criterion[];
    files: CodeFile[];
    after: string | null;
    by: string;
    at: string;
  },
): { decision: Decision; followUp: Question | null } => {
  const notes: string[] = [];
  const asked = new Set(context.answers.map((answer) => answer.question_id));
  const open = context.questions.filter((q) => !asked.has(q.id));
  const fallback = (why: string): { decision: Decision; followUp: null } => {
    notes.push(why);
    const next = open[0];
    return {
      decision: {
        after: context.after,
        action: next ? "next" : "done",
        question_id: next?.id ?? null,
        why: next ? "the next prepared question" : "every prepared question has been asked",
        by: context.by,
        at: context.at,
        notes,
      },
      followUp: null,
    };
  };
  const reply = parseReply(text);
  if (!reply || typeof reply.action !== "string") return fallback("the model's reply was not a choice");
  const why = String(reply.why ?? "").trim();
  const base = { after: context.after, why, by: context.by, at: context.at };

  if (reply.action === "done") {
    return { decision: { ...base, action: "done", question_id: null }, followUp: null };
  }
  if (reply.action === "next") {
    const id = String(reply.question_id ?? "");
    if (!open.some((q) => q.id === id)) {
      return fallback(`the model chose ${id || "no question"}, which is not a prepared question still to ask`);
    }
    return { decision: { ...base, action: "next", question_id: id }, followUp: null };
  }
  if (reply.action === "follow_up") {
    if (!context.after) return fallback("a follow-up before any answer");
    let depth = 0;
    let at = context.questions.find((q) => q.id === context.after);
    while (at?.follows) {
      depth += 1;
      const parent: string = at.follows;
      at = context.questions.find((q) => q.id === parent);
    }
    if (depth >= FOLLOW_UP_DEPTH) return fallback(`${context.after} is already ${depth} follow-ups deep`);
    const { questions, notes: checked } = checkQuestions(
      {
        questions: [
          { text: reply.text, criterion_id: reply.criterion_id ?? null, why, evidence: reply.evidence ?? [], follows: context.after },
        ],
      },
      context.criteria,
      context.files,
      context.questions,
    );
    const followUp = questions[0];
    if (!followUp) return fallback("the model's follow-up had no text");
    notes.push(...checked);
    return {
      decision: { ...base, action: "follow_up", question_id: followUp.id, ...(notes.length ? { notes } : {}) },
      followUp,
    };
  }
  return fallback(`"${reply.action}" is not a choice the desk knows`);
};

/** Add a decision to the session, and return its index for the professor's override to point at. */
export const recordDecision = (
  place: DefencePlace,
  ids: { submission_id: string; assessment_id: string; student_id: string },
  decision: Decision,
): number => {
  const session = readSession(place.session) ?? { ...ids, answers: [] };
  session.decisions = [...(session.decisions ?? []), decision];
  writeSession(place.session, session);
  return session.decisions.length - 1;
};

/** Mark what the professor did instead of letting a decision stand. */
export const overrideDecision = (
  place: DefencePlace,
  index: number,
  override: NonNullable<Decision["overridden"]>,
): void => {
  const session = readSession(place.session);
  const decision = session?.decisions?.[index];
  if (!session || !decision) throw new Error(`no decision ${index} in ${place.session}`);
  decision.overridden = override;
  writeSession(place.session, session);
};

/** Change a question's text — the professor's edit before it is asked. */
export const editQuestion = (file: string, questionId: string, text: string): Question => {
  const drafted = readDefence(file);
  const question = drafted?.questions.find((entry) => entry.id === questionId);
  if (!drafted || !question) throw new Error(`no question ${questionId} in ${file}`);
  if (!text.trim()) throw new Error("a question needs words");
  question.text = text.trim();
  writeDefence(file, drafted);
  return question;
};

// --------------------------------------------------------------------------
// The replay (AGT-7, LIV-3)
// --------------------------------------------------------------------------

export interface ReplayEntry {
  at: string;
  kind: "consent" | "withdrawn" | "decision" | "steering" | "answer" | "split";
  text: string;
}

const OVERRIDES: Record<NonNullable<Decision["overridden"]>, string> = {
  skip: "the professor skipped it",
  edit: "the professor reworded it",
  ask_now: "the professor asked it at once",
  pause: "the professor paused the defence",
};

/**
 * The whole exchange in the order it happened, for an appeal: what the
 * student agreed to, each question and why it came, what the professor did
 * instead, and what was said — whose words were whose, and which were
 * unclear or withdrawn. Built only from what the session recorded; nothing
 * here is inferred after the fact.
 */
export const replay = (session: Session | null, questions: Question[]): ReplayEntry[] => {
  if (!session) return [];
  const byId = new Map(questions.map((question) => [question.id, question]));
  const entries: ReplayEntry[] = [];
  if (session.consent) {
    entries.push({
      at: session.consent.at,
      kind: "consent",
      text: `${session.consent.agreed ? "The student agreed to be recorded" : "The student did not agree to be recorded"}, having been told: "${session.consent.statement}"`,
    });
    if (session.consent.withdrawn_at) {
      entries.push({ at: session.consent.withdrawn_at, kind: "withdrawn", text: "The student withdrew consent. Recording stopped; the takes before it are kept and marked withdrawn." });
    }
  }
  for (const decision of session.decisions ?? []) {
    const chosen = decision.question_id ? byId.get(decision.question_id) : null;
    const what =
      decision.action === "done"
        ? "chose to end the defence"
        : !decision.question_id
          ? "made no usable choice"
          : decision.action === "follow_up"
            ? `wrote a follow-up, ${decision.question_id}: "${chosen?.text ?? "?"}"`
            : `chose ${decision.question_id}: "${chosen?.text ?? "?"}"`;
    entries.push({
      at: decision.at,
      kind: "decision",
      text:
        `${decision.after ? `After ${decision.after}, ` : ""}${decision.by} ${what}` +
        (decision.why ? ` — ${decision.why.replace(/[.\s]+$/, "")}` : "") +
        (decision.overridden ? `. Then ${OVERRIDES[decision.overridden]}.` : "") +
        (decision.notes?.length ? ` (${decision.notes.join("; ")})` : ""),
    });
  }
  for (const entry of session.steering ?? []) {
    const when = typeof entry.take_seconds === "number" ? ` (${entry.take_seconds.toFixed(1)}s into the take)` : "";
    entries.push({
      at: entry.at,
      kind: "steering",
      text:
        entry.action === "wait"
          ? `The professor made the assistant wait${when}.`
          : entry.action === "continue"
            ? `The professor handed back to the assistant${when}.`
            : `The professor told the assistant${when}, unheard by the student: "${entry.text ?? ""}"`,
    });
  }
  for (const answer of session.answers) {
    const heard = answer.transcript;
    const words = heard
      ? heard.segments
          .map((segment) =>
            segment.speaker === "professor"
              ? `[professor: ${segment.text}]`
              : segment.speaker === "assistant"
                ? `[assistant: ${segment.text}]`
                : segment.speaker === "unknown"
                ? `[another voice: ${segment.text}]`
                : segment.confidence === "low"
                  ? `[unsure: ${segment.text}]`
                  : segment.text,
          )
          .join(" ")
      : `(no transcript${answer.error ? `: ${answer.error}` : ""})`;
    const flags = [
      answer.withdrawn ? "WITHDRAWN" : null,
      heard?.speakers?.unclear ? "VOICES UNCLEAR" : null,
    ].filter(Boolean);
    entries.push({
      at: answer.asked_at ?? answer.recorded_at,
      kind: "answer",
      text: `${answer.question_id} take ${answer.take}${answer.seconds ? `, ${answer.seconds}s` : ""}${flags.length ? ` [${flags.join(", ")}]` : ""} (${answer.audio}): ${words}`,
    });
  }
  for (const split of session.splits ?? []) {
    entries.push({
      at: split.at,
      kind: "split",
      text:
        `${split.question_id} take ${split.take} divided into ${split.parts.length} question(s) by ${split.by}` +
        `${split.approval === "approved" ? ", checked by the professor" : ", not yet checked"}: ` +
        split.parts.map((part) => `${part.start.toFixed(0)}s "${part.asked}"${part.question_id ? ` (${part.question_id})` : ""}`).join("; ") +
        (split.notes?.length ? ` (${split.notes.join("; ")})` : ""),
    });
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
};

// --------------------------------------------------------------------------
// The proposed grade (DEF-5)
// --------------------------------------------------------------------------

export interface GradingCriterion extends Criterion {
  maximum_score: number;
  levels?: { score: number; label?: string | null; description: string }[];
}

/** One stretch of the student's own words that a grade may cite. */
interface Citable {
  question_id: string;
  take: number;
  audio: string;
  segment: Segment;
}

/**
 * The takes a grade may draw on, and the ones it may not, with the reason.
 * Withdrawn takes, takes whose voices are unclear, and takes with no
 * transcript are set aside; inside the rest, only the student's segments are
 * citable, and an unsure one is shown but marked.
 */
const citableWords = (answers: Answer[]): { citable: Citable[]; excluded: { answer: Answer; why: string }[] } => {
  const citable: Citable[] = [];
  const excluded: { answer: Answer; why: string }[] = [];
  for (const answer of answers) {
    if (answer.withdrawn) excluded.push({ answer, why: "consent withdrawn" });
    else if (!answer.transcript) excluded.push({ answer, why: answer.error ? `no transcript (${answer.error})` : "no transcript yet" });
    else {
      const words = studentWords(answer.transcript);
      if (!words) excluded.push({ answer, why: `voices unclear: ${answer.transcript.speakers?.note ?? ""}` });
      else for (const segment of words) citable.push({ question_id: answer.question_id, take: answer.take, audio: answer.audio, segment });
    }
  }
  return { citable, excluded };
};

/**
 * What the session's model grades from: the rubric with its levels, and what
 * the student said, grouped by the criterion each question was asked for,
 * every stretch marked `[Qn take k @ s]` so a grade can cite it exactly.
 * Only the student's words appear; what may not be cited is listed with why.
 */
export const defenceEvidence = (context: {
  title: string;
  assessmentId: string;
  studentId: string;
  criteria: GradingCriterion[];
  questions: Question[];
  session: Session | null;
}): string => {
  const answers = context.session?.answers ?? [];
  const { citable, excluded } = citableWords(answers);
  const said = (question: Question): string[] => {
    const lines = citable
      .filter((entry) => entry.question_id === question.id)
      .map(
        (entry) =>
          `  [${entry.question_id} take ${entry.take} @ ${entry.segment.start.toFixed(1)}s] ${entry.segment.text}` +
          (entry.segment.confidence === "low" ? "   (unsure transcription — listen before citing)" : ""),
      );
    return lines.length ? lines : ["  (nothing citable)"];
  };
  // A whole defence is shown as the dialogue it was: the professor's
  // questions for context, never citable; the student's answers citable.
  const line = (answer: Answer, segment: Segment): string => {
    const at = `${answer.question_id} take ${answer.take} @ ${segment.start.toFixed(1)}s`;
    if (segment.speaker === "professor") return `  (professor asks, @ ${segment.start.toFixed(1)}s) ${segment.text}`;
    if (segment.speaker === "assistant") return `  (the assistant asks, @ ${segment.start.toFixed(1)}s) ${segment.text}`;
    if (segment.speaker === "unknown") return `  (another voice, @ ${segment.start.toFixed(1)}s — not citable) ${segment.text}`;
    return `  [${at}] ${segment.text}${segment.confidence === "low" ? "   (unsure transcription — listen before citing)" : ""}`;
  };
  const wholeTakes = (questionId?: string): Answer[] =>
    answers.filter(
      (entry) =>
        (questionId ? entry.question_id === questionId : context.questions.some((q) => q.kind === "whole" && q.id === entry.question_id)) &&
        entry.transcript &&
        !entry.withdrawn &&
        !entry.transcript.speakers?.unclear,
    );
  // A whole defence that was split: each part goes under the criterion it
  // was about, and only what fell outside every part stays in the dialogue.
  const dialogue = (question: Question): string[] => {
    const lines: string[] = [];
    let split = false;
    for (const answer of wholeTakes(question.id)) {
      const parts = splitOf(context.session, answer.question_id, answer.take)?.parts ?? null;
      if (parts) split = true;
      for (const segment of answer.transcript!.segments) {
        if (parts && partOf(parts, segment) !== null) continue;
        lines.push(line(answer, segment));
      }
    }
    return lines.length ? lines : [split ? "  (every part is shown under the criterion it was about)" : "  (nothing citable)"];
  };
  // A part asking a prepared question is shown under that question; one
  // asked off the list, under the criterion the split gave it.
  const prepared = new Set(context.questions.filter((question) => question.kind !== "whole").map((question) => question.id));
  const parts = (keep: (part: SplitPart) => boolean): string[] =>
    wholeTakes().flatMap((answer) => {
      const split = splitOf(context.session, answer.question_id, answer.take);
      if (!split) return [];
      const status = split.approval === "approved" ? "split checked by the professor" : `split proposed by ${split.by}, not yet checked`;
      return split.parts.flatMap((part, index) =>
        !keep(part)
          ? []
          : [
              `  ${answer.question_id} take ${answer.take}, part ${index + 1} (${status}): the professor asked "${part.asked}"`,
              ...answer.transcript!.segments.filter((segment) => partOf(split.parts, segment) === index).map((segment) => line(answer, segment)),
            ],
      );
    });
  const offList = (criterionId: string | null): string[] =>
    parts((part) => !(part.question_id && prepared.has(part.question_id)) && part.criterion_id === criterionId);
  const block = (question: Question): string[] => {
    if (question.kind === "whole") return [`${question.id}: ${question.text}`, ...dialogue(question)];
    const own = said(question);
    const inWhole = parts((part) => part.question_id === question.id);
    return [
      `${question.id}${question.follows ? ` (follow-up on ${question.follows})` : ""}: ${question.text}`,
      ...(inWhole.length && own[0] === "  (nothing citable)" ? inWhole : [...own, ...inWhole]),
    ];
  };
  const consent = context.session?.consent;
  return [
    `# ${context.title} (${context.assessmentId}) — ${context.studentId}, oral defence`,
    consent?.agreed ? `Recorded with consent given ${consent.at}${consent.withdrawn_at ? `, withdrawn ${consent.withdrawn_at}` : ""}.` : "No recorded consent: nothing here may be graded.",
    "",
    "## Rubric",
    ...context.criteria.flatMap((criterion) => [
      `- ${criterion.criterion_id}: ${criterion.title} (out of ${criterion.maximum_score})${criterion.description ? ` — ${criterion.description}` : ""}`,
      ...(criterion.levels ?? []).map((level) => `    ${level.score}${level.label ? ` ${level.label}` : ""}: ${level.description}`),
    ]),
    "",
    "## What the student said, by criterion",
    ...context.criteria.flatMap((criterion) => {
      const asked = context.questions.filter((question) => question.criterion_id === criterion.criterion_id);
      const lines = [...asked.flatMap(block), ...offList(criterion.criterion_id)];
      return [`\n### ${criterion.criterion_id} ${criterion.title}`, ...(lines.length ? lines : ["  (no question was asked for this criterion)"])];
    }),
    ...(() => {
      const general = [...context.questions.filter((question) => !question.criterion_id).flatMap(block), ...offList(null)];
      return general.length ? ["\n### Not tied to a criterion", ...general] : [];
    })(),
    ...(excluded.length
      ? ["", "## Not citable", ...excluded.map(({ answer, why }) => `- ${answer.question_id} take ${answer.take}: ${why}`)]
      : []),
  ].join("\n");
};

export interface ProposedCriterion {
  criterion_id: string;
  score: number;
  confidence: number | null;
  comment: string;
  evidence: { document_id?: null; location: string; text_reference: string | null; source_ref: string | null }[];
}

/**
 * The model's proposed grade, checked rather than trusted.
 *
 * A criterion the rubric does not have is dropped; a score outside 0 to the
 * maximum is refused, not clamped, since a clamped mark is a mark nobody
 * proposed. Every oral citation must name a take and a moment where the
 * student was speaking, in a take that may be cited, and its quote must be
 * in those words; a code citation must name a file of the commit read. A
 * citation that fails is dropped with a note, and a criterion left with no
 * evidence at all is kept but its confidence is lowered, so the professor
 * sees which marks rest on nothing they can check.
 */
export const checkDefenceGrade = (
  reply: any,
  context: {
    criteria: GradingCriterion[];
    session: Session | null;
    files: CodeFile[];
    sourceRef: (audio: string) => string;
  },
): { proposed: ProposedCriterion[]; notes: string[] } => {
  const notes: string[] = [];
  const byId = new Map(context.criteria.map((criterion) => [criterion.criterion_id, criterion]));
  const { citable } = citableWords(context.session?.answers ?? []);
  const lengths = new Map(context.files.map((file) => [file.path, file.lines]));
  const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const proposed: ProposedCriterion[] = [];
  const seen = new Set<string>();

  for (const entry of Array.isArray(reply?.criteria) ? reply.criteria : []) {
    const id = String(entry?.criterion_id ?? "");
    const criterion = byId.get(id);
    if (!criterion) {
      notes.push(`${id || "a criterion"} is not in the rubric — dropped`);
      continue;
    }
    if (seen.has(id)) {
      notes.push(`${id} was proposed twice — the second dropped`);
      continue;
    }
    const score = Number(entry?.score);
    if (!Number.isFinite(score) || score < 0 || score > criterion.maximum_score) {
      notes.push(`${id}: ${entry?.score} is not a score out of ${criterion.maximum_score} — dropped`);
      continue;
    }
    seen.add(id);
    const evidence: ProposedCriterion["evidence"] = [];
    for (const cite of Array.isArray(entry?.evidence) ? entry.evidence : []) {
      if (cite?.path) {
        const length = lengths.get(String(cite.path));
        const first = Number(/^(\d+)/.exec(String(cite.lines ?? ""))?.[1] ?? NaN);
        if (length === undefined || (cite.lines && !(first >= 1 && first <= length))) {
          notes.push(`${id}: ${cite.path}${cite.lines ? `:${cite.lines}` : ""} is not in the code read — citation dropped`);
          continue;
        }
        evidence.push({ location: `${cite.path}${cite.lines ? `:${cite.lines}` : ""}`, text_reference: cite.quote ? String(cite.quote) : null, source_ref: null });
        continue;
      }
      const at = Number(cite?.at);
      const match = citable.find(
        (entry) =>
          entry.question_id === String(cite?.question ?? "") &&
          entry.take === Number(cite?.take ?? 1) &&
          at >= entry.segment.start - 0.5 &&
          at <= entry.segment.end + 0.5,
      );
      if (!match) {
        notes.push(`${id}: ${cite?.question ?? "?"} take ${cite?.take ?? 1} @ ${cite?.at ?? "?"}s is not the student speaking in a citable take — citation dropped`);
        continue;
      }
      if (cite?.quote && !plain(match.segment.text).includes(plain(String(cite.quote)))) {
        notes.push(`${id}: "${cite.quote}" is not what was said at ${match.question_id} @ ${at}s — citation dropped`);
        continue;
      }
      evidence.push({
        location: `${match.question_id} take ${match.take} @ ${match.segment.start.toFixed(1)}–${match.segment.end.toFixed(1)}s`,
        text_reference: cite?.quote ? String(cite.quote) : match.segment.text,
        source_ref: context.sourceRef(match.audio),
      });
    }
    let confidence = typeof entry?.confidence === "number" && entry.confidence >= 0 && entry.confidence <= 1 ? entry.confidence : null;
    if (!evidence.length) {
      notes.push(`${id}: no citation survived — confidence lowered`);
      confidence = Math.min(confidence ?? 0.3, 0.3);
    }
    proposed.push({ criterion_id: id, score, confidence, comment: String(entry?.comment ?? "").trim(), evidence });
  }
  for (const criterion of context.criteria) {
    if (!seen.has(criterion.criterion_id)) notes.push(`${criterion.criterion_id}: no grade proposed (the defence may not have covered it)`);
  }
  return { proposed, notes };
};

/**
 * The proposed grade as Evaluation records on the homework's own submission,
 * one per criterion, with the id every other grading path gives that student
 * and criterion — so the gradebook sees one evaluation, not two. A criterion
 * the professor has already decided is left untouched and named; an earlier
 * suggestion nobody decided is replaced, being only a draft.
 */
export const defenceEvaluations = (context: {
  proposed: ProposedCriterion[];
  submission_id: string;
  student_id: string;
  existing: any[];
  provenance: {
    produced_by: string;
    model_id: string | null;
    workflow_version?: string | null;
    created_at: string;
    input_refs: string[];
  };
}): { evaluations: any[]; decided: string[] } => {
  const evaluations: any[] = [];
  const decided: string[] = [];
  for (const entry of context.proposed) {
    const evaluation_id = evaluationId(context.student_id, entry.criterion_id);
    const before = context.existing.find(
      (row) => row.evaluation_id === evaluation_id || (row.submission_id === context.submission_id && row.criterion_id === entry.criterion_id),
    );
    if (before && (before.professor_decision || (before.status && before.status !== "suggested"))) {
      decided.push(entry.criterion_id);
      continue;
    }
    evaluations.push({
      evaluation_id: before?.evaluation_id ?? evaluation_id,
      submission_id: context.submission_id,
      criterion_id: entry.criterion_id,
      status: "suggested",
      ai_suggestion: {
        score: entry.score,
        ...(entry.confidence !== null ? { confidence: entry.confidence } : {}),
        comment: entry.comment,
        evidence: entry.evidence.map((cite) =>
          Object.fromEntries(Object.entries(cite).filter(([, value]) => value !== null && value !== undefined)),
        ),
        provenance: {
          produced_by: context.provenance.produced_by,
          ...(context.provenance.model_id ? { model_id: context.provenance.model_id } : {}),
          ...(context.provenance.workflow_version ? { workflow_version: context.provenance.workflow_version } : {}),
          prompt_version: "defend-submission/grade/v1",
          input_refs: context.provenance.input_refs,
          created_at: context.provenance.created_at,
        },
      },
    });
  }
  return { evaluations, decided };
};

// --------------------------------------------------------------------------
// A defence in person, with nothing handed in
// --------------------------------------------------------------------------

/**
 * The submission an in-person defence files under, when the student handed
 * nothing in anywhere: the existing one if there is one, else a new one with
 * no link, under the id the grade sheet gives it. Shared by `ainar defence
 * fork --in-person` and the pane's *Audio defence*, which calls it in its own
 * process rather than waiting seconds for the CLI to start and load the course.
 */
export const recordInPersonSubmission = (
  root: string,
  bundle: CourseBundle,
  runId: string,
  assessmentId: string,
  studentId: string,
  /** The store the submission is written to; the YAML files under `root` when none. */
  store?: CourseStore,
): { submission_id: string; created: boolean; written: string[] } => {
  const assessment = (bundle.assessments as any[]).find(
    (entry) => entry.assessment_id === assessmentId && entry.course_version_id === runId,
  );
  if (!assessment) throw new Error(`${runId} has no assessment ${assessmentId}`);
  if (!enrolledIn(bundle, runId).some((entry) => entry.student_id === studentId)) {
    throw new Error(`${studentId} is not enrolled in ${runId}`);
  }
  const existing = (bundle.submissions as any[])
    .filter((entry) => entry.assessment_id === assessmentId && entry.student_id === studentId)
    .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1))[0];
  if (existing) return { submission_id: existing.submission_id, created: false, written: [] };
  const id = pulledSubmissionId(studentId, assessmentId);
  const written = writeStore(root, store).write((bundle.course as any).course_id as string, {
    submissions: [
      {
        submission_id: id,
        assessment_id: assessmentId,
        student_id: studentId,
        status: "submitted",
        note: "Defended in person; nothing handed in through Canvas",
        extensions: { source: "fork" },
      },
    ] as never[],
  });
  return { submission_id: id, created: true, written };
};

// --------------------------------------------------------------------------
// The whole defence in one recording (DEF-6, and the desk's "Record the whole defence")
// --------------------------------------------------------------------------

/** The question a whole recording answers: the professor asked as they went. */
export const WHOLE_DEFENCE = "Q0";

/**
 * Make sure the questions file has Q0, the whole defence, first — creating
 * the file when no questions were ever drafted, as for a defence recorded on
 * a phone. Returns the questions.
 */
export const ensureWholeDefence = (
  file: string,
  ids: { submission_id: string; assessment_id: string; student_id: string },
  repo: { url: string; commit: string },
): Question[] => {
  const drafted = readDefence(file);
  const questions = drafted?.questions ?? [];
  if (questions.some((question) => question.id === WHOLE_DEFENCE)) return questions;
  const whole: Question = {
    id: WHOLE_DEFENCE,
    kind: "whole",
    text: "The whole defence, recorded in one piece: the professor's questions and the student's answers as they came.",
    criterion_id: null,
    why: "",
    evidence: [],
    approval: "draft",
  };
  const next = [whole, ...questions];
  writeDefence(file, {
    ...(drafted ?? { ...ids, repo, drafted: { at: new Date().toISOString() } }),
    questions: next,
  } as DefenceFile);
  return next;
};

/**
 * "This voice is me": the professor names their own voice among the ones the
 * provider separated, and the take is labelled again — theirs, the student's
 * (the main voice left), and anyone else's. No provider call: the words and
 * the voices are already in the transcript.
 */
export const assignVoices = (place: DefencePlace, questionId: string, take: number, voices: string[]): Answer => {
  const session = readSession(place.session);
  const answer = session?.answers.find((entry) => entry.question_id === questionId && entry.take === take);
  if (!session || !answer?.transcript) throw new Error(`no transcribed take ${take} of ${questionId}`);
  const known = new Set(answer.transcript.segments.map((segment) => segment.speaker_id).filter(Boolean));
  const unknown = voices.filter((voice) => !known.has(voice));
  if (unknown.length) throw new Error(`${unknown.join(", ")} is not a voice in this take`);
  answer.transcript = labelSpeakers(answer.transcript, answer.professor_spoke ?? [], {
    wholeDefence: questionId === WHOLE_DEFENCE,
    professorVoices: voices,
    assistant: answer.assistant_spoke ?? [],
  });
  writeSession(place.session, session);
  return answer;
};

// --------------------------------------------------------------------------
// Splitting a whole defence into its questions (AGT-11)
// --------------------------------------------------------------------------

/**
 * One exchange inside a whole defence: what the professor asked, which
 * prepared question that was if any, the criterion its answer is evidence
 * for, and where it sits in the take, in seconds.
 */
export interface SplitPart {
  question_id: string | null;
  asked: string;
  criterion_id: string | null;
  start: number;
  end: number;
}

/**
 * A whole defence divided into its questions. Proposed by the session's
 * model reading the transcript, with the professor's marks as hints, or by
 * the marks alone when no model answered; `approval: draft` until the
 * professor says the parts are right. A split moves no words and changes no
 * citation — `[Q0 take 1 @ 12.3s]` stays what it was — it only says which
 * criterion each stretch of the dialogue was about.
 */
export interface Split {
  question_id: string;
  take: number;
  parts: SplitPart[];
  by: string;
  at: string;
  approval: "draft" | "approved";
  notes?: string[];
}

export const splitOf = (session: Session | null, questionId: string, take: number): Split | null =>
  session?.splits?.find((split) => split.question_id === questionId && split.take === take) ?? null;

/** Which part a segment belongs to: the one holding its middle, or null. */
export const partOf = (parts: SplitPart[], segment: Segment): number | null => {
  const middle = (segment.start + segment.end) / 2;
  const index = parts.findIndex((part) => middle >= part.start && middle < part.end);
  return index < 0 ? null : index;
};

export const SPLIT_SYSTEM = [
  "You divide the transcript of a university oral defence, recorded in one piece, into its questions.",
  "Each part begins where the professor, or the assistant asking on their behalf, asks something new and ends where the next begins. You never grade and never judge the answers.",
  "Your only output is the parts, as JSON.",
].join(" ");

const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** The prompt for one split: the prepared questions, the rubric, the professor's marks and the timed dialogue. */
export const splitPrompt = (context: { answer: Answer; questions: Question[]; criteria: Criterion[] }): string => {
  const { answer } = context;
  const prepared = context.questions.filter((question) => question.kind !== "whole");
  const voice = (segment: Segment): string =>
    segment.speaker === "professor" ? "PROFESSOR" : segment.speaker === "assistant" ? "ASSISTANT" : segment.speaker === "unknown" ? "OTHER" : segment.speaker === "student" ? "STUDENT" : segment.speaker_id ?? "VOICE";
  return [
    `## Prepared questions`,
    ...(prepared.length
      ? prepared.map((question) => `${question.id}${question.criterion_id ? ` [${question.criterion_id}]` : ""}: ${question.text}`)
      : ["(none — every question was asked off the cuff)"]),
    "",
    "## Rubric criteria",
    ...(context.criteria.length ? context.criteria.map((criterion) => `${criterion.criterion_id}: ${criterion.title}${criterion.description ? ` — ${criterion.description}` : ""}`) : ["(none)"]),
    "",
    ...(answer.assistant_spoke?.length
      ? ["## Where the assistant began each question (it asked them aloud; these starts are exact, not hints)"]
      : ["## Where the professor pressed for a new question"]),
    ...(answer.marks?.length
      ? answer.marks.map((mark) => `${mark.at.toFixed(1)}s${mark.question_id ? ` — ${answer.assistant_spoke?.length ? "it asked" : "they picked"} ${mark.question_id}` : ""}`)
      : ["(no presses: find every question from the words)"]),
    "",
    `## The dialogue (${answer.seconds ? `${answer.seconds}s` : "length unknown"}; ${answer.transcript?.speakers?.unclear ? "voices not settled, so the labels may be wrong — judge from what is said" : "voices as labelled"})`,
    ...(answer.transcript?.segments ?? []).map((segment) => `[${segment.start.toFixed(1)}–${segment.end.toFixed(1)}] ${voice(segment)}: ${segment.text}`),
    "",
    "Return only a JSON object:",
    '{"parts": [{"start": 12.0, "end": 64.5, "asked": "...", "question_id": "Q2" or null, "criterion_id": "CRIT-..." or null}]}',
    "",
    "Rules:",
    "- One part per question the professor asked, in order. A follow-up or a rephrasing of the same question stays in its part; a new topic starts a new part.",
    "- start is where the professor begins asking, end where the next part starts (or the end of the dialogue). Use the times shown.",
    "- A press is a hint: the professor may have pressed a few seconds late, twice, or not at all. Trust the words over the presses.",
    "- question_id names the prepared question asked, even in other words; null when the professor asked something not prepared.",
    "- criterion_id is the criterion the answer is evidence for: the prepared question's, or the closest one in the rubric; null when none fits.",
    "- asked is the professor's question in a few words, in the language they asked it.",
    "- Greetings, consent and goodbyes before the first question or after the last belong to no part.",
  ].join("\n");
};

/**
 * The parts the model returned (its reply's text, or the object parsed from
 * it), checked rather than trusted.
 *
 * Times are put in order and inside the take, an overlap is cut where the
 * later part begins, and an empty part is dropped. A question the desk does
 * not have becomes null, a criterion the rubric does not have likewise, and a
 * prepared question's own criterion fills one left empty. Anything unusable
 * falls back to the professor's marks. Each mark not inside a part asking
 * that question is noted, for the professor to look at.
 */
export const checkSplit = (
  reply: any,
  context: { answer: Answer; questions: Question[]; criteria: Criterion[]; by: string; at: string },
): Split => {
  const { answer } = context;
  const notes: string[] = [];
  const segments = answer.transcript?.segments ?? [];
  const length = answer.seconds ?? answer.transcript?.seconds ?? segments.at(-1)?.end ?? 0;
  const byId = new Map(context.questions.filter((q) => q.kind !== "whole").map((q) => [q.id, q]));
  const known = new Set(context.criteria.map((criterion) => criterion.criterion_id));
  const parsed = typeof reply === "string" ? parseReply(reply) : reply;
  const raw = Array.isArray(parsed?.parts) ? parsed.parts : null;
  const fallback = (why: string): Split => {
    const marked = splitFromMarks(context);
    return { ...marked, notes: [why, ...(marked.notes ?? [])] };
  };
  if (!raw || !raw.length) return fallback(raw ? "the model found no questions" : "the model's reply was not a split");
  const parts: SplitPart[] = [];
  for (const entry of raw
    .map((entry: any) => ({ entry, start: Number(entry?.start), end: Number(entry?.end) }))
    .filter((item: any) => Number.isFinite(item.start))
    .sort((a: any, b: any) => a.start - b.start)) {
    const start = Math.max(0, Math.min(entry.start, length));
    let end = Number.isFinite(entry.end) ? Math.min(entry.end, length || entry.end) : length;
    const previous = parts.at(-1);
    if (previous && previous.end > start) previous.end = start;
    if (!(end > start)) {
      end = length;
      if (!(end > start)) continue;
    }
    let questionId = entry.entry?.question_id ? String(entry.entry.question_id) : null;
    if (questionId && !byId.has(questionId)) {
      notes.push(`part ${parts.length + 1}: ${questionId} is not a prepared question — left unset`);
      questionId = null;
    }
    let criterion = entry.entry?.criterion_id ? String(entry.entry.criterion_id) : null;
    if (criterion && !known.has(criterion)) {
      notes.push(`part ${parts.length + 1}: criterion ${criterion} is not in the rubric — left unset`);
      criterion = null;
    }
    if (!criterion && questionId) criterion = byId.get(questionId)!.criterion_id;
    parts.push({ question_id: questionId, asked: String(entry.entry?.asked ?? "").trim() || "(not said)", criterion_id: criterion, start, end });
  }
  const kept = parts.filter((part) => part.end > part.start);
  if (!kept.length) return fallback("no part the model returned had a time inside the recording");
  for (const mark of answer.marks ?? []) {
    if (!mark.question_id) continue;
    const holding = kept.find((part) => mark.at >= part.start - 5 && mark.at < part.end);
    if (!holding || holding.question_id !== mark.question_id) {
      notes.push(`you picked ${mark.question_id} at ${clockOf(mark.at)}, but the split puts ${holding?.question_id ?? "no prepared question"} there`);
    }
  }
  return {
    question_id: answer.question_id,
    take: answer.take,
    parts: kept,
    by: context.by,
    at: context.at,
    approval: "draft",
    ...(notes.length ? { notes } : {}),
  };
};

/**
 * The split the professor's own presses make, with no model: each press
 * starts a part that runs to the next. What the model falls back to, and
 * what a defence recorded with presses gets when no model can be asked.
 */
export const splitFromMarks = (context: { answer: Answer; questions: Question[]; criteria?: Criterion[]; by?: string; at: string }): Split => {
  const { answer } = context;
  const length = answer.seconds ?? answer.transcript?.seconds ?? answer.transcript?.segments.at(-1)?.end ?? 0;
  const marks = [...(answer.marks ?? [])].filter((mark) => mark.at >= 0 && mark.at < length).sort((a, b) => a.at - b.at);
  const byId = new Map(context.questions.map((q) => [q.id, q]));
  const parts = marks.map((mark, index) => {
    const question = mark.question_id ? byId.get(mark.question_id) : undefined;
    return {
      question_id: question ? question.id : null,
      asked: question ? question.text : `question ${index + 1}, as marked`,
      criterion_id: question?.criterion_id ?? null,
      start: mark.at,
      end: marks[index + 1]?.at ?? length,
    };
  });
  return {
    question_id: answer.question_id,
    take: answer.take,
    parts: parts.filter((part) => part.end > part.start),
    by: "your presses, without a model",
    at: context.at,
    approval: "draft",
    ...(marks.length ? {} : { notes: ["no presses to split by either: the defence stays one piece"] }),
  };
};

/** Keep a split, replacing any earlier one of the same take. */
export const recordSplit = (place: DefencePlace, split: Split): Split => {
  const session = readSession(place.session);
  if (!session?.answers.some((answer) => answer.question_id === split.question_id && answer.take === split.take)) {
    throw new Error(`no take ${split.take} of ${split.question_id} in ${place.session}`);
  }
  session.splits = [...(session.splits ?? []).filter((entry) => !(entry.question_id === split.question_id && entry.take === split.take)), split];
  writeSession(place.session, session);
  return split;
};

/** The professor says the parts are right. */
export const approveSplit = (place: DefencePlace, questionId: string, take: number): Split => {
  const session = readSession(place.session);
  const split = splitOf(session, questionId, take);
  if (!session || !split) throw new Error(`take ${take} of ${questionId} has not been split`);
  split.approval = "approved";
  writeSession(place.session, session);
  return split;
};

// --------------------------------------------------------------------------
// Live captions (AGT-5)
// --------------------------------------------------------------------------

/**
 * Transcribe a few seconds of a take still being recorded, for the captions
 * the desk shows while the student is answering.
 *
 * Provider-agnostic: the desk sends short, self-contained pieces of audio,
 * and each goes through the same connection as a whole take, so captions work
 * with Scribe, Groq and a Whisper server on campus alike. Nothing is kept. The
 * piece is written to a temporary file in the private folder only because a
 * transcriber reads a file, and removed whatever happens. The transcript that
 * counts — cited, graded, replayed — is still the whole take's, made when the
 * answer ends. Consent is checked as for a take: no agreement, no captions.
 */
export const captionAudio = async (options: {
  place: DefencePlace;
  bytes: Uint8Array;
  mime: string;
  transcribe: Transcriber;
  language?: string | null;
  prompt?: string | null;
}): Promise<{ text: string; segments: Segment[] }> => {
  if (!consentGiven(readSession(options.place.session))) {
    throw new Error("no recorded consent: nothing is transcribed, not even a caption");
  }
  const extension = audioExtension(options.mime);
  if (!extension) throw new Error(`${options.mime} is not an audio type this transcribes`);
  const folder = join(options.place.dir, "captions");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `piece-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`);
  writeFileSync(path, options.bytes);
  try {
    const transcript = await options.transcribe(
      { path, mime: options.mime.split(";")[0]!.trim() },
      { language: options.language ?? null, prompt: options.prompt ?? null },
    );
    return { text: transcript.text, segments: transcript.segments };
  } finally {
    rmSync(path, { force: true });
  }
};