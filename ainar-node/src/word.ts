/**
 * The professor's word from chat (POL-5, E46).
 *
 * The harness reads the professor's own message as it enters a turn and, when
 * it plainly orders something the policy lets chat order (`chat` in
 * policy.ts), writes a **grant**: exactly those actions, on exactly the
 * records the message names, for that turn of that session. It signs the
 * grant with its press key, so the CLI checks a grant as it checks a press:
 * a signature only a running harness can make.
 *
 * No model reads the message. `readWord` is a fixed reading, and it is built
 * to miss rather than to overreach: a miss costs the professor one press on
 * the card the refusal makes; an overreach is a publication nobody asked for.
 * So a clause grants nothing when it
 *
 *   - asks ("опубликовать HW3?", "можно ли…", "should I…"),
 *   - is conditional ("если всё ок, опубликуй", "if…", "after…"),
 *   - negates anything ("не публикуй", "don't"),
 *   - names its action without an order ("лекция 5 готова" accepts; it does
 *     not publish), or
 *   - names a record two assessments could be.
 *
 * And a message grants nothing at all when it asks anything, runs to more
 * than one paragraph or a few lines, or quotes: a pasted student's email
 * ("Отправьте, пожалуйста, оценки по квизу 1 в Canvas. Что ответить?") is
 * not the professor's order.
 *
 * Where the word comes from, and where it does not (2026-12-19):
 *
 *   - DSH: the pane's harness reads `user/message` events with
 *     `source.kind === "user"` in root sessions only. A subagent's prompt is
 *     also `kind: "user"`, written by the assistant, so child sessions never
 *     grant. Messages the harness writes itself (a card's outcome) and text
 *     relayed from Telegram do not grant either: in Telegram, the word is a
 *     tap on a card, by the professor's decision.
 *   - Claude Code: a `UserPromptSubmit` hook sees the prompt, but it is a
 *     short-lived process with no harness key, and Claude Code has no sandbox
 *     to stop the assistant writing a grant file itself. An unsigned grant
 *     would make `lms push` forgeable from chat, undoing POL-2, so the CLI
 *     takes signed grants only and Claude Code has no word from chat until
 *     POL-13 closes `~/.ainar` to it.
 *
 * What it does not stop, said plainly: the assistant's shell can name another
 * session (`DSH_SESSION_ID`) in the same course and use that session's grant
 * for the turn it lasts. It is the same professor's word, for the same named
 * records; it is still recorded in the ledger as used.
 */

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { positionalOf } from "./argv.ts";
import { ACTIONS, actionForArgv, type Action } from "./policy.ts";
import { ainarFolder, signRecord, signedByHarness } from "./press.ts";

/** How long a grant lasts if the harness never sees its turn end. */
export const GRANT_TTL_MS = 30 * 60_000;

// --------------------------------------------------------------------------
// Reading a message
// --------------------------------------------------------------------------

/** One action a message orders, with what it names. */
export interface Ordered {
  id: string;
  /** For `publish`: which ones (`page`, `telegram`, …). */
  subs: string[];
  /** Record ids named in the same clause. */
  records: string[];
}

/** The records a message may name, from the course: assessments by id and by what people call them. */
export interface RecordIndex {
  /** `hw:3` → the ids it could be. */
  byKind: Map<string, Set<string>>;
  /** A whole title, normalised, → its id. */
  byTitle: Map<string, string>;
}

/** What people call an assessment, with a number after it. */
const KINDS: Record<string, readonly string[]> = {
  hw: ["hw", "homework", "дз", "домашк", "домашн", "задани"],
  quiz: ["quiz", "квиз", "тест"],
  midterm: ["midterm", "рубежк", "рубежн", "рк"],
  exam: ["exam", "экзамен", "final", "финал"],
  lab: ["lab", "лаб"],
  project: ["project", "проект"],
};

const QUESTION = new Set(["ли", "можно", "стоит", "should", "can", "could", "shall", "would", "may", "might", "whether", "почему", "зачем"]);
const CONDITION = new Set(["если", "когда", "после", "пока", "как", "if", "when", "once", "after", "unless", "until", "before", "перед"]);
const NEGATION = new Set(["не", "нельзя", "ни", "нет", "без", "not", "no", "never", "dont", "don", "doesnt", "nothing"]);
/** Words that end one order and begin another inside a sentence. */
const BREAK = new Set(["а", "но", "однако", "but", "however"]);

const ID = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/gi;

/** Lower case, ё as е, letters and digits apart: "HW3" → "hw 3". */
const normal = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/(\p{L})(\d)/gu, "$1 $2")
    .replace(/(\d)(\p{L})/gu, "$1 $2");

const tokens = (text: string): string[] => normal(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const begins = (token: string, stems: readonly string[]): boolean => stems.some((stem) => token.startsWith(stem));

/** `kind:number` for each "HW 3", "домашку 3", "Quiz 1" in the tokens. */
const kindNumbers = (words: string[]): string[] => {
  const found: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const kind = Object.keys(KINDS).find((name) => begins(words[at]!, KINDS[name]!));
    if (!kind) continue;
    // "HW 3", "домашнее задание 3", "задание № 3": a number within two words.
    for (let ahead = at + 1; ahead <= at + 3 && ahead < words.length; ahead += 1) {
      if (/^\d+$/.test(words[ahead]!)) {
        found.push(`${kind}:${Number(words[ahead])}`);
        break;
      }
    }
  }
  return found;
};

/** The records index for a course's assessments. */
export const recordIndex = (assessments: readonly { assessment_id: string; title?: string | null }[]): RecordIndex => {
  const byKind = new Map<string, Set<string>>();
  const byTitle = new Map<string, string>();
  for (const assessment of assessments) {
    const id = String(assessment.assessment_id);
    const title = String(assessment.title ?? "");
    for (const key of new Set(kindNumbers(tokens(title)))) {
      if (!byKind.has(key)) byKind.set(key, new Set());
      byKind.get(key)!.add(id);
    }
    const whole = tokens(title).join(" ");
    // A one-word title ("Midterm") is too easily said in passing to name a record.
    if (whole.includes(" ")) byTitle.set(whole, id);
  }
  return { byKind, byTitle };
};

/** Longer than this, a message is a letter, a paste or a plan, not an order. */
const MAX_ORDER_LENGTH = 400;

/** The message an order may be read from, or null when it is no order at all. */
const orderable = (text: string): string | null => {
  if (text.includes("?") || /\n\s*\n/.test(text) || text.length > MAX_ORDER_LENGTH) return null;
  // Quoted lines and quoted text are someone else's words.
  if (/^\s*>/m.test(text) || /[«»“”„]/.test(text) || /"[^"]*\p{L}[^"]*"/u.test(text)) return null;
  return text;
};

/** The clauses of a message, each with whether it asked. */
const clauses = (text: string): { text: string; asked: boolean }[] => {
  const out: { text: string; asked: boolean }[] = [];
  for (const found of text.matchAll(/[^.!?;\n]+[.!?;\n]*/g)) {
    const raw = found[0];
    const asked = raw.includes("?");
    // "опубликуй HW3, а HW4 не надо": the order ends at "а".
    let part: string[] = [];
    for (const piece of raw.split(/(\s+)/)) {
      if (BREAK.has(normal(piece).replace(/[^\p{L}]/gu, ""))) {
        if (part.join("").trim()) out.push({ text: part.join(""), asked });
        part = [];
        continue;
      }
      part.push(piece);
    }
    if (part.join("").trim()) out.push({ text: part.join(""), asked });
  }
  return out;
};

/** The records a clause names: ids written out, and assessments by what people call them. */
const named = (clause: string, words: string[], index: RecordIndex | null): string[] => {
  const ids = new Set<string>();
  for (const found of clause.matchAll(ID)) ids.add(found[0].toUpperCase());
  if (index) {
    for (const key of kindNumbers(words)) {
      const candidates = index.byKind.get(key);
      // Two assessments answer to "HW 3": the professor named neither.
      if (candidates && candidates.size === 1) ids.add([...candidates][0]!);
    }
    const whole = ` ${words.join(" ")} `;
    const titles = [...index.byTitle.keys()].filter((title) => whole.includes(` ${title} `));
    // "Midterm 1 retake" names the retake, not also "Midterm 1" inside it.
    for (const title of titles) if (!titles.some((other) => other !== title && ` ${other} `.includes(` ${title} `))) ids.add(index.byTitle.get(title)!);
  }
  return [...ids];
};

/**
 * What a message orders, read without a model. `index` is the course's
 * records; it is asked for only when some clause orders something, since most
 * messages order nothing and reading a course takes time.
 */
export const readWord = (text: string, index: RecordIndex | null | (() => RecordIndex | null) = null): Ordered[] => {
  const orders: Ordered[] = [];
  let records: RecordIndex | null | undefined = typeof index === "function" ? undefined : index;
  const message = orderable(String(text ?? ""));
  if (message === null) return orders;
  for (const clause of clauses(message)) {
    if (clause.asked) continue;
    const words = tokens(clause.text);
    if (!words.length || words.some((word) => QUESTION.has(word) || CONDITION.has(word) || NEGATION.has(word))) continue;
    for (const action of ACTIONS) {
      const chat = action.chat;
      if (!chat) continue;
      if (!words.some((word) => chat.verbs.includes(word))) continue;
      if (!(chat.nouns ?? []).every((group) => words.some((word) => begins(word, group)))) continue;
      if (chat.unless && words.some((word) => begins(word, chat.unless!))) continue;
      const subs = Object.entries(chat.subs ?? {})
        .filter(([, stems]) => words.some((word) => begins(word, stems)))
        .map(([sub]) => sub);
      if (chat.subs && !subs.length) continue;
      if (records === undefined) records = (index as () => RecordIndex | null)();
      orders.push({ id: action.id, subs, records: named(clause.text, words, records) });
    }
  }
  return orders;
};

// --------------------------------------------------------------------------
// Grants
// --------------------------------------------------------------------------

export interface Grant {
  v: 1;
  /** The DSH session whose turn this is. */
  session: string;
  /** The course workspace the session stands in. */
  root: string;
  /** The message's id, and the hash of its text: the grant names what it was read from. */
  message: string;
  text: string;
  at: number;
  expires: number;
  /** The workspace's runs: a run id on a command line names no record. */
  runs: string[];
  actions: Ordered[];
}

export interface SignedGrant {
  grant: Grant;
  key: string;
  sig: string;
}

/** Where grants and the ledger of the word are kept: `~/.ainar/words`. */
export const wordsDir = (): string => ainarFolder("AINAR_WORDS_DIR", "words");

const grantFile = (session: string): string => join(wordsDir(), "grants", `${session.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Note what the word did, one line, in `~/.ainar/words/ledger.jsonl`. */
export const noteWord = (entry: Record<string, unknown>): void => {
  try {
    mkdirSync(wordsDir(), { recursive: true });
    appendFileSync(join(wordsDir(), "ledger.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  } catch {
    // A ledger that cannot be written must not stop the professor's word.
  }
};

/**
 * The harness's half: read one message of the professor's and keep, signed,
 * what it orders, in place of the session's last grant. A message that
 * orders nothing leaves the session with none.
 */
export const grantFromMessage = (input: {
  session: string;
  root: string;
  message: string;
  text: string;
  runs: string[];
  index: RecordIndex | null | (() => RecordIndex | null);
  now?: number;
}): SignedGrant | null => {
  revokeGrant(input.session);
  const actions = readWord(input.text, input.index);
  if (!actions.length) return null;
  const at = input.now ?? Date.now();
  const grant: Grant = {
    v: 1,
    session: input.session,
    root: resolve(input.root),
    message: input.message,
    text: sha256(input.text),
    at,
    expires: at + GRANT_TTL_MS,
    runs: input.runs,
    actions,
  };
  const signed: SignedGrant = { grant, ...signRecord(grant) };
  mkdirSync(join(wordsDir(), "grants"), { recursive: true });
  writeFileSync(grantFile(input.session), JSON.stringify(signed, null, 2), { mode: 0o600 });
  noteWord({ event: "granted", session: input.session, message: input.message, actions });
  return signed;
};

/** The harness's half: the turn ended, and its grant with it. */
export const revokeGrant = (session: string): void => {
  try {
    unlinkSync(grantFile(session));
  } catch {
    // None was kept.
  }
};

/** The session's grant, if a running harness signed it and it has not run out. */
export const currentGrant = (session: string, now = Date.now()): { grant: Grant } | { why: string } => {
  const file = grantFile(session);
  if (!existsSync(file)) return { why: "the professor's message this turn ordered nothing the policy lets chat order" };
  let signed: SignedGrant;
  try {
    signed = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return { why: "the grant could not be read" };
  }
  if (!signed?.grant || !signedByHarness(signed.grant, signed.key, signed.sig)) return { why: "the grant was signed by no harness running now" };
  if (signed.grant.session !== session) return { why: "the grant is another session's" };
  if (now > signed.grant.expires) return { why: "the grant has run out" };
  return { grant: signed.grant };
};

const ID_ARG = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;

const sameRoot = (a: string, b: string): boolean =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/**
 * Whether a grant covers this command line: its action, the one the command
 * chooses (`publish page`), and every record id on it, run ids aside. A
 * command reading its payload from stdin is never covered: the professor has
 * not seen what it carries.
 */
export const covers = (grant: Grant, argv: readonly string[], root: string): { ok: true; action: Action } | { ok: false; why: string } => {
  const action = actionForArgv(argv);
  if (!action) return { ok: false, why: "the command is none the policy names" };
  if (!sameRoot(grant.root, root)) return { ok: false, why: "the grant is for another course workspace" };
  if (argv.includes("-")) return { ok: false, why: "it reads its payload from stdin, which the professor has not seen" };
  // Ordering a post is not ordering one taken down (POL-7's Undo is a press).
  if (argv.includes("--delete")) return { ok: false, why: "a deletion is not what the professor ordered" };
  const ordered = grant.actions.filter((entry) => entry.id === action.id);
  const sub = action.chat?.subs ? positionalOf(argv)[action.cli?.command.length ?? 1] : null;
  const ids = argv.filter((word) => ID_ARG.test(word) && !grant.runs.includes(word));
  // Unlike a press (press.ts `covers`), an ordered `sync run` does not cover
  // the `lms push` a grades sync hands its work to: from the shell, that child
  // is the same command line the assistant could type itself. A sync ordered
  // in chat stops at that step, whose refusal comes to the professor as a card.
  const fits = ordered.find((entry) => (sub == null || entry.subs.includes(sub)) && ids.every((id) => entry.records.includes(id)));
  if (fits) return { ok: true, action };
  if (!ordered.length) return { ok: false, why: `the professor's message did not order "${action.title}"` };
  if (sub != null && !ordered.some((entry) => entry.subs.includes(sub))) return { ok: false, why: `the professor's message did not name "${sub}"` };
  const missing = ids.filter((id) => !ordered.some((entry) => entry.records.includes(id)));
  return { ok: false, why: `the professor's message did not name ${missing.join(", ")}` };
};

/**
 * The line a command run on a grant prints, for the harness to note in the
 * ledger: DSH's sandbox lets the assistant's shell read `~/.ainar` but not
 * write it, so the CLI's own `noteWord` is lost there. Anyone can print the
 * line; it only adds to a record of what ran.
 */
export const WORD_USED = "ainar-word-used:";

export const wordUsedLine = (entry: Record<string, unknown>): string =>
  `${WORD_USED} ${Buffer.from(JSON.stringify(entry)).toString("base64url")}`;

/** The entry a tool result's `ainar-word-used:` line carries, or null. */
export const readWordUsed = (text: string): Record<string, unknown> | null => {
  const found = new RegExp(`${WORD_USED} ([A-Za-z0-9_-]+)`).exec(text);
  if (!found) return null;
  try {
    const entry = JSON.parse(Buffer.from(found[1]!, "base64url").toString("utf-8"));
    return entry && typeof entry === "object" && !Array.isArray(entry) ? entry : null;
  } catch {
    return null;
  }
};

/** The CLI's half: whether this command carries the professor's word from chat. */
export const grantFor = (
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  root: string,
  now = Date.now(),
): { via: "grant"; grant: Grant } | { via: null; why: string } => {
  const session = env.DSH_SESSION_ID;
  if (!session) return { via: null, why: "no DSH session to have a word from chat" };
  const found = currentGrant(session, now);
  if ("why" in found) return { via: null, why: found.why };
  const covered = covers(found.grant, argv, root);
  if (!covered.ok) return { via: null, why: covered.why };
  return { via: "grant", grant: found.grant };
};
