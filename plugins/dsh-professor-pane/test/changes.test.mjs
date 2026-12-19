/**
 * POL-8 in the pane: Accept and Reject a change the assistant proposed to an
 * accepted record, through the walls Planning's own writes keep.
 * On a throwaway copy of the sample workspace.
 *
 *     node --test test/changes.test.mjs
 */

import assert from "node:assert/strict";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { proposeChange } from "@ainar/core/src/record-proposals.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";

import { acceptChange, assistantDocument, rejectChange } from "../server/assistant.js";
import { loadedRun, storeFor } from "../server/workspace.js";

const SAMPLE = fileURLToPath(new URL("../../../workspace", import.meta.url));
const RUN = "CSS-4008-2026-FALL";

const scratch = () => {
  const root = mkdtempSync(join(tmpdir(), "pane-rp-"));
  cpSync(SAMPLE, root, { recursive: true });
  const workspace = new Workspace(storeFor(root), "session");
  const propose = (collection, id, set) =>
    proposeChange({ root, bundle: loadedRun(workspace, RUN).bundle, collection, id, set, why: "test", store: workspace.store }).proposal;
  const record = (collection, field, id) => loadedRun(workspace, RUN).bundle[collection].find((entry) => entry[field] === id);
  return { root, workspace, propose, record };
};

test("Today lists a proposed change with its fields; Accept applies it, Reject leaves the record", () => {
  const { root, workspace, propose, record } = scratch();
  const accepted = propose("assessments", "ASSESSMENT-05", { title: "Final Project, revised" });
  const rejected = propose("modules", "MODULE-01", { title: "Something else" });
  const doc = assistantDocument(workspace, RUN);
  assert.equal(doc.changes.length, 2);
  const line = doc.changes.find((change) => change.id === accepted.id);
  assert.equal(line.changes[0].to, "Final Project, revised");

  const answer = acceptChange(workspace, root, RUN, { collection: "assessments", record: "ASSESSMENT-05", proposal: accepted.id });
  assert.equal(answer.error, undefined);
  assert.equal(record("assessments", "assessment_id", "ASSESSMENT-05").title, "Final Project, revised");

  const before = record("modules", "module_id", "MODULE-01").title;
  assert.equal(rejectChange(workspace, root, RUN, { collection: "modules", record: "MODULE-01", proposal: rejected.id }).error, undefined);
  assert.equal(record("modules", "module_id", "MODULE-01").title, before);
  assert.equal(assistantDocument(workspace, RUN).changes.length, 0);
});

test("a proposal is not a way round Planning: work with results keeps its dates", () => {
  const { root, workspace, propose, record } = scratch();
  const was = record("assessments", "assessment_id", "ASSESSMENT-01").due_at;
  const moved = propose("assessments", "ASSESSMENT-01", { due_at: "2026-09-30T23:59:00+05:00" });
  const answer = acceptChange(workspace, root, RUN, { collection: "assessments", record: "ASSESSMENT-01", proposal: moved.id });
  assert.match(answer.error, /already has results/);
  assert.equal(record("assessments", "assessment_id", "ASSESSMENT-01").due_at, was);
  assert.match(acceptChange(workspace, root, RUN, { collection: "assessments", record: "ASSESSMENT-01", proposal: "RP-00000000" }).error, /no longer there/);
});
