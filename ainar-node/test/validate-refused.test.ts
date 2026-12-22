/**
 * A record the model refuses is left out of the bundle, so the checks never
 * see it. `ainar validate` once reported only the checks, and said
 * "0 error(s)" over an assessment that had silently vanished.
 *
 *     node --experimental-strip-types --test test/validate-refused.test.ts
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { YamlCourseStore } from "../src/store/course.ts";
import { MirroredCourseStore } from "../src/store/mirror.ts";
import { TOOLS } from "../src/tools/index.ts";
import { Workspace } from "../src/workspace.ts";

const COURSE = "CSS-4008";

/** The example course with one assessment whose weight is a word. */
const broken = (): string => {
  const root = mkdtempSync(join(tmpdir(), "ainar-refused-"));
  cpSync(resolve(process.cwd(), "..", "workspace"), root, {
    recursive: true,
    filter: (path) => !/[\\/](golden|node_modules|\.git|dist|output)([\\/]|$)/.test(path),
  });
  writeFileSync(
    join(root, "courses", COURSE, "assessments", "refused.yaml"),
    `assessments:
  - assessment_id: ASSESSMENT-REFUSED
    approval: draft
    course_version_id: CSS-4008-2026-FALL
    title: Refused
    type: exam
    maximum_score: 100
    weight: TODO
`,
  );
  return root;
};

const ainar = (root: string, ...args: string[]) => {
  const run = spawnSync(
    process.execPath,
    ["--experimental-strip-types", resolve(process.cwd(), "bin", "ainar.ts"), ...args, "--root", root],
    { encoding: "utf-8" },
  );
  return { status: run.status, output: run.stdout + run.stderr };
};

test("validate reports a record the loader refused, and fails", () => {
  const { status, output } = ainar(broken(), "validate", COURSE);
  assert.match(output, /schema\.invalid/);
  assert.match(output, /refused\.yaml/);
  assert.notEqual(status, 0);
});

test("export stops at one, rather than writing a course with a record missing", () => {
  const root = broken();
  const { status, output } = ainar(root, "export", COURSE, "--out", join(root, "dist"));
  assert.match(output, /CSS-4008: not exported/);
  assert.notEqual(status, 0);
});

test("the course tools count it", () => {
  const workspace = new Workspace(broken());
  const call = (name: string, args: object) => TOOLS.find((tool) => tool.name === name)!.handler(workspace, args as never) as any;
  const { errors } = call("validate_course", { course_id: COURSE });
  assert.ok(errors.some((issue: any) => issue.code === "schema.invalid"), JSON.stringify(errors));
  const listed = call("list_courses", {}).courses.find((course: any) => course.course_id === COURSE);
  assert.equal(listed.errors, errors.length);
});

test("the mirror does not send the course: the send deletes rows the bundle lacks", async () => {
  const sent: string[] = [];
  const replica = { label: "the recorder", replicate: async (courseId: string) => void sent.push(courseId) };
  const store = new MirroredCourseStore(new YamlCourseStore(broken()), replica);
  await store.catchUp();
  assert.ok(!sent.includes(COURSE));
  assert.equal(store.replicated.get(COURSE)?.ok, false);
  assert.match(store.replicated.get(COURSE)!.message, /was not mirrored/);
});
