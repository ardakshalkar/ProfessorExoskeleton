/**
 * Whether a person stands behind a record — the one rule, in one place.
 *
 * Since 2026-09-29 there is no second place for a proposal to live. An agent
 * writes a record straight into the course file its collection belongs in, and
 * the record itself says whether it has been accepted:
 *
 * * most collections carry `approval: draft | approved`;
 * * an evaluation says it with `status` — `suggested` or `in_review` is a
 *   draft, `approved` or `overridden` is a decision, and the decision sits
 *   beside the AI suggestion rather than on top of it;
 * * an intervention says it with `status` — `proposed` is a draft.
 *
 * A record with no `approval` is approved when nobody says an agent made it:
 * anything typed into `courses/` by hand is the professor's own. A record that
 * carries provenance is an agent's, and since POL-4 (2026-12-18) one with no
 * `approval` is a draft, not an accepted record — an agent that forgets the
 * field no longer publishes its work. Those written before that day keep
 * reading as accepted, and the validator warns about them (`unmarked`).
 *
 * Derived records are the exception (POL-10): what the harness computes
 * mechanically from accepted decisions — evidence by `evidence-extractor`,
 * capability states by `capability-roll-up` — is accepted as written. Its
 * inputs were already the professor's word.
 *
 * What replaced `ainar approve` is nothing: the professor changes the word.
 * The change is visible in a diff, and the validator still refuses a decided
 * evaluation that does not say who decided it and when.
 */

import type { CourseBundle } from "./bundle.ts";
import { AGENT_COLLECTIONS, COLLECTION_ID_FIELDS } from "./collections.ts";

/**
 * What an agent may write into a course, keyed by collection.
 *
 * The omissions are the point: no `outcomes`, no `capabilities`, no
 * `enrollments`, and — since 2026-09-05 — no `concepts` or `modules`. What a
 * course teaches and in which week is the professor's own authoring. An
 * invented learning outcome is the mistake that costs most to find late,
 * because student evidence attaches to it.
 *
 * Declared per collection (`agent: true`) in collections.ts.
 */
export const AGENT_WRITABLE = AGENT_COLLECTIONS;

export type WritableCollection = keyof typeof AGENT_WRITABLE;

/** The identifier field of each collection that has one (collections.ts). */
export const ID_FIELDS: Record<string, string> = COLLECTION_ID_FIELDS as Record<string, string>;

/**
 * Collections whose records can be drafts. Submissions are not: a pulled
 * submission is a fact about what a student handed in, not anybody's judgement.
 */
export const APPROVABLE: readonly string[] = Object.keys(AGENT_WRITABLE).filter(
  (collection) => collection !== "submissions",
);

/** The harness's own mechanical producers, whose output follows from accepted decisions (POL-10). */
export const DERIVED_PRODUCERS: ReadonlySet<string> = new Set(["evidence-extractor", "capability-roll-up"]);

/**
 * The day POL-4 began. An agent's record with no `approval`, made on or after
 * it, is a draft; one made before it reads as it always did, with a warning.
 */
export const UNMARKED_SINCE = "2026-12-18";

const DECIDED_EVALUATION = new Set(["approved", "overridden"]);
const UNAPPROVED_INTERVENTION = new Set(["proposed"]);

type Record_ = Record<string, unknown>;

/** Does a person stand behind this record? */
export const isApproved = (collection: string, record: Record_): boolean => {
  if (collection === "evaluations") return DECIDED_EVALUATION.has(record.status as string);
  if (collection === "interventions") {
    return !UNAPPROVED_INTERVENTION.has((record.status as string | undefined) ?? "proposed");
  }
  if (isDerived(collection, record)) return true;
  if (unmarked(collection, record) === "new") return false;
  return record.approval !== "draft";
};

/** Made by the harness's own arithmetic from accepted decisions (POL-10). */
export const isDerived = (collection: string, record: Record_): boolean =>
  DERIVED_PRODUCERS.has(provenanceOf(collection, record)?.produced_by as string);

/**
 * An agent's record that says nothing about acceptance (POL-4): `new` when it
 * was made on or after `UNMARKED_SINCE` and so is a draft, `old` when before
 * (or undated) and so still reads as accepted. Null for everything else —
 * marked records, the professor's own, derived ones, and the collections that
 * say acceptance with their `status`.
 */
export const unmarked = (collection: string, record: Record_): "new" | "old" | null => {
  if (collection === "evaluations" || collection === "interventions") return null;
  if (record.approval !== undefined && record.approval !== null) return null;
  const provenance = provenanceOf(collection, record);
  if (!provenance || DERIVED_PRODUCERS.has(provenance.produced_by as string)) return null;
  const made = String(provenance.created_at ?? record.created_at ?? "");
  return made && made.slice(0, 10) >= UNMARKED_SINCE ? "new" : "old";
};

/**
 * Where a record came from, if an agent said: model, skill and version, the
 * evidence it cited, when (`Provenance`, model/common.ts). Three spellings, one
 * question — an evaluation's sits on its `ai_suggestion` beside the professor's
 * decision, a document's is `generated_by` from before the rest had one. Null
 * when the record says nothing, which for a record typed by hand is the truth.
 */
export const provenanceOf = (collection: string, record: Record_): Record_ | null => {
  if (collection === "evaluations") {
    return ((record.ai_suggestion as Record_ | null | undefined)?.provenance as Record_ | null | undefined) ?? null;
  }
  if (collection === "documents") return (record.generated_by as Record_ | null | undefined) ?? null;
  return (record.provenance as Record_ | null | undefined) ?? null;
};

/** How a record is named in a list — its id, or its key for the state collections. */
export const recordLabel = (collection: string, record: Record_): string => {
  const field = ID_FIELDS[collection];
  if (field && typeof record[field] === "string") return record[field] as string;
  if (collection === "concept_states") return `${record.student_id} × ${record.concept_id}`;
  if (collection === "capability_states") return `${record.student_id} × ${record.capability_id}`;
  return collection;
};

export interface Draft {
  collection: string;
  id: string;
  title?: string;
}

/** Every record in the bundle nobody has accepted yet, in collection order. */
export const drafts = (bundle: CourseBundle): Draft[] => {
  const found: Draft[] = [];
  const collections = bundle as unknown as Record<string, Record_[] | undefined>;
  for (const collection of APPROVABLE) {
    for (const record of collections[collection] ?? []) {
      if (isApproved(collection, record)) continue;
      const title = typeof record.title === "string" ? record.title : undefined;
      found.push({ collection, id: recordLabel(collection, record), ...(title ? { title } : {}) });
    }
  }
  return found;
};

/**
 * The bundle as a student may see it: every draft removed.
 *
 * Evaluations are the exception in what "removed" means. A suggested grade is a
 * record of work in progress the professor's own views need, but nothing
 * student-facing reads it, and the readers that do already select decided
 * ones — so this drops them too, and a reader that forgot to filter cannot
 * publish one.
 */
export const approvedView = (bundle: CourseBundle): CourseBundle => {
  const view = structuredClone(bundle) as unknown as Record<string, unknown>;
  for (const collection of APPROVABLE) {
    const records = view[collection];
    if (!Array.isArray(records)) continue;
    view[collection] = (records as Record_[]).filter((record) => isApproved(collection, record));
  }
  // A proposed change (POL-8) sits on an accepted record and is not accepted:
  // no copy of a record that leaves for a student carries one.
  for (const records of Object.values(view)) {
    if (!Array.isArray(records)) continue;
    for (const record of records as Record_[]) {
      const extensions = record?.extensions as Record_ | undefined;
      if (!extensions || typeof extensions !== "object" || !("proposals" in extensions)) continue;
      delete extensions.proposals;
      if (!Object.keys(extensions).length) delete record.extensions;
    }
  }
  return view as unknown as CourseBundle;
};

/** A copy of the bundle with extra records appended, for validating before a write. */
export const withRecords = (
  bundle: CourseBundle,
  extra: Partial<Record<string, Record_[]>>,
): CourseBundle => {
  const merged = structuredClone(bundle) as unknown as Record<string, unknown[]>;
  for (const [name, records] of Object.entries(extra)) {
    if (!records?.length) continue;
    merged[name] = [...((merged[name] as unknown[]) ?? []), ...records];
  }
  return merged as unknown as CourseBundle;
};
