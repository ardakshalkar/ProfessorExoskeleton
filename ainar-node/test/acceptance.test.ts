/**
 * EVA-1: what became of each draft, derived — never recorded at a moment of
 * acceptance, because there is none (approval.ts).
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acceptancePayload, draftDigest, draftOutcomes, noteDrafts, seenDrafts } from "../src/acceptance.ts";
import type { CourseBundle } from "../src/bundle.ts";
import { rebuilt } from "../src/records-write.ts";

const origin = (at = "2026-12-01T10:00:00+05:00") => ({
  produced_by: "/design-assessment",
  workflow_version: "2026.11.1",
  model_id: "some-model",
  input_refs: ["OUTCOME-1"],
  created_at: at,
});

const assessment = (extra: Record<string, unknown> = {}) => ({
  assessment_id: "ASSESSMENT-HW-01",
  course_version_id: "CSS-9001-2026-FALL",
  title: "HW1",
  type: "assignment",
  weight: 0.1,
  provenance: origin(),
  approval: "draft",
  ...extra,
});

const bundleOf = (parts: Record<string, unknown[]>): CourseBundle =>
  ({ course: { course_id: "CSS-9001", title: "Test" }, ...parts }) as unknown as CourseBundle;

const ledger = () => mkdtempSync(join(tmpdir(), "ainar-drafts-"));

const outcomeOf = (bundle: CourseBundle, base: string, id = "ASSESSMENT-HW-01") =>
  draftOutcomes(bundle, seenDrafts("CSS-9001", base)).find((o) => o.id === id)?.outcome;

test("a draft still waiting is pending, and is noted once", () => {
  const base = ledger();
  const bundle = bundleOf({ assessments: [assessment()] });
  assert.equal(noteDrafts(bundle, base), 1);
  assert.equal(noteDrafts(bundle, base), 0, "the same draft was noted twice");
  assert.equal(outcomeOf(bundle, base), "pending");
});

test("accepted as drafted is unchanged; accepted after an edit is edited", () => {
  const base = ledger();
  noteDrafts(bundleOf({ assessments: [assessment()] }), base);
  // Accepting changes only the word, and that is not content.
  assert.equal(outcomeOf(bundleOf({ assessments: [assessment({ approval: undefined })] }), base), "unchanged");
  assert.equal(
    outcomeOf(bundleOf({ assessments: [assessment({ approval: "approved", weight: 0.15 })] }), base),
    "edited",
  );
});

test("an edit made while it was still a draft counts, because the first sighting is kept", () => {
  const base = ledger();
  noteDrafts(bundleOf({ assessments: [assessment()] }), base);
  noteDrafts(bundleOf({ assessments: [assessment({ title: "HW1, reworded" })] }), base);
  assert.equal(outcomeOf(bundleOf({ assessments: [assessment({ approval: undefined, title: "HW1, reworded" })] }), base), "edited");
});

test("accepted but never seen as a draft is accepted, not unchanged", () => {
  assert.equal(outcomeOf(bundleOf({ assessments: [assessment({ approval: undefined })] }), ledger()), "accepted");
});

test("a noted draft that is gone was rejected; one drafted again is a new draft", () => {
  const base = ledger();
  noteDrafts(bundleOf({ assessments: [assessment()] }), base);
  assert.equal(outcomeOf(bundleOf({ assessments: [] }), base), "rejected");
  const again = bundleOf({ assessments: [assessment({ provenance: origin("2026-12-05T10:00:00+05:00") })] });
  assert.equal(outcomeOf(again, base), "pending", "a redraft was counted as a rejection");
});

test("a record with no provenance is the professor's own and is not counted", () => {
  const { provenance: _none, ...typed } = assessment({ approval: undefined });
  assert.deepEqual(draftOutcomes(bundleOf({ assessments: [typed] })), []);
});

test("an evaluation answers for itself: the decided score against the suggested one", () => {
  const evaluation = (id: string, status: string, decided?: number) => ({
    evaluation_id: id,
    status,
    ai_suggestion: { score: 3, provenance: { produced_by: "/grade-batch" } },
    ...(decided === undefined ? {} : { professor_decision: { score: decided } }),
  });
  const outcomes = draftOutcomes(
    bundleOf({
      evaluations: [
        evaluation("EVAL-1", "suggested"),
        evaluation("EVAL-2", "approved", 3),
        evaluation("EVAL-3", "overridden", 2),
        { evaluation_id: "EVAL-4", status: "approved", professor_decision: { score: 1 } },
      ],
    }),
  );
  assert.deepEqual(
    outcomes.map((o) => [o.id, o.outcome, o.produced_by]),
    [
      ["EVAL-1", "pending", "/grade-batch"],
      ["EVAL-2", "unchanged", "/grade-batch"],
      ["EVAL-3", "edited", "/grade-batch"],
    ],
  );
});

test("the digest ignores key order, the accept and the origin", () => {
  const a = { b: 1, a: { y: 2, x: 1 }, approval: "draft", provenance: origin() };
  const b = { a: { x: 1, y: 2 }, b: 1 };
  assert.equal(draftDigest("assessments", a), draftDigest("assessments", b));
});

test("the ledger is one JSON line per draft, outside the course", () => {
  const base = ledger();
  noteDrafts(bundleOf({ assessments: [assessment()] }), base);
  const [line] = readFileSync(join(base, "CSS-9001.jsonl"), "utf-8").trim().split("\n");
  const entry = JSON.parse(line!);
  assert.equal(entry.collection, "assessments");
  assert.equal(entry.provenance.produced_by, "/design-assessment");
});

test("a ledger that cannot be written costs the count, not the load", () => {
  const file = join(ledger(), "a-file");
  writeFileSync(file, "");
  const blocked = join(file, "drafts"); // a folder under a file cannot be made
  assert.equal(noteDrafts(bundleOf({ assessments: [assessment()] }), blocked), 0);
});

test("a grade taken with Accept all is counted apart, and kept out of the rate", () => {
  const evaluation = (id: string, decided: number, via: string) => ({
    evaluation_id: id,
    status: decided === 3 ? "approved" : "overridden",
    ai_suggestion: { score: 3, provenance: { produced_by: "/grade-batch" } },
    professor_decision: { score: decided },
    extensions: { decided_via: via },
  });
  const [row] = acceptancePayload(
    bundleOf({
      evaluations: [
        evaluation("EVAL-1", 3, "all"),
        evaluation("EVAL-2", 3, "all"),
        evaluation("EVAL-3", 3, "one"),
        evaluation("EVAL-4", 2, "one"),
      ],
    }),
  ).per_skill;
  assert.equal(row!.unchanged, 3);
  assert.equal(row!.unchanged_in_bulk, 2);
  assert.equal(row!.edited, 1);
  assert.equal(row!.unchanged_rate, 0.5, "bulk accepts were counted as agreement");
});

test("a group's accept is bulk too, edited or not", () => {
  const evaluation = (id: string, decided: number, via: string) => ({
    evaluation_id: id,
    status: decided === 3 ? "approved" : "overridden",
    ai_suggestion: { score: 3, provenance: { produced_by: "/grade-batch" } },
    professor_decision: { score: decided },
    extensions: { decided_via: via },
  });
  const [row] = acceptancePayload(
    bundleOf({ evaluations: [evaluation("E1", 3, "group"), evaluation("E2", 1, "group"), evaluation("E3", 3, "one")] }),
  ).per_skill;
  assert.deepEqual([row!.unchanged_in_bulk, row!.edited_in_bulk, row!.unchanged_rate], [1, 1, 1]);
  assert.equal(row!.spot_rate, null);
});

test("the spot check's rate reads the first mark, even when it was changed after the reveal (EVA-7)", () => {
  const evaluation = (id: string, decided: number, extensions: Record<string, unknown>) => ({
    evaluation_id: id,
    status: "approved",
    ai_suggestion: { score: 3, provenance: { produced_by: "/grade-batch" } },
    professor_decision: { score: decided },
    extensions,
  });
  const [row] = acceptancePayload(
    bundleOf({
      evaluations: [
        evaluation("E1", 3, { decided_via: "sample" }),
        evaluation("E2", 3, { decided_via: "one", history: [{ score: 1, via: "sample" }] }),
        evaluation("E3", 3, { decided_via: "all" }),
      ],
    }),
  ).per_skill;
  assert.deepEqual([row!.spot_checked, row!.spot_agreed, row!.spot_rate], [2, 1, 0.5]);
});

test("with every grade taken in bulk there is no rate to give", () => {
  const [row] = acceptancePayload(
    bundleOf({
      evaluations: [
        {
          evaluation_id: "EVAL-1",
          status: "approved",
          ai_suggestion: { score: 3, provenance: { produced_by: "/grade-batch" } },
          professor_decision: { score: 3 },
          extensions: { decided_via: "all" },
        },
      ],
    }),
  ).per_skill;
  assert.equal(row!.unchanged_rate, null);
});

test("a material rebuilt with no origin of its own, then accepted, is unchanged (PRV-3 with EVA-1)", () => {
  const base = ledger();
  const drafted = {
    document_id: "DOC-1",
    title: "Lecture 1",
    storage_key: "courses/CSS-9001/materials/DOC-1.pptx",
    mime_type: "application/pdf",
    checksum: "sha256:aaa",
    size_bytes: 10,
    created_at: "2026-12-01T10:00:00+05:00",
    approval: "draft",
    generated_by: origin(),
  };
  noteDrafts(bundleOf({ documents: [drafted] }), base);
  // Built again: a new file, a new stamp, and no provenance of its own.
  const { generated_by: _none, ...again } = { ...drafted, checksum: "sha256:bbb", size_bytes: 11, created_at: "2026-12-02T10:00:00+05:00" };
  const kept = rebuilt(drafted, again);
  const { approval: _draft, ...accepted } = kept;
  assert.equal(outcomeOf(bundleOf({ documents: [accepted] }), base, "DOC-1"), "unchanged");
});
