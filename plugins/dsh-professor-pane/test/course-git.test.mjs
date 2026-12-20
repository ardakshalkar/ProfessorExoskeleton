/**
 * POL-11: the harness commits the course's git — each turn of the assistant's
 * as one commit, the professor's presses apart, never `git add -A`.
 * A throwaway repository; nothing else is touched.
 *
 *     node --test test/course-git.test.mjs
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { aroundOwn, aroundPress, createCourseGit, notePaneWrite, revertCommit, turnRunningIn } from "../server/course-git.js";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf-8" }).trim();
/** `git status --porcelain`, its leading spaces kept: they say "not staged". */
const status = (root) => execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf-8" });

const course = () => {
  const root = mkdtempSync(join(tmpdir(), "course-git-"));
  git(root, "init", "-q");
  git(root, "config", "user.name", "Professor");
  git(root, "config", "user.email", "prof@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  mkdirSync(join(root, "courses", "C1"), { recursive: true });
  mkdirSync(join(root, "work"), { recursive: true });
  writeFileSync(join(root, "courses", "C1", "assessments.yaml"), "assessments: []\n");
  writeFileSync(join(root, "courses", "C1", "modules.yaml"), "modules: []\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "start");
  const commits = [];
  const gitFor = createCourseGit({ rootOf: (id) => (id === "S1" || id === "S2" ? root : null), titleOf: () => "Week 6", onCommit: (made) => commits.push(made) });
  const write = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const files = (ref = "HEAD") => git(root, "show", "--name-only", "--format=", ref).split("\n").filter(Boolean).sort();
  return { root, gitFor, commits, write, files, message: (ref = "HEAD") => git(root, "log", "-1", "--format=%an|%B", ref) };
};

test("a turn's changes under courses/ are one commit of the assistant's; what was dirty before and the backups stay out", async () => {
  const t = course();
  t.write("courses/C1/modules.yaml", "modules: [professor-was-editing]\n"); // dirty before the turn, untouched by it
  t.write("work/notes.txt", "outside courses\n");
  git(t.root, "add", "work/notes.txt"); // staged by the professor: not ours to commit
  await t.gitFor.turnStart("S1");
  t.write("courses/C1/assessments.yaml", "assessments: [draft]\n");
  t.write("courses/C1/assessments/HW-1/items.yaml", "items: []\n");
  t.write("courses/C1/backups/old.yaml", "x\n");
  t.write("courses/C1/items.yaml.tmp", "x\n");
  const made = await t.gitFor.turnEnd("S1");
  assert.equal(made.ok, true);
  assert.deepEqual(t.files(), ["courses/C1/assessments.yaml", "courses/C1/assessments/HW-1/items.yaml"]);
  const [author, ...body] = t.message().split("|");
  assert.equal(author, "AINAR assistant");
  assert.match(body.join("|"), /^Assistant in «Week 6»: 2 files in C1/);
  assert.match(body.join("|"), /Ainar-Commit: assistant\nAinar-Session: S1/);
  const now = status(t.root);
  assert.match(now, / M courses\/C1\/modules.yaml/, "the professor's own edit is still theirs, uncommitted");
  assert.match(now, /A  work\/notes.txt/, "what they staged stays staged");
  assert.match(now, /\?\? courses\/C1\/backups\//);
  assert.deepEqual(t.commits[0].courses, ["C1"]);
  assert.equal(t.commits[0].sessionId, "S1");

  // A turn that changed nothing makes no commit.
  await t.gitFor.turnStart("S1");
  assert.equal(await t.gitFor.turnEnd("S1"), null);
});

test("the professor's presses are their own commit, before the assistant's, and on the timer when no turn runs", async () => {
  const t = course();
  await t.gitFor.turnStart("S1");
  t.write("courses/C1/assessments.yaml", "assessments: [assistant]\n");
  t.write("courses/C1/modules.yaml", "modules: [pressed]\n");
  notePaneWrite(t.root, [join(t.root, "courses", "C1", "modules.yaml")]);
  await t.gitFor.turnEnd("S1");
  assert.deepEqual(t.files("HEAD"), ["courses/C1/assessments.yaml"]);
  assert.deepEqual(t.files("HEAD~1"), ["courses/C1/modules.yaml"]);
  assert.match(t.message("HEAD~1"), /^Professor\|Professor \(pane\): 1 file in C1[\s\S]*Ainar-Commit: professor/);

  // A CLI command spawned on a press, with no turn running: the timer commits it.
  await aroundPress(t.root, async () => t.write("courses/C1/modules.yaml", "modules: [synced]\n"));
  t.write("courses/C1/assessments.yaml", "assessments: [hand edit, not the pane]\n");
  await t.gitFor.tick();
  assert.deepEqual(t.files(), ["courses/C1/modules.yaml"]);
  assert.match(status(t.root), / M courses\/C1\/assessments.yaml/, "a hand edit outside the pane is left for the professor");
});

test("Undo reverts the assistant's commit, and only one the harness made for the assistant", async () => {
  const t = course();
  await t.gitFor.turnStart("S1");
  t.write("courses/C1/assessments.yaml", "assessments: [wrong]\n");
  const made = await t.gitFor.turnEnd("S1");
  const undone = await revertCommit(t.root, made.commit);
  assert.equal(undone.ok, true, undone.output);
  assert.equal(git(t.root, "show", "HEAD:courses/C1/assessments.yaml"), "assessments: []");

  const start = git(t.root, "rev-list", "--max-parents=0", "HEAD");
  assert.equal((await revertCommit(t.root, start)).ok, false, "the professor's own commit is not the assistant's to revert");
  assert.equal((await revertCommit(t.root, "HEAD")).ok, false, "a full id, never a name");
});

test("a workspace inside another repository is not committed: the sample course is the code's", async () => {
  const outer = mkdtempSync(join(tmpdir(), "outer-git-"));
  git(outer, "init", "-q");
  const root = join(outer, "workspace");
  mkdirSync(join(root, "courses", "C1"), { recursive: true });
  const gitFor = createCourseGit({ rootOf: () => root });
  await gitFor.turnStart("S1");
  writeFileSync(join(root, "courses", "C1", "modules.yaml"), "modules: []\n");
  assert.equal(await gitFor.turnEnd("S1"), null);
  assert.equal(git(outer, "rev-list", "--all").length, 0, "nothing was committed");
});

test("POL-12: the harness's own sync is the assistant's commit; a file the professor had not committed is left to them", async () => {
  const t = course();
  t.write("courses/C1/modules.yaml", "modules: [professor-was-editing]\n");
  const own = await aroundOwn(
    t.root,
    async () => {
      t.write("courses/C1/enrollments.yaml", "enrollments: [new]\n");
      t.write("courses/C1/modules.yaml", "modules: [professor-was-editing, and-the-sync]\n");
      return { ok: true };
    },
    { message: "Assistant: the class list from Canvas", trailer: "roster-sync" },
  );
  assert.equal(own.result.ok, true);
  assert.deepEqual(own.paths, ["courses/C1/enrollments.yaml"]);
  assert.deepEqual(own.held, ["courses/C1/modules.yaml"]);
  assert.deepEqual(t.files(), ["courses/C1/enrollments.yaml"]);
  const [author, ...body] = t.message().split("|");
  assert.equal(author, "AINAR assistant");
  assert.match(body.join("|"), /Ainar-Commit: roster-sync/);
  assert.match(status(t.root), / M courses\/C1\/modules.yaml/);
  // Not one "Revert" takes back with git: its Undo is `roster unadd`.
  assert.equal((await revertCommit(t.root, own.commit)).ok, false);

  // A sync that changed only the professor's dirty file commits nothing.
  const none = await aroundOwn(
    t.root,
    async () => {
      t.write("courses/C1/modules.yaml", "modules: [again]\n");
      return { ok: true };
    },
    { message: "x", trailer: "roster-sync" },
  );
  assert.equal(none.commit, null);
});

test("POL-12: a running turn is known to the schedule, and stops counting once it ends", async () => {
  const t = course();
  assert.equal(turnRunningIn(t.root), false);
  await t.gitFor.turnStart("S1");
  assert.equal(turnRunningIn(t.root), true);
  assert.equal(turnRunningIn(t.root, Date.now() + 3 * 3_600_000), false);
  await t.gitFor.turnEnd("S1");
  assert.equal(turnRunningIn(t.root), false);
});
