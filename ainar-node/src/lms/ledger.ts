/**
 * What was prepared for a gradebook, kept outside the repository. Ported from
 * `ainar/lms/ledger.py`.
 *
 * Two gradebooks are maintained by hand here — Canvas and a spreadsheet — so the
 * same score exists in three places: the decisions in this workspace, and the two
 * copies. The ledger is what makes the difference between them answerable.
 *
 * It records what was *prepared*, not what landed. Writing a CSV is not the same
 * act as uploading it, and pretending otherwise would make the ledger lie the
 * first time a file is written and forgotten. So an entry means "this workspace
 * produced this value on this date", and a later export is what confirms it
 * arrived.
 *
 * It lives beside the roster, in `~/.ainar/sync/`, for the same reason: it holds
 * gradebook values and target-side identifiers, which is the copy of the grade of
 * record. The repository never holds those.
 *
 * ## One cosmetic difference from the Python file
 *
 * Python wrote `"score": 20.0`; this writes `"score": 20`, because JavaScript
 * has one number type and the ledger's values are not schema-backed the way a
 * record's are. Both parse back to the same number in both languages, and every
 * read compares numerically — `prepared()` feeds `classify`, which subtracts —
 * so a ledger written by either implementation is read correctly by the other.
 *
 * ## `content` and `pushed` are carried, not used
 *
 * Upstream this file is shared with `ainar notion`, which is not ported: `entries`
 * holds a number per student per assessment, `content` holds prose per Notion page
 * and `pushed` holds the block ids a push put there. Both are loaded and written
 * back untouched, so a professor whose ledger already has them keeps them — a
 * writer that dropped every key it did not understand would silently destroy the
 * record of what was published, and the first symptom would be `notion push`
 * re-adding blocks that are already on the page.
 */

import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * 2 added `content`, 3 added `pushed`, 4 added `assignments`, 5 added
 * `publications`. Older files load unchanged, and a file written by 5 is read
 * by 4 with the publication half ignored — which costs a publication being
 * described as the first one after a downgrade, and loses nothing. 6 added
 * `syncs`, the per-sync base values; an older reader drops them, and the next
 * sync then treats every value as first seen — it asks rather than overwrites.
 * 7 added `history`, what each sheet sync brought in; an older reader drops
 * it, which costs the pane's "last added" list and nothing a sync needs.
 */
export const STORE_VERSION = 7;

/** How many runs of one sync `history` keeps. A list to read, not an archive. */
export const HISTORY_KEPT = 30;

/** One cell that a sync changed in the course: a mark that came, went or moved. */
export interface MarkChange {
  student: string;
  assessment: string;
  /** The sheet's word before and after: `P`, `L`; null when there was none. */
  from: string | null;
  to: string | null;
  /** The points the mark is worth, summed over the rubric, before and after. */
  score_from: number | null;
  score_to: number | null;
}

/**
 * One real run of a marks-sheet sync — what came in, and from what.
 *
 * `saved` is the honest answer to "how fresh was the sheet I synced": for a
 * downloaded copy, when the professor's browser saved the file; for a live
 * read, the moment it was read. Google gives no per-cell edit time to the
 * Sheets API, so neither is when a particular mark was typed.
 */
export interface SyncEvent {
  at: string;
  read: "sheet" | "file";
  saved: string | null;
  rows: number;
  placed: number;
  held: number;
  waiting: number;
  unchanged: number;
  wrote_back: number;
  changes: MarkChange[];
  /**
   * A hash of the values read, so a later check can tell whether the sheet
   * says anything different without keeping what it said. Absent before.
   */
  fingerprint?: string | null;
  /** Drive's last-changed time for the spreadsheet at a live read; null when Drive would not say. */
  modified?: string | null;
}

/** A sheet column with marks that its sync does not read (`grade-sheet.ts`'s UnmappedColumn). */
export interface UnmappedColumnNote {
  header: string;
  column: number;
  marked: number;
  proposed: string | null;
  why: string;
}

const HEADER_NOTE =
  "One course run's state outside this workspace: gradebook values prepared by " +
  "`ainar lms push`, the Notion content last seen by `ainar notion pull`, and " +
  "what `ainar publish` last sent where. 'prepared' means a file was produced — " +
  "not that anyone uploaded it. Outside the repository on purpose: the gradebook " +
  "half holds values that belong to the LMS and the SIS, and the publication " +
  "half is what THIS machine sent rather than a fact about the course.";

export const syncDir = (explicit?: string | null): string => {
  if (explicit) return resolve(explicit);
  const fromEnv = process.env.AINAR_SYNC_DIR;
  if (fromEnv) return resolve(fromEnv);
  return join(homedir(), ".ainar", "sync");
};

const key = (target: string, assessmentId: string, studentId: string): string =>
  `${target}|${assessmentId}|${studentId}`;

/** No target in the key: an assignment definition only ever goes to Canvas. */
const assignmentKey = (assessmentId: string, canvasCourseId: string): string =>
  `${assessmentId}|${canvasCourseId}`;

export interface Entry {
  score: number;
  maximum: number | null;
  state: string;
  at: string;
  file: string | null;
}

/**
 * The assignment definition last sent to one Canvas course.
 *
 * Kept for exactly one purpose: telling `change` from `drift`. Without it,
 * every field Canvas holds that differs from ours is indistinguishable from a
 * field a colleague edited, so the first push would either refuse everything or
 * overwrite everything. With it, the question "did we put that there?" has an
 * answer.
 *
 * Keyed by Canvas COURSE as well as assessment, because a run taught to two
 * subgroups is two assignments with two separate histories — CS-402's title may
 * have been edited in Canvas while CS-401's was not.
 */
export interface AssignmentEntry {
  /** The spec as sent: `name`, `points_possible`, `due_at`, and so on. */
  spec: Record<string, unknown>;
  canvas_assignment_id: string;
  at: string;
}

/**
 * What `ainar publish` last sent to one destination.
 *
 * The question it answers is the one a professor asks with their hand on the
 * button: *have I already published this, and has anything changed since?*
 * Nothing in the workspace could answer it. The record says what the course IS;
 * it does not say what was sent, when, or to which channel — and a course page
 * rebuilt from an unchanged record is indistinguishable from one never built.
 *
 * `materials` is the half that makes "since then" possible: the checksum of
 * every file that went out, so the next plan can name the three that moved
 * instead of saying that something did. It is checksums and not bytes, so this
 * file stays small and holds no course content.
 *
 * Last-per-destination rather than a history, the way `assignments` is. A log
 * of every publication is a different feature and would want pruning; what the
 * plan needs is the previous state, and that is one entry.
 */
export interface Publication {
  /** Where it went, in the words the plan prints: a path, a channel, a repository. */
  where: string;
  /** When, in the run's own timezone — the stamp `decidedAt` gives every writer. */
  at: string;
  /** What the far end gave back, for a person to read: `message 4471`. */
  reference: string | null;
  /**
   * The same thing for a machine: `4471`, `owner/name`.
   *
   * Two fields rather than one because the alternative is parsing a sentence
   * this file wrote — and the first thing that needs the handle is editing a
   * Telegram message in place, where getting the id wrong means editing
   * somebody else's post or none at all.
   */
  handle: string | null;
  /** `document_id` to the checksum that went out, for the materials that did. */
  materials: Record<string, string>;
  /**
   * For a starter repository: each file's path in the repository to the
   * checksum that went out (`starterChecksums`). A repository carries its
   * folder, not the run's documents, so `materials` stays empty for one.
   * Absent on a repository published before 2026-10-13, whose `materials`
   * held every document in the run — which is no answer about the folder.
   */
  files?: Record<string, string>;
  /**
   * A checksum of the payload, for a target whose content is text rather than
   * files. An announcement has no source in the record — it is what the
   * professor typed — so this is the only way a later plan can say whether it
   * has changed.
   */
  payload?: string;
}

/** One run's sync state: gradebook values prepared, plus whatever else it holds. */
export class Ledger {
  path: string;
  entries: Record<string, Entry> = {};
  content: Record<string, unknown> = {};
  pushed: Record<string, unknown> = {};
  assignments: Record<string, AssignmentEntry> = {};
  publications: Record<string, Publication> = {};
  /**
   * Version 6: each sync's values as last synced, `sync id → key → value`.
   * The base of `sync/reconcile.ts`'s three-way comparison — what makes a
   * hand edit on the far side tell itself apart from a change of ours, in
   * every cell a sync owns rather than only the one column the gradebook half
   * used to check.
   */
  syncs: Record<string, Record<string, string>> = {};
  /** When each sync last ran for real (not a plan), `sync id → ISO time`. */
  runs: Record<string, string> = {};
  /** Version 7: each sheet sync's last runs and what they changed, newest first. */
  history: Record<string, SyncEvent[]> = {};
  /**
   * Each sheet sync's columns with marks that it does not read, as its last
   * plan or run found them — for the pane's card to offer mapping. Replaced on
   * every read of the sheet; absent once there are none.
   */
  unmapped: Record<string, { at: string; columns: UnmappedColumnNote[] }> = {};

  constructor(path: string) {
    this.path = path;
  }

  static load(courseVersionId: string, directory?: string | null): Ledger {
    const path = join(syncDir(directory), `${courseVersionId}.json`);
    const ledger = new Ledger(path);
    try {
      if (!statSync(path).isFile()) return ledger;
    } catch {
      return ledger;
    }
    const payload = JSON.parse(readFileSync(path, "utf-8"));
    ledger.entries = payload.entries ?? {};
    ledger.content = payload.content ?? {};
    ledger.pushed = payload.pushed ?? {};
    ledger.assignments = payload.assignments ?? {};
    ledger.publications = payload.publications ?? {};
    ledger.syncs = payload.syncs ?? {};
    ledger.runs = payload.runs ?? {};
    ledger.history = payload.history ?? {};
    ledger.unmapped = payload.unmapped ?? {};
    return ledger;
  }

  /** Note the columns a read of the sheet found and does not read; none forgets them. */
  recordUnmapped(syncId: string, columns: UnmappedColumnNote[], at: string): void {
    if (columns.length) this.unmapped[syncId] = { at, columns };
    else delete this.unmapped[syncId];
  }

  /** One sync's unread columns as last found, or none. */
  unmappedOf(syncId: string): UnmappedColumnNote[] {
    return [...(this.unmapped[syncId]?.columns ?? [])];
  }

  /** Forget one column once it is mapped, until the next read says otherwise. */
  forgetUnmapped(syncId: string, header: string): void {
    const entry = this.unmapped[syncId];
    if (!entry) return;
    entry.columns = entry.columns.filter((column) => column.header !== header);
    if (!entry.columns.length) delete this.unmapped[syncId];
  }

  /** Note what one run brought in, newest first, keeping the last `HISTORY_KEPT`. */
  recordEvent(syncId: string, event: SyncEvent): void {
    this.history[syncId] = [event, ...(this.history[syncId] ?? [])].slice(0, HISTORY_KEPT);
  }

  /** One sync's runs, newest first; empty before the first or for a ledger older than 7. */
  events(syncId: string): SyncEvent[] {
    return [...(this.history[syncId] ?? [])];
  }

  /** Note that a sync ran — after it did, never for a plan. */
  recordRun(syncId: string, at: string): void {
    this.runs[syncId] = at;
  }

  lastRun(syncId: string): string | null {
    return this.runs[syncId] ?? null;
  }

  /**
   * The latest time anything in this ledger was sent under a prefix — for a
   * sync that ran before `runs` existed. `canvas-api|` is the last grade sent
   * to Canvas, `homework|` the last repository pushed.
   */
  latestSent(prefix: string): string | null {
    let latest: string | null = null;
    const consider = (at: unknown) => {
      if (typeof at === "string" && at && (latest === null || Date.parse(at) > Date.parse(latest))) latest = at;
    };
    for (const [key, entry] of Object.entries(this.entries)) if (key.startsWith(prefix)) consider(entry.at);
    for (const [key, entry] of Object.entries(this.publications)) if (key.startsWith(prefix)) consider(entry.at);
    if (prefix === "assignment|") for (const entry of Object.values(this.assignments)) consider(entry.at);
    return latest;
  }

  /** One sync's values as last synced, or an empty map before its first run. */
  synced(syncId: string): Record<string, string> {
    return { ...(this.syncs[syncId] ?? {}) };
  }

  /**
   * Note values as synced. `values` replaces the keys it names; a key mapped to
   * null is forgotten — the value left both sides.
   */
  recordSynced(syncId: string, values: Record<string, string | null>): void {
    const current = (this.syncs[syncId] ??= {});
    for (const [key, value] of Object.entries(values)) {
      if (value === null) delete current[key];
      else current[key] = value;
    }
  }

  /** The last value prepared for each student, for one target. */
  prepared(target: string, assessmentId: string): Record<string, number> {
    const prefix = `${target}|${assessmentId}|`;
    const found: Record<string, number> = {};
    for (const [entryKey, entry] of Object.entries(this.entries)) {
      if (!entryKey.startsWith(prefix)) continue;
      if (entry.score === null || entry.score === undefined) continue;
      found[entryKey.slice(prefix.length)] = entry.score;
    }
    return found;
  }

  /**
   * Note what a push did. Returns how many entries were touched.
   *
   * `state` is the distinction the whole file exists for. A CSV target can only
   * ever say `prepared` — a file was written, and whether anyone uploaded it is
   * unknown here. The API may say `applied`, because Canvas confirmed the job
   * completed. Nothing else is allowed to claim that.
   */
  record(
    target: string,
    assessmentId: string,
    rows: { student_id: string; score: number | null; maximum: number | null }[],
    { at, out = null, state = "prepared" }: { at: string; out?: string | null; state?: string },
  ): number {
    if (state !== "prepared" && state !== "applied") {
      throw new Error(`unknown ledger state '${state}'`);
    }
    let touched = 0;
    for (const row of rows) {
      if (row.score === null) continue;
      this.entries[key(target, assessmentId, row.student_id)] = {
        score: row.score,
        maximum: row.maximum,
        state,
        at,
        file: out,
      };
      touched += 1;
    }
    return touched;
  }

  /** What we last sent for one assessment in one Canvas course, or null. */
  preparedAssignment(assessmentId: string, canvasCourseId: string): AssignmentEntry | null {
    return this.assignments[assignmentKey(assessmentId, canvasCourseId)] ?? null;
  }

  /**
   * Note what an assignment push sent.
   *
   * Only ever called after Canvas returned the assignment, so unlike the
   * gradebook half there is no `prepared` versus `applied` distinction to
   * draw: an assignment write either came back or threw.
   */
  recordAssignment(
    assessmentId: string,
    canvasCourseId: string,
    canvasAssignmentId: string,
    spec: Record<string, unknown>,
    at: string,
  ): void {
    this.assignments[assignmentKey(assessmentId, canvasCourseId)] = {
      spec,
      canvas_assignment_id: canvasAssignmentId,
      at,
    };
  }

  /**
   * What was last sent to one destination, or null if nothing ever was.
   *
   * `scope` is what the target publishes: the run, for a page or an
   * announcement, and the assessment for a repository. Keyed together because
   * one run publishes one page and many homework repositories.
   */
  lastPublication(target: string, scope: string): Publication | null {
    return this.publications[`${target}|${scope}`] ?? null;
  }

  /** Note what a publication sent, after it came back. */
  recordPublication(
    target: string,
    scope: string,
    entry: Publication,
  ): void {
    this.publications[`${target}|${scope}`] = entry;
  }

  save(): string {
    mkdirSync(dirname(this.path), { recursive: true });
    const payload = {
      version: STORE_VERSION,
      note: HEADER_NOTE,
      content: this.content,
      entries: this.entries,
      assignments: this.assignments,
      publications: this.publications,
      pushed: this.pushed,
      syncs: this.syncs,
      runs: this.runs,
      history: this.history,
      unmapped: this.unmapped,
    };
    writeFileSync(this.path, sortedJson(payload) + "\n", { encoding: "utf-8" });
    try {
      chmodSync(this.path, 0o600);
    } catch {
      // A filesystem without POSIX permissions. Nothing to do about it, and the
      // ledger is still outside the repository, which is the part that matters.
    }
    return this.path;
  }
}

/** `json.dumps(..., indent=2, sort_keys=True)`. */
const sortedJson = (value: unknown): string => {
  const sortKeys = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(sortKeys);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const name of Object.keys(node as Record<string, unknown>).sort()) {
        out[name] = sortKeys((node as Record<string, unknown>)[name]);
      }
      return out;
    }
    return node;
  };
  return JSON.stringify(sortKeys(value), null, 2);
};
