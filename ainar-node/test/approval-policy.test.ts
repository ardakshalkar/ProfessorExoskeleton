/**
 * POL-4 and POL-10 (E46): an agent's record says whether it was accepted, and
 * what the harness derives from accepted decisions is accepted as written.
 */

import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { test } from "node:test";

import { draftOutcomes } from "../src/acceptance.ts";
import { approvedView, drafts, isApproved, unmarked, UNMARKED_SINCE } from "../src/approval.ts";
import { discoverCourses, loadCourse } from "../src/loader.ts";
import { validate } from "../src/validate.ts";

const ROOT = resolve(process.cwd(), "..", "workspace");
const sample = () => {
  const dir = discoverCourses(ROOT).find((path) => path.endsWith("CSS-4008"))!;
  return loadCourse(dir, ROOT).bundle! as any;
};

const NEW = `${UNMARKED_SINCE}T10:00:00+05:00`;
const OLD = "2026-09-01T10:00:00+05:00";

const doc = (id: string, extra: Record<string, unknown> = {}) => ({
  document_id: id,
  title: `Deck ${id}`,
  storage_key: `courses/CSS-4008/materials/${id}.pptx`,
  mime_type: "application/pdf",
  ...extra,
});

const unmarkedIssues = (bundle: any) => {
  const issues = validate(bundle);
  return {
    errors: issues.errors.filter((i) => i.code === "approval.unmarked").map((i) => i.location),
    warnings: issues.warnings.filter((i) => i.code === "approval.unmarked").map((i) => i.location),
  };
};

test("an agent's record made since the rule, with no approval, is a draft and an error", () => {
  const record = doc("DOC-NEW", { generated_by: { produced_by: "/make-materials", created_at: NEW } });
  assert.equal(unmarked("documents", record), "new");
  assert.equal(isApproved("documents", record), false, "a forgotten field published the draft");

  const bundle = sample();
  bundle.documents.push(record);
  assert.ok(unmarkedIssues(bundle).errors.includes("DOC-NEW"));
  assert.ok(drafts(bundle).some((d) => d.id === "DOC-NEW"));
  assert.ok(!(approvedView(bundle).documents as any[]).some((d) => d.document_id === "DOC-NEW"));
});

test("one made before the rule still reads as accepted, with a warning naming it", () => {
  const record = doc("DOC-OLD", { generated_by: { produced_by: "make-materials-skill", created_at: OLD } });
  assert.equal(unmarked("documents", record), "old");
  assert.equal(isApproved("documents", record), true);
  const bundle = sample();
  bundle.documents.push(record);
  const found = unmarkedIssues(bundle);
  assert.ok(found.warnings.includes("DOC-OLD"));
  assert.ok(!found.errors.includes("DOC-OLD"));
});

test("an undated one is treated as old: the rule cannot tell when it was made", () => {
  assert.equal(unmarked("documents", doc("DOC-X", { generated_by: { produced_by: "agent" } })), "old");
});

test("marked records, the professor's own, and status-kept collections are untouched", () => {
  const origin = { produced_by: "/make-materials", created_at: NEW };
  assert.equal(unmarked("documents", doc("A", { generated_by: origin, approval: "draft" })), null);
  assert.equal(unmarked("documents", doc("B", { generated_by: origin, approval: "approved" })), null);
  assert.equal(isApproved("documents", doc("B", { generated_by: origin, approval: "approved" })), true);
  assert.equal(unmarked("documents", doc("C")), null, "a typed record has no provenance and is the professor's");
  assert.equal(isApproved("documents", doc("C")), true);
  assert.equal(unmarked("evaluations", { status: "suggested", ai_suggestion: { provenance: origin } }), null);
});

test("derived records are accepted as written, even marked draft (POL-10)", () => {
  const derived = {
    evidence_id: "EVIDENCE-1",
    provenance: { produced_by: "evidence-extractor", created_at: NEW },
  };
  assert.equal(isApproved("evidence", derived), true);
  assert.equal(isApproved("evidence", { ...derived, approval: "draft" }), true);
  assert.equal(unmarked("evidence", derived), null);

  // Evidence an agent inferred is a judgement, and stays a draft until accepted.
  const inferred = { evidence_id: "EVIDENCE-2", provenance: { produced_by: "/find-gaps", created_at: NEW } };
  assert.equal(isApproved("evidence", inferred), false);
});

test("derived records are not counted as anybody's accepted draft", () => {
  const bundle = { course: { course_id: "CSS-9001" }, evidence: [{ evidence_id: "E-1", provenance: { produced_by: "evidence-extractor" } }] } as any;
  assert.deepEqual(draftOutcomes(bundle), []);
});

test("the sample course raises no unmarked error", () => {
  assert.deepEqual(unmarkedIssues(sample()).errors, []);
});
