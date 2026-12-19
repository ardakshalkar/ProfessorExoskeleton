/**
 * Proposals beside the accepted (POL-8).
 *
 * An accepted record — an assignment, a question, a topic, an outcome — is the
 * professor's word, and students may already read it. The assistant may still
 * see something to change in it: a typo in a stem, a deadline that clashes, a
 * description that no longer says what the slides teach. Before this there were
 * two wrong ways to say so: edit it in place and mark it a draft (it vanishes
 * from everything student-facing until re-accepted), or edit it in place and
 * leave it accepted (a change nobody accepted).
 *
 * So a proposal is kept on the record it would change, under
 * `extensions.proposals`, the shape `grading propose` already uses for the
 * grading policy. The record itself is untouched: every reader keeps reading
 * the accepted values, and `approvedView` drops the proposals, so nothing
 * student-facing can carry one out. Each proposal names the fields, what each
 * was when it was made and what it would become, why, and what prompted it.
 *
 * Making one changes nothing accepted, so it needs nobody's word; it is checked
 * like a write — the record would still parse, and the course would hold no
 * error it does not hold now. Accepting is the professor's press (policy
 * `proposal.accept`): the pane applies the fields through its own guards, in
 * one edit with the proposal's removal. A proposal whose fields have changed
 * since it was made is stale, and is not applied; it can only be dropped.
 *
 * Decided 2026-12-19: record fields only (a slide's text lives in its deck
 * file, which is another mechanism), on any collection with an identifier
 * that is a judgement about teaching — the professor's own topics, concepts and
 * outcomes included, since nothing changes until they accept.
 */

import { createHash } from "node:crypto";

import { isApproved } from "./approval.ts";
import type { CourseBundle } from "./bundle.ts";
import { COLLECTION_ID_FIELDS, COLLECTION_SCHEMAS } from "./collections.ts";
import { type CourseStore, writeStore } from "./store/course.ts";
import { validate } from "./validate.ts";

/** What a proposal may be made against. Marks, people, hand-ins and records of what happened are not. */
export const PROPOSABLE = [
  "outcomes",
  "concepts",
  "capabilities",
  "modules",
  "activities",
  "documents",
  "resources",
  "assessments",
  "rubrics",
  "items",
  "item_models",
] as const;
export type Proposable = (typeof PROPOSABLE)[number];

/**
 * Fields a proposal never names: who decided and whether it is accepted are
 * the professor's, where a record came from is history, and the identifier
 * and owner are what the proposal is attached by.
 */
const NEVER = new Set([
  "approval",
  "professor_decision",
  "decided_by",
  "decided_at",
  "provenance",
  "generated_by",
  "extensions",
  "course_id",
  "course_version_id",
]);

/** Fields another control owns: a proposal names the control instead of going round it. */
const ELSEWHERE: Record<string, Record<string, string>> = {
  assessments: {
    weight: "a weight is half of a policy that has to add up: propose it with `ainar grading propose`",
    component: "which block work counts in is the grading policy: propose it with `ainar grading propose`",
  },
  modules: { week: "a topic's week moves its meetings with it: that is Planning's, in the pane" },
};

/**
 * What marks already given were judged against. Once the work has results,
 * a change to any of these changes the meaning of a grade, so it is not
 * proposed — the same wall Planning keeps for the dates students worked to.
 * A stem's wording stays open.
 */
const SCORING: Record<string, ReadonlySet<string>> = {
  items: new Set(["answer_key", "options", "maximum_score", "type", "criterion_id", "marking_guidance"]),
  assessments: new Set(["rubric", "rubric_id", "maximum_score", "curve"]),
  rubrics: new Set(["criteria"]),
};

/** The work a record is scored as part of, when that work has results. */
const scoredWork = (bundle: CourseBundle, collection: string, record: Record_): string | null => {
  const results = new Set(recordsOf(bundle, "submissions").map((entry) => entry.assessment_id as string));
  if (collection === "items" || collection === "assessments") {
    const id = record.assessment_id as string;
    return results.has(id) ? id : null;
  }
  if (collection === "rubrics") {
    const using = recordsOf(bundle, "assessments").find((entry) => entry.rubric_id === record.rubric_id && results.has(entry.assessment_id as string));
    return using ? (using.assessment_id as string) : null;
  }
  return null;
};

/** Why these fields of this record are not proposed, or null. */
const held = (bundle: CourseBundle, collection: string, record: Record_, fields: string[]): string | null => {
  for (const field of fields) {
    const elsewhere = ELSEWHERE[collection]?.[field];
    if (elsewhere) return `${field}: ${elsewhere}`;
  }
  const scoring = fields.filter((field) => SCORING[collection]?.has(field));
  if (scoring.length) {
    const work = scoredWork(bundle, collection, record);
    if (work) return `${work} already has results, and ${scoring.join(", ")} is what its marks were judged against; it stays as it is`;
  }
  return null;
};

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface RecordProposal {
  id: string;
  at: string;
  /** The assistant's reasons, in a few sentences. */
  why: string;
  /** What prompted it: the professor's words, a trigger, what the assistant noticed. */
  prompted_by: string | null;
  /** The model or skill that made it. */
  by: string | null;
  changes: FieldChange[];
}

export interface ProposalLine {
  collection: Proposable;
  record: string;
  title: string | null;
  proposal: RecordProposal;
  /** The fields that no longer hold what the proposal was made against. */
  stale: string[];
}

type Record_ = Record<string, unknown>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const clip = (text: string | null | undefined, max: number): string | null => (text ? String(text).trim().slice(0, max) || null : null);

const recordsOf = (bundle: CourseBundle, collection: string): Record_[] =>
  ((bundle as unknown as Record<string, Record_[] | undefined>)[collection] ?? []) as Record_[];

const isProposable = (collection: string): collection is Proposable => (PROPOSABLE as readonly string[]).includes(collection);

/** The record a proposal is about, or the sentence that says why not. */
export const proposalTarget = (bundle: CourseBundle, collection: string, id: string): { record: Record_; idField: string } => {
  if (!isProposable(collection)) {
    throw new Error(`${collection} is not something a change is proposed to; one of: ${PROPOSABLE.join(", ")}`);
  }
  const idField = COLLECTION_ID_FIELDS[collection] as string;
  const record = recordsOf(bundle, collection).find((entry) => entry[idField] === id);
  if (!record) throw new Error(`no ${collection} record '${id}' in this course`);
  return { record, idField };
};

/** The proposals on one record, oldest first. */
export const proposalsOn = (record: Record_ | undefined | null): RecordProposal[] => {
  const list = (record?.extensions as Record_ | undefined)?.proposals;
  return Array.isArray(list) ? (list as RecordProposal[]) : [];
};

/** Every proposal in the course, with what has gone stale since. */
export const proposalsIn = (bundle: CourseBundle): ProposalLine[] => {
  const lines: ProposalLine[] = [];
  for (const collection of PROPOSABLE) {
    const idField = COLLECTION_ID_FIELDS[collection] as string;
    for (const record of recordsOf(bundle, collection)) {
      for (const proposal of proposalsOn(record)) {
        const changes = Array.isArray(proposal?.changes) ? proposal.changes : [];
        lines.push({
          collection,
          record: String(record[idField]),
          title: typeof record.title === "string" ? record.title : typeof record.name === "string" ? record.name : null,
          proposal,
          stale: changes.filter((change) => !same(record[change.field], change.from)).map((change) => change.field),
        });
      }
    }
  }
  return lines;
};

/** The bundle with one record replaced, for checking a change before it is written. */
const withRecord = (bundle: CourseBundle, collection: string, idField: string, next: Record_): CourseBundle => {
  const copy = structuredClone(bundle) as unknown as Record<string, Record_[]>;
  copy[collection] = (copy[collection] ?? []).map((entry) => (entry[idField] === next[idField] ? next : entry));
  return copy as unknown as CourseBundle;
};

const errorKeys = (bundle: CourseBundle, root?: string): Set<string> =>
  new Set(validate(bundle, root ? { root } : {}).errors.map((issue) => `${issue.code}|${issue.location ?? ""}|${issue.message}`));

/**
 * Would the record, with these values, still be a course that holds together?
 * Throws with the first reason when not: the record would not parse, or the
 * course would gain an error it does not have now.
 */
const check = (bundle: CourseBundle, collection: string, idField: string, record: Record_, set: Record_, root?: string): void => {
  const next = { ...record, ...set };
  for (const [field, value] of Object.entries(set)) if (value === null) delete next[field];
  const parsed = (COLLECTION_SCHEMAS as Record<string, { safeParse: (value: unknown) => { success: boolean; error?: { issues: { path: (string | number)[]; message: string }[] } } }>)[collection]!.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error?.issues[0];
    throw new Error(`the record would not be valid: ${issue ? `${issue.path.join(".") || "record"}: ${issue.message}` : "it does not parse"}`);
  }
  const before = errorKeys(bundle, root);
  const after = validate(withRecord(bundle, collection, idField, next), root ? { root } : {}).errors.filter(
    (issue) => !before.has(`${issue.code}|${issue.location ?? ""}|${issue.message}`),
  );
  if (after.length) throw new Error(`the course would not hold together: ${after.map((issue) => `${issue.location ?? ""} ${issue.message}`.trim()).join("; ")}`);
};

/**
 * Record a proposal on an accepted record. Throws, writing nothing, when the
 * record is a draft (edit the draft itself), when a field is one a proposal
 * never names, when nothing would change, or when the change would not hold.
 * `set` maps a field to its new value; null removes the field.
 */
export const proposeChange = (options: {
  root: string;
  bundle: CourseBundle;
  collection: string;
  id: string;
  set: Record_;
  why: string;
  prompted_by?: string | null;
  by?: string | null;
  at?: string;
  store?: CourseStore;
}): { proposal: RecordProposal; written: string[] } => {
  const { root, bundle, collection, id, set } = options;
  const { record, idField } = proposalTarget(bundle, collection, id);
  if (!isApproved(collection, record)) {
    throw new Error(`${id} is still a draft; change the draft itself — a proposal is for what the professor has accepted`);
  }
  const why = clip(options.why, 2000);
  if (!why) throw new Error("a proposal says why (--why)");
  const changes: FieldChange[] = [];
  for (const [field, to] of Object.entries(set)) {
    if (field === idField || NEVER.has(field)) throw new Error(`${field} is not proposed: it is the professor's, or what the record is known by`);
    if (!same(record[field], to)) changes.push({ field, from: record[field] ?? null, to: to ?? null });
  }
  if (!changes.length) throw new Error(`the proposal changes nothing on ${id}`);
  const reason = held(bundle, collection, record, changes.map((change) => change.field));
  if (reason) throw new Error(reason);
  check(bundle, collection, idField, record, Object.fromEntries(changes.map((change) => [change.field, change.to])), root);

  const at = options.at ?? new Date().toISOString();
  const proposal: RecordProposal = {
    id: "RP-" + createHash("sha256").update(at + collection + id + JSON.stringify(changes)).digest("hex").slice(0, 8).toUpperCase(),
    at,
    why,
    prompted_by: clip(options.prompted_by, 1000),
    by: clip(options.by, 80),
    changes,
  };
  // The record as it will be loaded, proposal and all: a model that dropped
  // `extensions` would lose it on the next load, and a strict one would stop
  // the course loading. Neither is written.
  const kept = { ...record, extensions: { ...((record.extensions as Record_) ?? {}), proposals: [...proposalsOn(record), proposal] } };
  const loaded = (COLLECTION_SCHEMAS as Record<string, { safeParse: (value: unknown) => { success: boolean; data?: Record_ } }>)[collection]!.safeParse(kept);
  if (!loaded.success || !Array.isArray(((loaded.data?.extensions ?? {}) as Record_).proposals)) {
    throw new Error(`${collection} records do not keep a proposal; nothing was written`);
  }
  const courseId = String((bundle.course as Record_).course_id);
  const result = writeStore(root, options.store).edit(
    courseId,
    collection,
    new Map([
      [
        id,
        (node: any) => {
          const list = node.getIn(["extensions", "proposals"]);
          const items = list && Array.isArray(list.items) ? list.toJSON() : [];
          node.setIn(["extensions", "proposals"], [...items, proposal]);
        },
      ],
    ]),
  );
  return { proposal, written: result.written };
};

/** Take a proposal off its record, leaving no empty `extensions` behind. */
const removeFrom = (node: any, proposalId: string): void => {
  const list = node.getIn(["extensions", "proposals"]);
  const kept = (list && Array.isArray(list.items) ? (list.toJSON() as RecordProposal[]) : []).filter((entry) => entry.id !== proposalId);
  if (kept.length) {
    node.setIn(["extensions", "proposals"], kept);
    return;
  }
  node.deleteIn(["extensions", "proposals"]);
  const extensions = node.get("extensions");
  if (extensions && Array.isArray(extensions.items) && extensions.items.length === 0) node.delete("extensions");
};

const find = (bundle: CourseBundle, collection: string, id: string, proposalId: string) => {
  const { record, idField } = proposalTarget(bundle, collection, id);
  const proposal = proposalsOn(record).find((entry) => entry.id === proposalId);
  if (!proposal) throw new Error(`no proposal ${proposalId} on ${id}`);
  return { record, idField, proposal };
};

/** Drop a proposal: the professor's Reject, or the assistant taking its own back. */
export const dropRecordProposal = (options: {
  root: string;
  bundle: CourseBundle;
  collection: string;
  id: string;
  proposal: string;
  store?: CourseStore;
}): { written: string[] } => {
  const { root, bundle, collection, id } = options;
  find(bundle, collection, id, options.proposal);
  const courseId = String((bundle.course as Record_).course_id);
  const result = writeStore(root, options.store).edit(courseId, collection, new Map([[id, (node: any) => removeFrom(node, options.proposal)]]));
  return { written: result.written };
};

/**
 * Apply a proposal: its fields become the record's, and it is removed, in one
 * edit. Refused when it is stale — a field no longer holds what it was made
 * against — or when the course would no longer hold together. Whether a field
 * may change at all (a date of work with results, a week already taught) is
 * the caller's guard: the pane checks it as its own writes do, before this.
 */
export const applyRecordProposal = (options: {
  root: string;
  bundle: CourseBundle;
  collection: string;
  id: string;
  proposal: string;
  store?: CourseStore;
}): { changes: FieldChange[]; written: string[] } => {
  const { root, bundle, collection, id } = options;
  const { record, idField, proposal } = find(bundle, collection, id, options.proposal);
  const stale = proposal.changes.filter((change) => !same(record[change.field], change.from)).map((change) => change.field);
  if (stale.length) throw new Error(`${stale.join(", ")} changed since this was proposed; it is not applied`);
  // Results may have arrived since it was proposed.
  const reason = held(bundle, collection, record, proposal.changes.map((change) => change.field));
  if (reason) throw new Error(reason);
  const set = Object.fromEntries(proposal.changes.map((change) => [change.field, change.to]));
  check(bundle, collection, idField, record, set, root);
  const courseId = String((bundle.course as Record_).course_id);
  const result = writeStore(root, options.store).edit(
    courseId,
    collection,
    new Map([
      [
        id,
        (node: any, document: any) => {
          for (const change of proposal.changes) {
            if (change.to === null || change.to === undefined) {
              node.delete(change.field);
              continue;
            }
            const value = document.createNode(change.to);
            if (typeof change.to === "string" && change.to.includes("\n")) value.type = "BLOCK_LITERAL";
            node.set(change.field, value);
          }
          removeFrom(node, proposal.id);
        },
      ],
    ]),
  );
  return { changes: proposal.changes, written: result.written };
};
