/**
 * What became of each draft (EVA-1): accepted unchanged, accepted edited,
 * rejected, or still waiting, with the draft's provenance beside it.
 *
 * There is no moment of acceptance to record. `approval.ts` says why: the
 * professor accepts by changing a word, in the pane or by hand, and nothing
 * stands between the two. So the outcome is derived, never written into the
 * course:
 *
 * * **Evaluations** carry their own answer. The suggestion stays beside the
 *   decision, so a decided evaluation is `unchanged` when the professor's
 *   score is the suggested score and `edited` when it is not. Nothing else is
 *   needed, and every evaluation ever decided is counted, back to the first.
 *
 * * **Everything else** cannot say what it looked like as a draft. So the
 *   harness notes each draft the first time it parses it — a digest of the
 *   record, keyed by collection, id and the provenance's `created_at` — in
 *   `~/.ainar/drafts/<COURSE>.jsonl`, outside the repository, like the
 *   decision ledger. Later, an accepted record whose digest still matches was
 *   accepted `unchanged`; one that differs was `edited`; a noted draft whose
 *   id is gone from the course was `rejected`. An accepted record the harness
 *   never saw as a draft is `accepted`: it was accepted, and whether it was
 *   edited first is not known. It is never counted as unchanged.
 *
 * Only the pane's long-lived process notes drafts (`openCourseStore` with
 * `observeDrafts`). The CLI never does: from a sandboxed session a write to
 * `~/.ainar` stops for an approval nobody sees.
 *
 * Only records that carry provenance are counted. A record with none was
 * typed by the professor, and there is nothing to accept.
 */

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { APPROVABLE, isApproved, isDerived, provenanceOf, recordLabel } from "./approval.ts";
import type { CourseBundle } from "./bundle.ts";
import { sampledMark } from "./grade-board.ts";

type Record_ = Record<string, unknown>;

export type Outcome = "pending" | "unchanged" | "edited" | "accepted" | "rejected";

export interface DraftOutcome {
  collection: string;
  id: string;
  outcome: Outcome;
  /** The skill that drafted it, as `/name`, or null when the provenance says nothing. */
  produced_by: string | null;
  workflow_version: string | null;
  model_id: string | null;
  created_at: string | null;
  /**
   * How an evaluation was decided, from `extensions.decided_via`: `one` card,
   * a `group`, Accept `all`, a spot check's `sample`, the `grade-sheet`, a
   * `defence`; null by hand or for any other collection. `group` and `all`
   * matter: a grade taken in bulk was not looked at one by one, so it is no
   * evidence the suggestion was right.
   */
  via: string | null;
  /** In the spot check (EVA-7): whether the mark given before the suggestion was shown was the same. Null outside it. */
  spot_agreed: boolean | null;
}

/** A draft the harness has seen, as one line of the ledger. */
export interface SeenDraft {
  key: string;
  collection: string;
  id: string;
  digest: string;
  provenance: Record_ | null;
  seen_at: string;
}

// ------------------------------------------------------------------ the digest

/**
 * Fields that change when a draft is accepted or lived, not when it is edited:
 * the accept itself, where it came from, a file's stamp, and an intervention's
 * lifecycle after the professor says yes.
 */
const NOT_CONTENT: Record<string, readonly string[]> = {
  "*": ["approval", "provenance", "generated_by"],
  // A rebuilt file's stamp: the same material built again is not an edit.
  documents: ["size_bytes", "checksum", "created_at"],
  interventions: ["status", "approved_by", "completed_at", "effectiveness_note"],
};

/** Keys sorted at every depth, so the same record digests the same however it was written. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out: Record_ = {};
    for (const key of Object.keys(value as Record_).sort()) {
      const inner = (value as Record_)[key];
      if (inner === undefined || inner === null) continue;
      out[key] = canonical(inner);
    }
    return out;
  }
  return value;
};

/** The content of a record, apart from its acceptance and its origin. */
export const draftDigest = (collection: string, record: Record_): string => {
  const skip = new Set([...NOT_CONTENT["*"]!, ...(NOT_CONTENT[collection] ?? [])]);
  const content: Record_ = {};
  for (const [key, value] of Object.entries(record)) if (!skip.has(key)) content[key] = value;
  return createHash("sha256").update(JSON.stringify(canonical(content))).digest("hex").slice(0, 32);
};

/** One draft, one key: drafted again by a new run, it is a new draft. */
const keyOf = (collection: string, id: string, provenance: Record_ | null): string =>
  `${collection}:${id}@${String(provenance?.created_at ?? "")}`;

// ------------------------------------------------------------------ the ledger

export const draftsDir = (base: string | null = null): string =>
  base ?? process.env.AINAR_DRAFTS_DIR ?? join(homedir(), ".ainar", "drafts");

const ledgerFile = (courseId: string, base: string | null): string => join(draftsDir(base), `${courseId}.jsonl`);

/** Every draft the harness has noted for a course, the first sighting of each key. */
export const seenDrafts = (courseId: string, base: string | null = null): Map<string, SeenDraft> => {
  const file = ledgerFile(courseId, base);
  const seen = new Map<string, SeenDraft>();
  if (!existsSync(file)) return seen;
  for (const line of readFileSync(file, "utf-8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as SeenDraft;
      if (entry.key && !seen.has(entry.key)) seen.set(entry.key, entry);
    } catch {
      // A torn last line from an interrupted write is not a draft.
    }
  }
  return seen;
};

/** The drafts in a bundle that carry provenance — the ones that can be accepted. */
const draftsOf = function* (bundle: CourseBundle): Generator<{ collection: string; record: Record_; id: string }> {
  const collections = bundle as unknown as Record<string, Record_[] | undefined>;
  for (const collection of APPROVABLE) {
    if (collection === "evaluations") continue; // they carry their own answer
    for (const record of collections[collection] ?? []) {
      if (isApproved(collection, record) || !provenanceOf(collection, record)) continue;
      yield { collection, record, id: recordLabel(collection, record) };
    }
  }
};

/**
 * Note the drafts in this bundle the ledger does not know yet. Returns how many
 * were noted. Never throws: a ledger that cannot be written costs the count,
 * not the page that was loading.
 */
export const noteDrafts = (bundle: CourseBundle, base: string | null = null, now: Date = new Date()): number => {
  try {
    const courseId = (bundle.course as { course_id: string }).course_id;
    const known = new Set(seenDrafts(courseId, base).keys());
    const lines: string[] = [];
    for (const { collection, record, id } of draftsOf(bundle)) {
      const provenance = provenanceOf(collection, record);
      const key = keyOf(collection, id, provenance);
      if (known.has(key)) continue;
      known.add(key);
      lines.push(
        JSON.stringify({
          key,
          collection,
          id,
          digest: draftDigest(collection, record),
          provenance,
          seen_at: now.toISOString(),
        } satisfies SeenDraft),
      );
    }
    if (!lines.length) return 0;
    mkdirSync(draftsDir(base), { recursive: true });
    appendFileSync(ledgerFile(courseId, base), lines.join("\n") + "\n");
    return lines.length;
  } catch {
    return 0;
  }
};

// ------------------------------------------------------------------ outcomes

const describe = (provenance: Record_ | null) => ({
  produced_by: (provenance?.produced_by as string | undefined) ?? null,
  workflow_version: (provenance?.workflow_version as string | undefined) ?? null,
  model_id: (provenance?.model_id as string | undefined) ?? null,
  created_at: (provenance?.created_at as string | undefined) ?? null,
});

const DECIDED = new Set(["approved", "overridden"]);

/** A suggested grade: waiting, or decided at the suggested score or another. */
const evaluationOutcome = (evaluation: Record_): Outcome => {
  if (!DECIDED.has(evaluation.status as string)) return "pending";
  const decision = evaluation.professor_decision as Record_ | null | undefined;
  const suggestion = evaluation.ai_suggestion as Record_ | null | undefined;
  if (!decision) return "pending";
  return Number(decision.score) === Number(suggestion?.score) ? "unchanged" : "edited";
};

const spotAgreed = (evaluation: Record_): boolean | null => {
  const mark = sampledMark(evaluation);
  return mark === null ? null : mark === Number((evaluation.ai_suggestion as Record_).score);
};

/** Decided many at a time, so nobody looked at this one: a group's Accept, a re-mark, or Accept all. */
const IN_BULK = new Set<string | null>(["group", "all"]);

/**
 * What became of every draft in the course: each evaluation that carried a
 * suggestion, each record with provenance, and each noted draft that is gone.
 */
export const draftOutcomes = (
  bundle: CourseBundle,
  seen: Map<string, SeenDraft> = new Map(),
): DraftOutcome[] => {
  const found: DraftOutcome[] = [];
  const present = new Set<string>();
  const collections = bundle as unknown as Record<string, Record_[] | undefined>;

  for (const evaluation of collections.evaluations ?? []) {
    if (!evaluation.ai_suggestion) continue;
    found.push({
      collection: "evaluations",
      id: recordLabel("evaluations", evaluation),
      outcome: evaluationOutcome(evaluation),
      ...describe(provenanceOf("evaluations", evaluation)),
      via: ((evaluation.extensions as Record_ | undefined)?.decided_via as string | undefined) ?? null,
      spot_agreed: spotAgreed(evaluation),
    });
  }

  for (const collection of APPROVABLE) {
    if (collection === "evaluations") continue;
    for (const record of collections[collection] ?? []) {
      const id = recordLabel(collection, record);
      present.add(`${collection}:${id}`);
      const provenance = provenanceOf(collection, record);
      // Derived records were never anybody's draft (POL-10).
      if (!provenance || isDerived(collection, record)) continue;
      let outcome: Outcome;
      if (!isApproved(collection, record)) outcome = "pending";
      else {
        const noted = seen.get(keyOf(collection, id, provenance));
        outcome = !noted ? "accepted" : noted.digest === draftDigest(collection, record) ? "unchanged" : "edited";
      }
      found.push({ collection, id, outcome, ...describe(provenance), via: null, spot_agreed: null });
    }
  }

  // A noted draft whose record is gone was deleted: the professor said no. One
  // whose id is still there under a newer `created_at` was drafted again, and
  // counts as the new draft, not as a rejection.
  // A record drafted twice and then deleted is one rejection, of its last draft.
  const gone = new Map<string, SeenDraft>();
  for (const noted of seen.values()) {
    const where = `${noted.collection}:${noted.id}`;
    if (!present.has(where)) gone.set(where, noted);
  }
  for (const noted of gone.values()) {
    found.push({ collection: noted.collection, id: noted.id, outcome: "rejected", ...describe(noted.provenance), via: null, spot_agreed: null });
  }

  return found;
};

// ------------------------------------------------------------------ the rate (EVA-2)

export interface SkillAcceptance {
  produced_by: string;
  collection: string;
  pending: number;
  unchanged: number;
  edited: number;
  accepted: number;
  rejected: number;
  /** Of `unchanged`, how many were taken a group at a time or with Accept all, not one by one. */
  unchanged_in_bulk: number;
  /** Of `edited`, how many were re-marked in bulk. */
  edited_in_bulk: number;
  /**
   * Of the drafts the professor answered one at a time, the share taken as
   * drafted. Bulk accepts are left out: they say the professor did not object,
   * not that they agreed. Null with none answered one at a time.
   */
  unchanged_rate: number | null;
  /**
   * The spot check (EVA-7): how many were marked before the suggestion was
   * shown, how many of those marks were the same, and the share. The first
   * mark counts, even if it was changed after. The cleanest measure here:
   * the answers were drawn at random and nothing anchored the mark.
   */
  spot_checked: number;
  spot_agreed: number;
  spot_rate: number | null;
}

/**
 * The acceptance rate per skill and collection: how much of what each skill
 * drafted was taken as it stood. `accepted` (taken, edit not known) is left
 * out of the rate rather than guessed either way.
 */
export const acceptancePayload = (bundle: CourseBundle, seen: Map<string, SeenDraft> = new Map()) => {
  const rows = new Map<string, SkillAcceptance>();
  for (const outcome of draftOutcomes(bundle, seen)) {
    const producedBy = outcome.produced_by ?? "(not named)";
    const key = `${producedBy}\u0000${outcome.collection}`;
    const row =
      rows.get(key) ??
      ({ produced_by: producedBy, collection: outcome.collection, pending: 0, unchanged: 0, edited: 0, accepted: 0, rejected: 0, unchanged_in_bulk: 0, edited_in_bulk: 0, unchanged_rate: null, spot_checked: 0, spot_agreed: 0, spot_rate: null } as SkillAcceptance);
    row[outcome.outcome] += 1;
    if (outcome.outcome === "unchanged" && IN_BULK.has(outcome.via)) row.unchanged_in_bulk += 1;
    if (outcome.outcome === "edited" && IN_BULK.has(outcome.via)) row.edited_in_bulk += 1;
    if (outcome.spot_agreed !== null) row.spot_checked += 1;
    if (outcome.spot_agreed) row.spot_agreed += 1;
    rows.set(key, row);
  }
  for (const row of rows.values()) {
    const reviewed = row.unchanged - row.unchanged_in_bulk;
    const answered = reviewed + row.edited - row.edited_in_bulk + row.rejected;
    row.unchanged_rate = answered ? Math.round((reviewed / answered) * 100) / 100 : null;
    row.spot_rate = row.spot_checked ? Math.round((row.spot_agreed / row.spot_checked) * 100) / 100 : null;
  }
  return {
    course_id: (bundle.course as { course_id: string }).course_id,
    ledger: seen.size > 0,
    per_skill: [...rows.values()].sort(
      (a, b) => a.produced_by.localeCompare(b.produced_by) || a.collection.localeCompare(b.collection),
    ),
    note:
      "Evaluations count back to the first decision. Other drafts count from when the pane first showed them; " +
      "one accepted before that is 'accepted' and stays out of the rate. Grades taken a group at a time " +
      "or with Accept all are counted in unchanged_in_bulk and also stay out of the rate. spot_rate is the spot " +
      "check's: marks given before the suggestion was shown, on answers drawn at random.",
  };
};
