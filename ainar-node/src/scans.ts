/**
 * Scanned papers: from a pile of PDFs to pseudonymous records a grader can use.
 *
 * A handwritten exam comes back from the scanner as PDFs that carry names and
 * handwriting, so they never enter the repository (STORAGE.md §5, "Scanned
 * papers"). They live under the private submissions folder:
 *
 *     ~/.ainar/submissions/<RUN>/<ASSESSMENT>/
 *       _inbox/            the PDFs as uploaded, and plan.yaml — who is where
 *       _inbox/done/       a batch every page of which has been placed
 *       <STUDENT>/         scan.pdf, scan.json, transcript.yaml
 *
 * Four steps, and the split between them is the point. The machine does what
 * is deterministic — counting pages, splitting, looking a number up in the
 * roster, writing records. Reading a cover page or a handwritten answer is a
 * judgement, made by whoever reads the pages (the agent, or the professor),
 * and written down in a file this module then checks rather than trusts:
 *
 * 1. **plan** — list the PDFs in `_inbox/` and propose how they split. Three
 *    starting shapes: one paper per file; a fixed number of pages per paper
 *    (duplex is 2 per sheet); or nothing, for a batch whose papers vary in
 *    length, where the reader fills the ranges in from the cover pages.
 * 2. **apply** — check the plan (every page of every file used exactly once, a
 *    variant the assessment has), resolve each paper to a pseudonym through the
 *    private roster, split it out to `<STUDENT>/scan.pdf`, and write one
 *    Submission per student into the course. A paper that matches nobody, or
 *    two people, is left in the plan with the problem written beside it —
 *    never guessed.
 * 3. **transcript** — the reader fills `<STUDENT>/transcript.yaml`, one entry
 *    per question of that student's variant: the options marked, or the answer
 *    as written, the page, and how sure they are.
 * 4. **record** — a complete transcript becomes ItemResponses in the course,
 *    marked `approval: draft`: a model read that handwriting, and a misread is
 *    the kind of mistake a person catches. `ainar score-items` then scores the
 *    choice items; `/grade-batch` grades the written ones against the rubric,
 *    citing the scan by reference.
 *
 * Nothing here calls a model, and nothing here names a student outside the
 * private folder. The two reading steps that do call one are their own
 * modules: `src/scan-names.ts` (`scans names`) reads the covers into the plan
 * between 1 and 2, and `src/scan-read.ts` (`scans read`) fills step 3.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { degrees, PDFDocument } from "pdf-lib";
import { parse, stringify } from "yaml";
import { ItemResponse, Submission } from "./model/assessment.ts";
import { pseudonym, RosterStore, type Person } from "./roster.ts";
import { privateAvailable } from "./storage/resolve.ts";

// --------------------------------------------------------------------------
// Where
// --------------------------------------------------------------------------

/** The private submissions folder. Never inside the repository. */
export const submissionsDir = (explicit?: string | null): string => {
  const expand = (value: string): string =>
    value.startsWith("~") ? resolve(homedir(), value.slice(1).replace(/^[\\/]/, "")) : resolve(value);
  if (explicit) return expand(explicit);
  const fromEnv = (process.env.AINAR_SUBMISSIONS_DIR ?? "").trim();
  if (fromEnv) return expand(fromEnv);
  return join(homedir(), ".ainar", "submissions");
};

export interface ScanPlace {
  /** The private submissions folder, for `ensureLocal` and `privateAvailable`. */
  submissions: string;
  /** `<submissions>/<RUN>/<ASSESSMENT>` */
  base: string;
  inbox: string;
  done: string;
  plan: string;
}

export const scanPlace = (submissions: string, courseVersionId: string, assessmentId: string): ScanPlace => {
  const base = join(submissions, courseVersionId, assessmentId);
  const inbox = join(base, "_inbox");
  return { submissions, base, inbox, done: join(inbox, "done"), plan: join(inbox, "plan.yaml") };
};

/** How a grader's evidence names a scan without copying it. */
export const scanRef = (courseVersionId: string, assessmentId: string, studentId: string): string =>
  `private://submissions/${courseVersionId}/${assessmentId}/${studentId}/scan.pdf`;

const short = (id: string, prefix: string): string => (id.startsWith(prefix) ? id.slice(prefix.length) : id);

/** `SUB-4F2A7Q-MIDTERM` — the same shape `lms import-submissions` writes. */
export const scanSubmissionId = (studentId: string, assessmentId: string): string =>
  `SUB-${short(studentId, "STUDENT-")}-${short(assessmentId, "ASSESSMENT-")}`;

/** `RESP-4F2A7Q-MID-03` — one student's answer to one item. */
export const scanResponseId = (studentId: string, itemId: string): string =>
  `RESP-${short(studentId, "STUDENT-")}-${short(itemId, "ITEM-")}`;

const digest = (bytes: Uint8Array): string => "sha256:" + createHash("sha256").update(bytes).digest("hex");

const PLAN_HEADER =
  "# PRIVATE — who is on which pages, read off the cover pages. It holds names,\n" +
  "# so it lives here, outside the repository, and nowhere else.\n" +
  "#\n" +
  "# One entry per paper. `pages` is a range in that file (1-5, or 1-3,7).\n" +
  "# Say who it is with `number` (the student number as written, in quotes so a\n" +
  "# leading zero survives: \"0012345\") or `name`, or\n" +
  "# `student` if you already know the pseudonym. `variant` when the exam has\n" +
  "# versions. A page that is nobody's — the question sheet, a blank — is its\n" +
  "# own entry with `skip: <why>`. Every page of every file is used exactly once.\n" +
  "# `ainar scans apply` writes `resolved` or `problem` beside each entry, and\n" +
  "# `match: words` (same words, other script, patronymic left off),\n" +
  "# `match: close` (a near spelling — check it) or `match: partial` (one word\n" +
  "# written, and one enrolled student has it — check it) when a name was not\n" +
  "# exact. `also` lists other names written on the cover. Two papers that\n" +
  "# resolve to one student are both held, with `clash` naming the other: write\n" +
  "# `skip: spoiled copy` on the one that is not the paper, or `student:` on the\n" +
  "# one that is somebody else's.\n\n";

const TRANSCRIPT_HEADER =
  "# PRIVATE — the answers as read off this student's pages. Outside the\n" +
  "# repository. Fill one entry per question:\n" +
  "#   choice items   chosen: [b]           the options marked\n" +
  "#   written items  text: ...             the answer as written, word for word\n" +
  "#   unanswered     blank: true\n" +
  "# and for each: page (1-based, in scan.pdf) and confidence: high | medium | low.\n" +
  "# `ainar scans record` refuses a transcript with an entry left unread.\n\n";

// --------------------------------------------------------------------------
// The plan
// --------------------------------------------------------------------------

export interface PlanPaper {
  pages: string;
  number?: string;
  name?: string;
  /**
   * Other names written on the cover, as read: above the title, in a margin.
   * Tried when `name` alone does not place the paper, and a paper whose names
   * point at two different students is held.
   */
  also?: string[];
  student?: string;
  variant?: string;
  skip?: string;
  confidence?: string;
  /** Set by `scans names` (src/scan-names.ts): the model that read the cover, when it did. */
  read_by?: string;
  /**
   * Set by `scans names` when this range's cover is not its first page: the
   * same pages with the cover first, for a person to copy into `pages` once
   * they have looked. Never applied by itself — a cover inside a range can also
   * be the next student's, where the split drifted.
   */
  reorder?: string;
  /** Degrees to turn a page by, keyed by its page number in the file. */
  rotate?: Record<string, number>;
  note?: string;
  resolved?: string;
  /** Beside `resolved` when the name was not matched word for word. */
  match?: NameMatch;
  /**
   * Students the professor said this paper is not. Once there is one, the name
   * no longer places the paper — only a `student:` does — and those people are
   * never suggested for it again.
   */
  not?: string[];
  problem?: string;
  /** Beside `problem` when another paper resolves to the same student: that paper, as `file#pages`. */
  clash?: string[];
}

export interface PlanSource {
  file: string;
  page_count: number;
  checksum: string;
  papers: PlanPaper[];
}

export interface ScanPlan {
  course_version_id: string;
  assessment_id: string;
  sources: PlanSource[];
}

/** `1-5`, `3`, `1-3,7` → 1-based page numbers, in the order written. */
export const parsePages = (spec: string | number): number[] => {
  const pages: number[] = [];
  for (const part of String(spec).split(",")) {
    const trimmed = part.trim();
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (to < from) throw new Error(`page range ${trimmed} runs backwards`);
      for (let page = from; page <= to; page += 1) pages.push(page);
    } else if (/^\d+$/.test(trimmed)) {
      pages.push(Number(trimmed));
    } else {
      throw new Error(`cannot read page range "${trimmed}" — write 1-5, 3, or 1-3,7`);
    }
  }
  return pages;
};

/** The other way: [2, 1, 3, 4, 5] → `2,1,3-5`, runs going up written as ranges. */
export const pagesSpec = (pages: number[]): string => {
  const parts: string[] = [];
  for (let start = 0; start < pages.length; ) {
    let end = start;
    while (end + 1 < pages.length && pages[end + 1] === pages[end]! + 1) end += 1;
    parts.push(end > start ? `${pages[start]}-${pages[end]}` : String(pages[start]));
    start = end + 1;
  }
  return parts.join(",");
};

const range = (from: number, to: number): string => (from === to ? `${from}` : `${from}-${to}`);

export type Shape = { kind: "per-file" } | { kind: "fixed"; pagesPerPaper: number } | { kind: "read" };

/** The papers a file is proposed to hold, before anybody has read it. */
export const proposePapers = (pageCount: number, shape: Shape): PlanPaper[] => {
  if (shape.kind === "per-file") return [{ pages: range(1, pageCount) }];
  if (shape.kind === "read") return [];
  const size = shape.pagesPerPaper;
  const papers: PlanPaper[] = [];
  for (let start = 1; start <= pageCount; start += size) {
    papers.push({ pages: range(start, Math.min(start + size - 1, pageCount)) });
  }
  const last = papers.at(-1);
  if (last && pageCount % size !== 0) {
    last.note = `only ${pageCount % size} page(s) where ${size} were expected — a missing page, or a split to fix`;
  }
  return papers;
};

const pdfFiles = (directory: string): string[] => {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => /\.pdf$/i.test(name) && statSync(join(directory, name)).isFile())
    .sort();
};

export const readPlan = (place: ScanPlace): ScanPlan | null => {
  if (!existsSync(place.plan)) return null;
  const plan = parse(readFileSync(place.plan, "utf-8")) as ScanPlan | null;
  if (!plan || !Array.isArray(plan.sources)) throw new Error(`${place.plan} is not a scan plan`);
  for (const source of plan.sources) source.papers ??= [];
  return plan;
};

export const writePlan = (place: ScanPlace, plan: ScanPlan): void => {
  mkdirSync(place.inbox, { recursive: true });
  writeFileSync(place.plan, PLAN_HEADER + stringify(plan, { lineWidth: 0 }), "utf-8");
};

export interface PlanResult {
  plan: ScanPlan;
  added: string[];
  kept: string[];
  changed: string[];
}

/**
 * List the PDFs in `_inbox/` and propose how each splits.
 *
 * Additive: a file already in the plan keeps what somebody wrote for it, so a
 * late paper dropped in next week is added without undoing this week's reading.
 * A file whose bytes changed since it was planned is re-proposed and named, so
 * a rescan is never split by the old ranges.
 */
export const planScans = async (
  place: ScanPlace,
  ids: { courseVersionId: string; assessmentId: string },
  shape: Shape,
): Promise<PlanResult> => {
  const existing = readPlan(place);
  const plan: ScanPlan = existing ?? {
    course_version_id: ids.courseVersionId,
    assessment_id: ids.assessmentId,
    sources: [],
  };
  const result: PlanResult = { plan, added: [], kept: [], changed: [] };
  for (const file of pdfFiles(place.inbox)) {
    const bytes = readFileSync(join(place.inbox, file));
    const checksum = digest(bytes);
    const pageCount = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
    const known = plan.sources.find((source) => source.file === file);
    if (known && known.checksum === checksum) {
      result.kept.push(file);
      continue;
    }
    const fresh: PlanSource = { file, page_count: pageCount, checksum, papers: proposePapers(pageCount, shape) };
    if (known) {
      plan.sources[plan.sources.indexOf(known)] = fresh;
      result.changed.push(file);
    } else {
      plan.sources.push(fresh);
      result.added.push(file);
    }
  }
  writePlan(place, plan);
  return result;
};

// --------------------------------------------------------------------------
// Checking a plan
// --------------------------------------------------------------------------

/** Every variant label the assessment's items carry; empty when it has one version. */
export const variantsOf = (items: any[]): string[] =>
  [...new Set(items.map((item) => item.extensions?.variant).filter((v): v is string => typeof v === "string"))].sort();

/** The items one variant is made of: its own, plus those every variant shares. */
export const itemsForVariant = (items: any[], variant: string | undefined): any[] =>
  items.filter((item) => {
    const own = item.extensions?.variant;
    return own === undefined || own === null || own === variant;
  });

/** Problems with the shape of one file's papers: the pages, and the variant. */
export const checkSource = (source: PlanSource, variants: string[]): Map<PlanPaper | null, string> => {
  const problems = new Map<PlanPaper | null, string>();
  const used = new Map<number, number>();
  for (const paper of source.papers) {
    let pages: number[];
    try {
      pages = parsePages(paper.pages);
    } catch (error) {
      problems.set(paper, (error as Error).message);
      continue;
    }
    const outside = pages.filter((page) => page < 1 || page > source.page_count);
    if (outside.length) {
      problems.set(paper, `page(s) ${outside.join(", ")} are not in ${source.file} (${source.page_count} pages)`);
    }
    for (const page of pages) used.set(page, (used.get(page) ?? 0) + 1);
    if (paper.skip) continue;
    if (variants.length && !paper.variant) {
      problems.set(paper, `the exam has variants ${variants.join(", ")} — say which this paper is`);
    } else if (paper.variant && !variants.includes(paper.variant)) {
      problems.set(
        paper,
        variants.length
          ? `variant ${paper.variant} is not one of ${variants.join(", ")}`
          : `variant ${paper.variant} given, but no item of this assessment carries extensions.variant`,
      );
    }
    for (const [page, turn] of Object.entries(paper.rotate ?? {})) {
      if (![90, 180, 270, -90].includes(Number(turn))) problems.set(paper, `rotate ${page}: ${turn} — use 90, 180 or 270`);
      if (!pages.includes(Number(page))) problems.set(paper, `rotate names page ${page}, which is not this paper's`);
    }
  }
  const twice = [...used].filter(([, count]) => count > 1).map(([page]) => page);
  const missing: number[] = [];
  for (let page = 1; page <= source.page_count; page += 1) if (!used.has(page)) missing.push(page);
  if (twice.length) problems.set(null, `page(s) ${twice.join(", ")} of ${source.file} are in two entries`);
  else if (missing.length) {
    problems.set(null, `page(s) ${missing.join(", ")} of ${source.file} are in no entry — give them to a paper, or skip them`);
  }
  return problems;
};

// --------------------------------------------------------------------------
// Who a paper belongs to
// --------------------------------------------------------------------------

/** Lowercase, no punctuation, words sorted: "Surname Name" and "NAME, Surname" agree. */
export const nameKey = (name: string): string =>
  name
    .toLocaleLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");

/**
 * How a name was matched when it was not word for word: `words` — every word
 * written is one of the roster's once script and romanisation are set aside
 * (a patronymic left off is fine); `close` — the spelling differs a little,
 * and nobody else in the run is near it; `partial` — one word was written, and
 * exactly one enrolled student has it. `close` and `partial` are the ones to
 * check.
 */
export type NameMatch = "words" | "close" | "partial";

export type Identity = { student: string; match?: NameMatch } | { problem: string };

// Kazakh and Russian Cyrillic, and the Kazakh Latin letters, onto plain Latin.
// Lossy on purpose: what is kept is what both spellings of one name share.
const CYRILLIC: Record<string, string> = {
  а: "a", ә: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "i", і: "i", к: "k", қ: "k", л: "l", м: "m", н: "n", ң: "n", о: "o", ө: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ұ: "u", ү: "u", ф: "f", х: "h", һ: "h", ц: "ts",
  ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "iu", я: "ia",
  ş: "sh", ç: "ch", ğ: "g", ñ: "n", ı: "i",
};

/**
 * One word of a name, spelled so that its Cyrillic and its romanisations
 * agree: "Ерменбаева", "Yermenbayeva" and "Ermenbaeva" all give "ermenbaeva".
 */
export const nameSkeleton = (word: string): string =>
  [...word.toLocaleLowerCase()]
    .map((letter) => CYRILLIC[letter] ?? letter)
    .join("")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/kh|x/g, "h")
    .replace(/zh/g, "j")
    .replace(/q/g, "k")
    .replace(/w/g, "u")
    .replace(/y/g, "i")
    .replace(/(^|[aeiou])ie/g, "$1e")
    .replace(/(.)\1+/g, "$1")
    .replace(/[^a-z]/g, "");

const nameWords = (text: string): string[] =>
  text.split(/[^\p{L}]+/u).map(nameSkeleton).filter(Boolean);

/** The spellings a person is known by: their name, and an email made of their name. */
const knownAs = (person: { name?: string; email?: string }): string[][] => {
  const ways = person.name ? [nameWords(person.name)] : [];
  const local = (person.email ?? "").split("@")[0]!;
  if (/[a-z][._-][a-z]/i.test(local)) ways.push(nameWords(local.replace(/\d+/g, " ")));
  return ways.filter((words) => words.length > 0);
};

const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
};

/**
 * How far the words written are from one spelling of a person: each written
 * word paired with a different roster word, the pairing that fits best. The
 * mean and the worst word, each as a share of the longer word's letters.
 */
const nameDistance = (written: string[], roster: string[]): { mean: number; worst: number } => {
  let best = { mean: Infinity, worst: Infinity };
  const pair = (index: number, used: Set<number>, sum: number, worst: number): void => {
    if (index === written.length) {
      if (sum / written.length < best.mean) best = { mean: sum / written.length, worst };
      return;
    }
    roster.forEach((word, j) => {
      if (used.has(j)) return;
      const d = editDistance(written[index]!, word) / Math.max(written[index]!.length, word.length);
      pair(index + 1, new Set([...used, j]), sum + d, Math.max(worst, d));
    });
  };
  pair(0, new Set(), 0, 0);
  return best;
};

/** A close name: the mean, the worst word, and the gap to the next nearest person. */
const CLOSE = { mean: 0.25, worst: 0.4, margin: 0.15, hint: 0.4 };

/** Everyone, nearest first, by how far the written name is from each way they are known. */
const rankByName = (name: string, people: [string, Person][]): { id: string; mean: number; worst: number }[] => {
  const written = nameWords(name);
  return people
    .map(([id, person]) => {
      const fits = knownAs(person).map((words) => nameDistance(written, words));
      return { id, ...fits.reduce((a, b) => (b.mean < a.mean ? b : a), { mean: Infinity, worst: Infinity }) };
    })
    .sort((a, b) => a.mean - b.mean || a.id.localeCompare(b.id));
};

/**
 * The enrolled students a written name could be, nearest first — for a person
 * choosing, not for `identify`: it suggests, it decides nothing. Only those
 * within the distance a near miss is reported at.
 */
export const nameCandidates = (
  name: string,
  context: { store: RosterStore; enrolled: Set<string>; not?: string[] },
  limit = 3,
): { student: string; distance: number }[] => {
  if (!nameWords(name).length) return [];
  const not = new Set(context.not ?? []);
  const people = Object.entries(context.store.people).filter(([id]) => context.enrolled.has(id) && !not.has(id));
  return rankByName(name, people)
    .filter((candidate) => candidate.mean <= CLOSE.hint)
    .slice(0, limit)
    .map((candidate) => ({ student: candidate.id, distance: Math.round(candidate.mean * 100) / 100 }));
};

/**
 * The enrolled students a written name is nearest, however far: the order a
 * person picking from the class reads them in, rather than the alphabet.
 * `close` and `possible` say how near, on the scale a match is made at.
 */
export const nameRanking = (
  name: string,
  context: { store: RosterStore; enrolled: Set<string>; not?: string[] },
  limit = 8,
): { student: string; distance: number; near: "close" | "possible" | "far" }[] => {
  if (!nameWords(name).length) return [];
  const not = new Set(context.not ?? []);
  const people = Object.entries(context.store.people).filter(([id]) => context.enrolled.has(id) && !not.has(id));
  return rankByName(name, people)
    .slice(0, limit)
    .map((candidate) => ({
      student: candidate.id,
      distance: Math.round(candidate.mean * 100) / 100,
      near: candidate.mean <= CLOSE.mean ? "close" : candidate.mean <= CLOSE.hint ? "possible" : "far",
    }));
};

/** A name as one search key: every word's skeleton, so any script finds it. */
export const nameSearchKey = (name: string): string => nameWords(name).join(" ");

/**
 * The pseudonym a paper belongs to, from what is written on it.
 *
 * A student number is exact: it is hashed with the roster's salt exactly as
 * `roster import` did, and must be someone the roster knows. A name is tried
 * three ways, each only if the one before found nobody: word for word, once
 * case, punctuation and word order are set aside; by its words, once script
 * and romanisation are too — Latin handwriting against a Cyrillic roster, a
 * patronymic not written; and by a close spelling, when one person is near it
 * and nobody else is. The last two need at least two words written. With
 * `partial`, one word written places the paper when exactly one enrolled
 * student has that word (`match: partial`, to check) — a student who writes
 * only a first name. Two matches is a problem to show, not a coin to toss.
 *
 * The names in `also` are tried the same way. They agree with `name` or the
 * paper is held: two names on one cover that fit two students is someone
 * writing for someone else, or a cover read wrong, and either is a person's
 * call. When they agree, the strongest match places the paper.
 */
export const identify = (
  paper: PlanPaper,
  context: { store: RosterStore; salt: Uint8Array | null; enrolled: Set<string>; partial?: boolean },
): Identity => {
  const { store, salt, enrolled } = context;
  if (paper.student) {
    if (!/^STUDENT-[A-Z0-9]+$/.test(paper.student)) return { problem: `${paper.student} is not a pseudonym` };
    return enrolled.has(paper.student)
      ? { student: paper.student }
      : { problem: `${paper.student} is not enrolled in this run` };
  }
  if (paper.number) {
    if (!salt) return { problem: "a student number needs the roster's salt — run `ainar roster import` first" };
    const student = pseudonym(String(paper.number), salt);
    if (!store.people[student]) return { problem: "no student in the roster has that number" };
    return enrolled.has(student) ? { student } : { problem: `${student} is in the roster but not enrolled in this run` };
  }
  if (paper.not?.length) {
    // The professor turned a match down: the name has had its chance.
    return { problem: `not ${paper.not.join(" or ")}, said the professor — pick who it is` };
  }
  const written = [paper.name, ...(paper.also ?? [])].filter((name): name is string => Boolean(name && String(name).trim()));
  if (written.length) {
    const people = Object.entries(store.people).filter(([id]) => enrolled.has(id));
    const tried = written.map((name) => ({ name: String(name), identity: identifyName(String(name), people, context.partial === true) }));
    const placed = tried.filter((entry): entry is { name: string; identity: { student: string; match?: NameMatch } } => "student" in entry.identity);
    const students = [...new Set(placed.map((entry) => entry.identity.student))];
    if (students.length > 1) {
      return {
        problem:
          "the names on the cover fit different students: " +
          placed.map((entry) => `"${entry.name}" → ${entry.identity.student}`).join(", ") +
          " — say which with student:",
      };
    }
    if (students.length === 1) {
      const strength = (match?: NameMatch) => (match ? ["words", "close", "partial"].indexOf(match) + 1 : 0);
      return placed.map((entry) => entry.identity).sort((a, b) => strength(a.match) - strength(b.match))[0]!;
    }
    return tried[0]!.identity;
  }
  return { problem: "no number, name or student given" };
};

/** One written name against the run's students: exact, by its words, a close spelling, or — with `partial` — one word. */
const identifyName = (name: string, people: [string, Person][], partial: boolean): Identity => {
  const several = (count: number) => ({ problem: `the name matches ${count} enrolled students` });

  const key = nameKey(name);
  const exact = people.filter(([, person]) => person.name && nameKey(person.name) === key).map(([id]) => id);
  if (exact.length === 1) return { student: exact[0]! };
  if (exact.length) return several(exact.length);

  const words = nameWords(name);
  if (words.length === 1 && partial) {
    const having = people.filter(([, person]) => knownAs(person).some((known) => known.includes(words[0]!))).map(([id]) => id);
    if (having.length === 1) return { student: having[0]!, match: "partial" };
    if (having.length) return { problem: `only one word is written, and ${having.length} enrolled students have it` };
  }
  if (words.length < 2) return { problem: "the name matches no enrolled student" };
  const nearest = rankByName(name, people);

  const same = nearest.filter((candidate) => candidate.mean === 0);
  if (same.length === 1) return { student: same[0]!.id, match: "words" };
  if (same.length) return several(same.length);

  const [first, second] = nearest;
  if (first && first.mean <= CLOSE.mean && first.worst <= CLOSE.worst && (second?.mean ?? Infinity) - first.mean >= CLOSE.margin) {
    return { student: first.id, match: "close" };
  }
  if (first && first.mean <= CLOSE.hint) {
    return {
      problem:
        `the name matches no enrolled student closely enough; nearest is ${first.id}` +
        (second && second.mean <= CLOSE.hint ? `, then ${second.id}` : "") +
        ` — check with \`ainar roster whois\`, then write student: beside the paper`,
    };
  }
  return { problem: "the name matches no enrolled student" };
};

// --------------------------------------------------------------------------
// Applying a plan
// --------------------------------------------------------------------------

interface ScanMeta {
  student_id: string;
  assessment_id: string;
  course_version_id: string;
  variant: string | null;
  page_count: number;
  /** The batch it came from, by content: its file name may carry a name. */
  source_checksum: string;
  source_pages: string;
  checksum: string;
  split_at: string;
}

export interface ApplyResult {
  placed: { student: string; pages: number; variant: string | null; replaced: boolean; match: NameMatch | null }[];
  unchanged: string[];
  problems: { file: string; pages: string | null; problem: string }[];
  skipped: number;
  finished: string[];
  submissions: Record<string, unknown>[];
  transcripts: string[];
}

export interface ApplyContext {
  place: ScanPlace;
  courseVersionId: string;
  assessmentId: string;
  items: any[];
  enrolled: Set<string>;
  store: RosterStore;
  salt: Uint8Array | null;
  /** A student who already has a different scan: replace it rather than refuse. */
  replace?: boolean;
  dryRun?: boolean;
  now: string;
}

const transcriptSkeleton = (meta: ScanMeta, items: any[]): string => {
  const answers = [...items]
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0) || String(a.item_id).localeCompare(String(b.item_id)))
    .map((item) => {
      const choice = (item.options ?? []).length > 0;
      return {
        item: item.item_id,
        number: item.number ?? null,
        type: item.type,
        ...(choice ? { options: item.options.map((option: any) => option.label), chosen: [] } : { text: null }),
        page: null,
        blank: false,
        confidence: null,
        note: null,
      };
    });
  return (
    TRANSCRIPT_HEADER +
    stringify(
      {
        student_id: meta.student_id,
        assessment_id: meta.assessment_id,
        variant: meta.variant,
        page_count: meta.page_count,
        read_by: null,
        answers,
      },
      { lineWidth: 0 },
    )
  );
};

/**
 * Check the plan, place every paper that resolves, and say what did not.
 *
 * Per file, not all-or-nothing across the pile: a batch whose pages do not add
 * up is held back whole (its ranges are wrong somewhere, and a paper split by a
 * wrong range is somebody else's pages), while in a batch that does add up each
 * paper that resolves is placed and each that does not waits in the plan with
 * its problem written beside it. Re-running is safe: a paper already placed
 * from the same pages is left alone.
 */
export const applyScans = async (plan: ScanPlan, context: ApplyContext): Promise<ApplyResult> => {
  const { place, courseVersionId, assessmentId, items } = context;
  const variants = variantsOf(items);
  const result: ApplyResult = {
    placed: [],
    unchanged: [],
    problems: [],
    skipped: 0,
    finished: [],
    submissions: [],
    transcripts: [],
  };

  // Resolve everyone first: a student on two papers is a problem on both,
  // wherever in the pile the second one is.
  const who = new Map<PlanPaper, Identity>();
  const owners = new Map<string, { paper: PlanPaper; ref: string }[]>();
  for (const source of plan.sources) {
    for (const paper of source.papers) {
      delete paper.resolved;
      delete paper.match;
      delete paper.problem;
      delete paper.clash;
      if (paper.skip) continue;
      const identity = identify(paper, { ...context, partial: true });
      who.set(paper, identity);
      const ref = `${source.file}#${paper.pages}`;
      if ("student" in identity) owners.set(identity.student, [...(owners.get(identity.student) ?? []), { paper, ref }]);
    }
  }
  // Neither paper is placed: which one is theirs is not something a name can
  // say. Usually one is a spoiled copy handed in with the real one, or someone
  // wrote a classmate's name — the problem says how to say which.
  for (const [student, papers] of owners) {
    if (papers.length < 2) continue;
    for (const { paper, ref } of papers) {
      const others = papers.filter((entry) => entry.ref !== ref);
      paper.clash = others.map((entry) => entry.ref);
      who.set(paper, {
        problem:
          `${papers.length} papers resolve to ${student} — this and ` +
          others.map((entry) => (entry.ref.split("#")[0] === ref.split("#")[0] ? `pages ${entry.paper.pages}` : entry.ref)).join(", ") +
          `; compare them, then write skip: spoiled copy on the one that is not their paper, or student: on the one that is someone else's`,
      });
    }
  }

  for (const source of plan.sources) {
    const path = existsSync(join(place.inbox, source.file))
      ? join(place.inbox, source.file)
      : join(place.done, source.file);
    if (!existsSync(path)) {
      result.problems.push({ file: source.file, pages: null, problem: "the file is gone from the inbox" });
      continue;
    }
    const bytes = readFileSync(path);
    if (digest(bytes) !== source.checksum) {
      result.problems.push({ file: source.file, pages: null, problem: "the file changed since it was planned — run `scans plan` again" });
      continue;
    }
    if (!source.papers.length) {
      result.problems.push({ file: source.file, pages: null, problem: "no papers listed yet — read the cover pages and fill in the ranges" });
      continue;
    }
    const shape = checkSource(source, variants);
    const whole = shape.get(null);
    if (whole) {
      result.problems.push({ file: source.file, pages: null, problem: whole });
      continue;
    }

    const document = await PDFDocument.load(bytes, { ignoreEncryption: true });
    let open = 0;
    for (const paper of source.papers) {
      if (paper.skip) {
        result.skipped += 1;
        continue;
      }
      const problem = shape.get(paper) ?? ("problem" in who.get(paper)! ? (who.get(paper) as { problem: string }).problem : null);
      if (problem) {
        paper.problem = problem;
        result.problems.push({ file: source.file, pages: paper.pages, problem });
        open += 1;
        continue;
      }
      const { student, match } = who.get(paper) as { student: string; match?: NameMatch };
      paper.resolved = student;
      if (match) paper.match = match;
      const pages = parsePages(paper.pages);

      const out = await PDFDocument.create();
      const copied = await out.copyPages(document, pages.map((page) => page - 1));
      copied.forEach((page, index) => {
        const turn = Number(paper.rotate?.[String(pages[index])] ?? 0);
        if (turn) page.setRotation(degrees((page.getRotation().angle + turn + 360) % 360));
        out.addPage(page);
      });
      // A fixed date, so the same pages always split to the same bytes and a
      // re-run can tell "already placed" from "a different scan".
      out.setCreationDate(new Date(0));
      out.setModificationDate(new Date(0));
      const split = await out.save();
      const checksum = digest(split);

      const folder = join(place.base, student);
      const metaPath = join(folder, "scan.json");
      const previous: ScanMeta | null = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf-8")) : null;
      if (previous && previous.checksum === checksum) {
        result.unchanged.push(student);
      } else {
        if (previous && !context.replace) {
          paper.problem = `${student} already has a different scan — pass --replace to use this one`;
          delete paper.resolved;
          delete paper.match;
          result.problems.push({ file: source.file, pages: paper.pages, problem: paper.problem });
          open += 1;
          continue;
        }
        const meta: ScanMeta = {
          student_id: student,
          assessment_id: assessmentId,
          course_version_id: courseVersionId,
          variant: paper.variant ?? null,
          page_count: pages.length,
          source_checksum: source.checksum,
          source_pages: paper.pages,
          checksum,
          split_at: context.now,
        };
        if (!context.dryRun) {
          mkdirSync(folder, { recursive: true });
          writeFileSync(join(folder, "scan.pdf"), split);
          writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
          const transcript = join(folder, "transcript.yaml");
          if (!existsSync(transcript) || previous) {
            writeFileSync(transcript, transcriptSkeleton(meta, itemsForVariant(items, paper.variant)));
            result.transcripts.push(student);
          }
        }
        result.placed.push({
          student,
          pages: pages.length,
          variant: paper.variant ?? null,
          replaced: previous !== null,
          match: match ?? null,
        });
      }

      const record = {
        submission_id: scanSubmissionId(student, assessmentId),
        assessment_id: assessmentId,
        student_id: student,
        status: "submitted",
        files: [],
        extensions: {
          scan: {
            pages: pages.length,
            ...(paper.variant ? { variant: paper.variant } : {}),
            checksum,
            ref: scanRef(courseVersionId, assessmentId, student),
          },
        },
      };
      const parsed = Submission.safeParse(record);
      if (!parsed.success) throw new Error(`a submission for ${student} would be invalid: ${parsed.error.message}`);
      result.submissions.push(record);
    }
    if (open === 0) {
      result.finished.push(source.file);
      if (!context.dryRun && path.startsWith(place.inbox) && !path.startsWith(place.done)) {
        mkdirSync(place.done, { recursive: true });
        renameSync(path, join(place.done, source.file));
      }
    }
  }
  if (!context.dryRun) writePlan(place, plan);
  return result;
};

// --------------------------------------------------------------------------
// Saying who a paper is, by hand
// --------------------------------------------------------------------------

export type Assignment = { student: string } | { skip: string } | { reject: string };

/**
 * The professor's answer for one paper: this is that student, or this is
 * nobody's (`skip`). Written into the plan, where `apply` reads it — a
 * `student:` beside a name outranks the name, so a close match confirmed
 * this way is no longer `match: close`.
 *
 * Returns who the paper was placed for before when that changes, because
 * their placement is now wrong and has to be taken back (`unplaceScan`)
 * before the paper is placed again.
 */
export const assignPaper = (
  plan: ScanPlan,
  ref: { pages: string; file?: string },
  to: Assignment,
): { paper: PlanPaper; previous: string | null } => {
  const found = plan.sources.flatMap((source) =>
    source.papers
      .filter((paper) => String(paper.pages) === ref.pages && (!ref.file || source.file === ref.file))
      .map((paper) => paper),
  );
  if (!found.length) throw new Error(`no paper on pages ${ref.pages}${ref.file ? ` of ${ref.file}` : ""} in the plan`);
  if (found.length > 1) throw new Error(`pages ${ref.pages} are in ${found.length} files — say which with --file`);
  const paper = found[0]!;
  const before = paper.resolved ?? null;
  if ("student" in to) {
    if (!/^STUDENT-[A-Z0-9]+$/.test(to.student)) throw new Error(`${to.student} is not a pseudonym`);
    paper.student = to.student;
    delete paper.skip;
    if (paper.not) paper.not = paper.not.filter((id) => id !== to.student);
    if (paper.not && !paper.not.length) delete paper.not;
  } else if ("reject" in to) {
    // "Not this one": the paper is held until somebody says who it is.
    if (!/^STUDENT-[A-Z0-9]+$/.test(to.reject)) throw new Error(`${to.reject} is not a pseudonym`);
    paper.not = [...new Set([...(paper.not ?? []), to.reject])];
    if (paper.student === to.reject) delete paper.student;
    return { paper, previous: before };
  } else {
    if (!to.skip.trim()) throw new Error("say why the paper is nobody's");
    paper.skip = to.skip.trim();
    delete paper.student;
  }
  const after = "student" in to ? to.student : null;
  return { paper, previous: before && before !== after ? before : null };
};

/**
 * Take back a placement that was wrong: the student's private folder is moved
 * aside, not deleted, and the caller removes the submission and the answers it
 * recorded for them. Refused once anything was built on it — an evaluation, or
 * an answer the professor accepted — because then it is not a placement to
 * undo but a grade to reconsider, and that is theirs.
 */
export const unplaceScan = (
  place: ScanPlace,
  student: string,
  assessmentId: string,
  records: { evaluations: any[]; item_responses: any[] },
  now: string,
): { moved_to: string | null; submission_id: string; responses: string[] } => {
  const submissionId = scanSubmissionId(student, assessmentId);
  const graded = records.evaluations.filter((entry) => entry.submission_id === submissionId);
  if (graded.length) {
    throw new Error(`${student}'s paper is already graded (${graded.length} evaluation(s)) — that is a grade to reconsider, not a placement to undo`);
  }
  const responses = records.item_responses.filter((entry) => entry.submission_id === submissionId);
  if (responses.some((entry) => entry.approval !== "draft")) {
    throw new Error(`answers recorded for ${student} on this paper were accepted — not undone by moving the paper`);
  }
  const folder = join(place.base, student);
  let moved: string | null = null;
  if (existsSync(folder)) {
    const aside = join(place.inbox, "_unplaced");
    mkdirSync(aside, { recursive: true });
    moved = join(aside, `${student}-${now.replace(/\D/g, "").slice(0, 14)}`);
    renameSync(folder, moved);
  }
  return { moved_to: moved, submission_id: submissionId, responses: responses.map((entry) => entry.response_id) };
};

/**
 * A transcript describes a paper, not a person: when a paper moves to the
 * student it really belongs to, what was read off it goes with it — unless
 * the new folder's transcript has been filled in already.
 */
export const carryTranscript = (from: string, place: ScanPlace, student: string): boolean => {
  const source = join(from, "transcript.yaml");
  const target = join(place.base, student, "transcript.yaml");
  if (!existsSync(source) || !existsSync(target)) return false;
  const current = parse(readFileSync(target, "utf-8")) ?? {};
  if ((current.answers ?? []).some((answer: any) => answer.text != null || answer.blank || (answer.chosen ?? []).length)) return false;
  const raw = readFileSync(source, "utf-8");
  const header = raw.slice(0, Math.max(0, raw.indexOf("student_id:")));
  const carried = parse(raw) ?? {};
  carried.student_id = student;
  writeFileSync(target, header + stringify(carried, { lineWidth: 0 }), "utf-8");
  return true;
};

// --------------------------------------------------------------------------
// Recording transcripts
// --------------------------------------------------------------------------

export interface RecordResult {
  responses: Record<string, unknown>[];
  recorded: string[];
  incomplete: { student: string; unread: string[] }[];
  invalid: { student: string; problem: string }[];
  low: { student: string; item: string; page: number | null }[];
  blank: number;
}

/**
 * Turn every complete transcript into ItemResponses, marked `approval: draft`.
 *
 * A transcript is taken whole or not at all: half a student's answers recorded
 * would score as a paper with the other half blank. An entry is read when it is
 * `blank: true`, or has what its item needs (`chosen` for a choice item, `text`
 * for a written one) together with a `confidence`.
 */
export const recordTranscripts = (context: {
  place: ScanPlace;
  assessmentId: string;
  items: any[];
  submitted: Set<string>;
  now: string;
}): RecordResult => {
  const result: RecordResult = { responses: [], recorded: [], incomplete: [], invalid: [], low: [], blank: 0 };
  const byId = new Map(context.items.map((item) => [item.item_id, item]));
  if (!existsSync(context.place.base)) return result;

  for (const student of readdirSync(context.place.base).filter((name) => name.startsWith("STUDENT-")).sort()) {
    const path = join(context.place.base, student, "transcript.yaml");
    if (!existsSync(path)) continue;
    let transcript: any;
    try {
      transcript = parse(readFileSync(path, "utf-8"));
    } catch (error) {
      result.invalid.push({ student, problem: `cannot parse transcript.yaml: ${(error as Error).message}` });
      continue;
    }
    if (transcript?.student_id !== student) {
      result.invalid.push({ student, problem: "the transcript names a different student than its folder" });
      continue;
    }
    if (!context.submitted.has(student)) {
      result.invalid.push({ student, problem: "no submission in the course — run `scans apply` first" });
      continue;
    }
    const expected = itemsForVariant(context.items, transcript.variant ?? undefined).map((item) => item.item_id);
    const answers: any[] = Array.isArray(transcript.answers) ? transcript.answers : [];
    const seen = new Set<string>();
    const unread: string[] = [];
    const drafted: Record<string, unknown>[] = [];
    let problem: string | null = null;

    for (const answer of answers) {
      const item = byId.get(answer?.item);
      if (!item || !expected.includes(answer.item)) {
        problem = `${answer?.item} is not a question of this paper's variant`;
        break;
      }
      if (seen.has(answer.item)) {
        problem = `${answer.item} is answered twice`;
        break;
      }
      seen.add(answer.item);
      const choice = (item.options ?? []).length > 0;
      const chosen: string[] = Array.isArray(answer.chosen) ? answer.chosen.map(String) : [];
      const text = typeof answer.text === "string" ? answer.text : null;
      const blank = answer.blank === true;
      const read = blank || ((choice ? chosen.length > 0 : text !== null && text.trim() !== "") && !!answer.confidence);
      if (!read) {
        unread.push(answer.item);
        continue;
      }
      if (choice) {
        const labels = new Set((item.options ?? []).map((option: any) => String(option.label)));
        const unknown = chosen.filter((label) => !labels.has(label));
        if (unknown.length) {
          problem = `${answer.item}: option(s) ${unknown.join(", ")} are not on the paper`;
          break;
        }
      }
      if (answer.confidence && !["high", "medium", "low"].includes(answer.confidence)) {
        problem = `${answer.item}: confidence is high, medium or low`;
        break;
      }
      if (blank) result.blank += 1;
      if (answer.confidence === "low") result.low.push({ student, item: answer.item, page: answer.page ?? null });
      drafted.push({
        response_id: scanResponseId(student, answer.item),
        approval: "draft",
        submission_id: scanSubmissionId(student, context.assessmentId),
        item_id: answer.item,
        student_id: student,
        chosen_options: blank ? [] : chosen,
        raw_response: blank ? "" : choice ? chosen.join(", ") : text,
        extensions: {
          scan: {
            page: answer.page ?? null,
            ...(blank ? { blank: true } : { confidence: answer.confidence }),
            ...(transcript.read_by ? { read_by: String(transcript.read_by) } : {}),
            ...(answer.note ? { note: String(answer.note) } : {}),
          },
        },
      });
    }
    if (problem) {
      result.invalid.push({ student, problem });
      continue;
    }
    for (const id of expected) if (!seen.has(id)) unread.push(id);
    if (unread.length) {
      result.incomplete.push({ student, unread: unread.sort() });
      continue;
    }
    for (const response of drafted) {
      const parsed = ItemResponse.safeParse(response);
      if (!parsed.success) {
        problem = `${response.item_id}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`;
        break;
      }
    }
    if (problem) {
      result.invalid.push({ student, problem });
      continue;
    }
    result.responses.push(...drafted);
    result.recorded.push(student);
  }
  return result;
};

// --------------------------------------------------------------------------
// Before the assessment is known
// --------------------------------------------------------------------------

/**
 * Where a pile waits before anybody has said which assessment it is.
 *
 * `<RUN>/_inbox/`, beside the assessment folders and never mistaken for one —
 * they are named `ASSESSMENT-…`. A professor uploads "the exam"; which exam is
 * read off the cover pages, put to them, and only then is the file moved into
 * that assessment's own inbox by `fileScan`.
 */
export const runInbox = (submissions: string, courseVersionId: string): string =>
  join(submissions, courseVersionId, "_inbox");

export interface UnfiledScan {
  file: string;
  page_count: number;
}

export const unfiledScans = async (inbox: string): Promise<UnfiledScan[]> => {
  const found: UnfiledScan[] = [];
  for (const file of pdfFiles(inbox)) {
    const bytes = readFileSync(join(inbox, file));
    found.push({ file, page_count: (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount() });
  }
  return found;
};

/** Lowercase words and numbers; `Quiz №3`, `quiz-3` and `QUIZ-03` agree. */
export const words = (text: string): string[] =>
  text
    .toLocaleLowerCase()
    .normalize("NFKC")
    .replace(/№/g, " ")
    .replace(/(\p{L})(\d)|(\d)(\p{L})/gu, "$1$3 $2$4")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    // `QUIZ-03` is quiz 3.
    .map((word) => (/^\d+$/.test(word) ? String(Number(word)) : word));

export interface Candidate {
  assessment_id: string;
  title: string;
  type: string;
  questions: number;
  variants: string[];
  due_at: string | null;
  score: number;
  reasons: string[];
}

/**
 * The run's assessments, ranked against what was read off a cover page.
 *
 * A ranking, not a match: the top candidate is put to the professor as a
 * question, and their answer is what files the scan. The score is explainable on
 * purpose — every point comes with its reason — because "it looked like Quiz 3"
 * is the sentence the professor is asked to confirm. A number on the cover that
 * contradicts the title's number weighs heavily against it: Quiz 2 and Quiz 3
 * share every other word.
 */
/** The words an assessment answers to: its title, its id, its type. */
export const vocabularyOf = (assessment: any): Set<string> =>
  new Set([
    ...words(String(assessment.title ?? "")),
    ...words(shortOf(String(assessment.assessment_id))),
    ...words(String(assessment.type ?? "")),
  ]);

export const rankAssessments = (
  assessments: any[],
  items: any[],
  hint: { title?: string | null; date?: string | null; from?: string },
): Candidate[] => {
  const read = words(hint.title ?? "");
  const readNumbers = read.filter((word) => /^\d+$/.test(word));
  const when = hint.date ? Date.parse(hint.date) : NaN;
  return assessments
    .map((assessment) => {
      const own = items.filter((item) => item.assessment_id === assessment.assessment_id);
      const title = String(assessment.title ?? "");
      const vocabulary = vocabularyOf(assessment);
      const reasons: string[] = [];
      let score = 0;
      if (read.length) {
        const shared = read.filter((word) => vocabulary.has(word));
        score += shared.length / read.length;
        if (shared.length) reasons.push(`shares ${shared.map((word) => `"${word}"`).join(", ")} with ${hint.from ?? "the cover"}`);
        const theirs = [...vocabulary].filter((word) => /^\d+$/.test(word));
        if (readNumbers.length && theirs.length && !readNumbers.some((number) => theirs.includes(number))) {
          score *= 0.3;
          reasons.push(`its number (${theirs.join(", ")}) is not the one on ${hint.from ?? "the cover"} (${readNumbers.join(", ")})`);
        }
      }
      if (assessment.delivery === "paper_exam") {
        score += 0.1;
        reasons.push("sat on paper");
      }
      if (!Number.isNaN(when) && assessment.due_at) {
        const days = Math.abs(Date.parse(assessment.due_at) - when) / 86_400_000;
        if (days <= 7) {
          score += 0.2;
          reasons.push(`due within ${Math.max(1, Math.round(days))} day(s) of the date given`);
        }
      }
      return {
        assessment_id: String(assessment.assessment_id),
        title,
        type: String(assessment.type ?? ""),
        questions: own.length,
        variants: variantsOf(own),
        due_at: assessment.due_at ?? null,
        score: Math.round(score * 100) / 100,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.assessment_id.localeCompare(b.assessment_id));
};

const shortOf = (id: string): string => short(id, "ASSESSMENT-");

/**
 * Move one PDF from the run's inbox into an assessment's, once the professor
 * has said which assessment it is. Refuses to overwrite a different file of the
 * same name: two uploads called `scan.pdf` are two piles.
 */
export const fileScan = (inbox: string, file: string, place: ScanPlace): string => {
  if (file.includes("/") || file.includes("\\")) throw new Error(`${file}: name a file in ${inbox}, not a path`);
  const from = join(inbox, file);
  if (!existsSync(from)) throw new Error(`${file} is not in ${inbox}`);
  const to = join(place.inbox, file);
  if (existsSync(to)) {
    if (digest(readFileSync(to)) !== digest(readFileSync(from))) {
      throw new Error(`${place.inbox} already has a different ${file} — rename one of them first`);
    }
  }
  mkdirSync(place.inbox, { recursive: true });
  renameSync(from, to);
  return to;
};

// --------------------------------------------------------------------------
// What the class wrote, grouped
// --------------------------------------------------------------------------

/** Case, spacing and punctuation set aside: "Overfitting." and "overfitting" are one answer. */
export const answerKey = (text: string): string =>
  text
    .toLocaleLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}$\\^_=+\-*/<>.]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s.]+$/, "")
    .trim();

export interface AnswerGroup {
  /** The answer as the first student in the group wrote it. */
  text: string;
  count: number;
  students: string[];
  /** For a choice item: was this combination the key? */
  correct?: boolean;
  low_confidence: number;
}

export interface ItemAnswers {
  item_id: string;
  number: number | null;
  variant: string | null;
  type: string;
  maximum_score: number;
  prompt: string;
  answered: number;
  blank: number;
  groups: AnswerGroup[];
}

/**
 * Every recorded answer to an assessment, per question, with identical answers
 * collapsed.
 *
 * The exact half of grouping. A choice item groups by the options marked; a
 * written one by its text once case, spacing and trailing punctuation are set
 * aside. Grouping answers that *mean* the same thing in different words is a
 * judgement and is left to the reader, who works from this list — which is
 * what makes a rubric proposed from it a description of what the class wrote
 * rather than of what somebody expected.
 */
export const groupAnswers = (items: any[], responses: any[]): ItemAnswers[] =>
  [...items]
    .sort(
      (a, b) =>
        String(a.extensions?.variant ?? "").localeCompare(String(b.extensions?.variant ?? "")) ||
        (a.number ?? 0) - (b.number ?? 0) ||
        String(a.item_id).localeCompare(String(b.item_id)),
    )
    .map((item) => {
      const choice = (item.options ?? []).length > 0;
      const correct = (item.options ?? [])
        .filter((option: any) => option.correct)
        .map((option: any) => String(option.label))
        .sort()
        .join(",");
      const groups = new Map<string, AnswerGroup>();
      let blank = 0;
      let answered = 0;
      for (const response of responses.filter((entry) => entry.item_id === item.item_id)) {
        const chosen = [...(response.chosen_options ?? [])].map(String).sort();
        const text = choice ? chosen.join(", ") : String(response.raw_response ?? "");
        if (response.extensions?.scan?.blank || !text.trim()) {
          blank += 1;
          continue;
        }
        answered += 1;
        const key = choice ? chosen.join(",") : answerKey(text);
        const group = groups.get(key) ?? {
          text,
          count: 0,
          students: [],
          ...(choice ? { correct: key === correct } : {}),
          low_confidence: 0,
        };
        group.count += 1;
        group.students.push(String(response.student_id));
        if (response.extensions?.scan?.confidence === "low") group.low_confidence += 1;
        groups.set(key, group);
      }
      return {
        item_id: String(item.item_id),
        number: item.number ?? null,
        variant: item.extensions?.variant ?? null,
        type: String(item.type),
        maximum_score: Number(item.maximum_score ?? 1),
        prompt: String(item.prompt ?? ""),
        answered,
        blank,
        groups: [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text)),
      };
    });

// --------------------------------------------------------------------------
// Where things stand
// --------------------------------------------------------------------------

export interface ScanStatus {
  inbox: string[];
  planned: number;
  problems: number;
  unplanned: string[];
  placed: string[];
  transcribed: string[];
  missing: string[];
}

/** What is waiting, per step, without changing anything. */
export const scanStatus = (place: ScanPlace, enrolled: Set<string>): ScanStatus => {
  const plan = readPlan(place);
  const inbox = pdfFiles(place.inbox);
  const planned = new Set((plan?.sources ?? []).map((source) => source.file));
  const placed = existsSync(place.base)
    ? readdirSync(place.base)
        // Placed is placed whether the scan is here or archived and evicted.
        .filter((name) => name.startsWith("STUDENT-") && privateAvailable(join(place.base, name, "scan.pdf"), { submissions: place.submissions }))
        .sort()
    : [];
  const transcribed = placed.filter((student) => {
    try {
      const transcript = parse(readFileSync(join(place.base, student, "transcript.yaml"), "utf-8"));
      return (transcript?.answers ?? []).every((answer: any) => answer.blank === true || !!answer.confidence);
    } catch {
      return false;
    }
  });
  return {
    inbox,
    planned: (plan?.sources ?? []).reduce((count, source) => count + source.papers.filter((paper) => !paper.skip).length, 0),
    problems: (plan?.sources ?? []).reduce((count, source) => count + source.papers.filter((paper) => paper.problem).length, 0),
    unplanned: inbox.filter((file) => !planned.has(file)),
    placed,
    transcribed,
    missing: [...enrolled].filter((student) => !placed.includes(student)).sort(),
  };
};
