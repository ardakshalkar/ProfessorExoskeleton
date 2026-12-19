/**
 * POL-8: a change proposed beside an accepted record, never on top of it.
 *
 *     node --experimental-strip-types --test test/record-proposals.test.ts
 */

import { strict as assert } from "node:assert";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { approvedView } from "../src/approval.ts";
import { applyRecordProposal, dropRecordProposal, proposalsIn, proposeChange } from "../src/record-proposals.ts";
import { YamlCourseStore } from "../src/store/course.ts";
import { Workspace } from "../src/workspace.ts";

const ROOT = fileURLToPath(new URL("../../workspace", import.meta.url));
const RUN = "CSS-4008-2026-FALL";

const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "rp-"));
  cpSync(ROOT, dir, { recursive: true });
  return { dir, load: () => new Workspace(dir, "flag").findRun(RUN) };
};

const item = (bundle: any, id: string) => bundle.items.find((entry: any) => entry.item_id === id);
const assessment = (bundle: any, id: string) => bundle.assessments.find((entry: any) => entry.assessment_id === id);

test("a proposal is kept on the accepted record, which stays as it was, and never reaches a student", () => {
  const { dir, load } = scratch();
  const before = item(load(), "ITEM-01-01").prompt;
  const next = before.replace("Which problem formulation fits?", "Which problem formulation fits best?");
  const { proposal } = proposeChange({
    root: dir,
    bundle: load(),
    collection: "items",
    id: "ITEM-01-01",
    set: { prompt: next },
    why: "Two options are defensible as written; 'best' makes the key the only answer.",
    prompted_by: "Half the class chose option C",
    by: "test-model",
  });
  assert.match(proposal.id, /^RP-[0-9A-F]{8}$/);
  const after = load();
  assert.equal(item(after, "ITEM-01-01").prompt, before, "the accepted text is untouched");
  const [line] = proposalsIn(after);
  assert.equal(line!.record, "ITEM-01-01");
  assert.deepEqual(line!.proposal.changes, [{ field: "prompt", from: before, to: next }]);
  assert.deepEqual(line!.stale, []);
  assert.equal(proposalsIn(approvedView(after)).length, 0, "what students see carries no proposal");
  assert.ok(!JSON.stringify(approvedView(after)).includes("fits best"));
});

test("accepting applies the fields and removes the proposal in one edit; a stale one is not applied", () => {
  const { dir, load } = scratch();
  const description = "Train two models on the teaching dataset.\nDiagnose overfitting, and defend the procedure.";
  const { proposal } = proposeChange({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", set: { description, title: "Evaluation, revised" }, why: "Clearer steps." });
  const { changes } = applyRecordProposal({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", proposal: proposal.id });
  assert.equal(changes.length, 2);
  const after = assessment(load(), "ASSESSMENT-05");
  assert.equal(after.description, description);
  assert.equal(after.title, "Evaluation, revised");
  assert.equal(proposalsIn(load()).length, 0);

  // Proposed against one title; the professor changed it by hand since.
  const second = proposeChange({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", set: { title: "Evaluation (v3)" }, why: "Shorter." }).proposal;
  new YamlCourseStore(dir).setFields("CSS-4008", "assessments", new Map([["ASSESSMENT-05", { title: "Their own title" }]]));
  assert.deepEqual(proposalsIn(load())[0]!.stale, ["title"]);
  assert.throws(() => applyRecordProposal({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", proposal: second.id }), /changed since/);
  assert.equal(assessment(load(), "ASSESSMENT-05").title, "Their own title");
  dropRecordProposal({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", proposal: second.id });
  assert.equal(proposalsIn(load()).length, 0);
});

test("a proposal is refused on a draft, on the professor's fields, when it changes nothing, and when it would not hold", () => {
  const { dir, load } = scratch();
  const propose = (set: Record<string, unknown>, id = "ASSESSMENT-05", collection = "assessments") =>
    proposeChange({ root: dir, bundle: load(), collection, id, set, why: "because" });
  assert.throws(() => propose({ approval: "approved" }), /not proposed/);
  assert.throws(() => propose({ assessment_id: "ASSESSMENT-99" }), /not proposed/);
  assert.throws(() => propose({ title: assessment(load(), "ASSESSMENT-05").title }), /changes nothing/);
  assert.throws(() => propose({ title: null }), /would not be valid/);
  assert.throws(() => propose({ module_id: "MODULE-99" }), /would not hold together/);
  assert.throws(() => propose({ title: "x" }, "ITEM-01-01", "submissions"), /not something a change is proposed to/);
  assert.throws(() => proposeChange({ root: dir, bundle: load(), collection: "assessments", id: "ASSESSMENT-05", set: { title: "x" }, why: " " }), /says why/);

  new YamlCourseStore(dir).setFields("CSS-4008", "assessments", new Map([["ASSESSMENT-05", { approval: "draft" }]]));
  assert.throws(() => propose({ title: "x" }), /still a draft/);
  assert.equal(proposalsIn(load()).length, 0, "a refused proposal writes nothing");
});

test("the professor's own topics and outcomes take proposals too (decided 2026-12-19), and the file keeps its comments", () => {
  const { dir, load } = scratch();
  const file = join(dir, "courses", "CSS-4008", "modules.yaml");
  const comments = (readFileSync(file, "utf-8").match(/^\s*#.*$/gm) ?? []).length;
  const { proposal } = proposeChange({ root: dir, bundle: load(), collection: "modules", id: "MODULE-01", set: { title: "What AI Is, and Is Not" }, why: "House style." });
  applyRecordProposal({ root: dir, bundle: load(), collection: "modules", id: "MODULE-01", proposal: proposal.id });
  assert.equal(load().modules.find((entry: any) => entry.module_id === "MODULE-01").title, "What AI Is, and Is Not");
  assert.equal((readFileSync(file, "utf-8").match(/^\s*#.*$/gm) ?? []).length, comments);
  assert.ok(!readFileSync(file, "utf-8").includes("proposals"), "no empty proposals list is left behind");
});

test("weights, a topic's week, and what marks were judged against are not proposed here", () => {
  const { dir, load } = scratch();
  const propose = (collection: string, id: string, set: Record<string, unknown>) =>
    proposeChange({ root: dir, bundle: load(), collection, id, set, why: "because" });
  assert.throws(() => propose("assessments", "ASSESSMENT-05", { weight: 0.3 }), /grading propose/);
  assert.throws(() => propose("modules", "MODULE-01", { week: 3 }), /Planning/);
  // ASSESSMENT-01 has results: its key and points stay; its wording does not.
  assert.throws(() => propose("items", "ITEM-01-01", { maximum_score: 25 }), /already has results/);
  assert.throws(() => propose("assessments", "ASSESSMENT-01", { maximum_score: 50 }), /already has results/);
  assert.match(propose("items", "ITEM-01-01", { prompt: "Reworded." }).proposal.id, /^RP-/);
});

test("every collection that takes a proposal keeps it through a reload, and the course still validates", async () => {
  const { validate } = await import("../src/validate.ts");
  const { COLLECTION_ID_FIELDS } = await import("../src/collections.ts");
  const { PROPOSABLE } = await import("../src/record-proposals.ts");
  const { dir, load } = scratch();
  const errors = validate(load(), { root: dir }).errors.length;
  const tried: string[] = [];
  for (const collection of PROPOSABLE) {
    const field = COLLECTION_ID_FIELDS[collection] as string;
    const record = (load() as any)[collection]?.find((entry: any) => typeof entry.title === "string" || typeof entry.description === "string");
    if (!record) continue;
    const key = typeof record.description === "string" ? "description" : "title";
    try {
      proposeChange({ root: dir, bundle: load(), collection, id: record[field], set: { [key]: `${record[key]} (proposed)` }, why: "round trip" });
    } catch (error) {
      // A record read from outside the course folder (shared capabilities) is refused whole.
      assert.match(String((error as Error).message), /Nothing was written/);
      continue;
    }
    assert.ok(proposalsIn(load()).some((line) => line.collection === collection && line.record === record[field]), `${collection} keeps its proposal`);
    tried.push(collection);
  }
  assert.ok(tried.length >= 6, `tried ${tried.join(", ")}`);
  assert.equal(validate(load(), { root: dir }).errors.length, errors, "proposals add no error");
});
