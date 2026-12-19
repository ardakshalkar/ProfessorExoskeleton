/**
 * POL-5: the professor's word from chat (src/word.ts).
 *
 *     node --experimental-strip-types --test test/word.test.ts
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const { ainarHome } = await import("../src/press.ts");
// The press and words folders may move only within ~/.ainar (POL-2), so the test's are there.
mkdirSync(ainarHome(), { recursive: true });
const SCRATCH = mkdtempSync(join(ainarHome(), "test-word-"));
process.env.AINAR_PRESS_DIR = join(SCRATCH, "press");
process.env.AINAR_WORDS_DIR = join(SCRATCH, "words");
process.on("exit", () => rmSync(SCRATCH, { recursive: true, force: true }));

const { covers, currentGrant, grantFor, grantFromMessage, readWord, recordIndex, revokeGrant } = await import("../src/word.ts");
const { actionById, mayRun } = await import("../src/policy.ts");

const INDEX = recordIndex([
  { assessment_id: "ASSESSMENT-03", title: "Homework 3: Pandas" },
  { assessment_id: "ASSESSMENT-04", title: "Quiz 1" },
  { assessment_id: "ASSESSMENT-07", title: "Midterm 1" },
  { assessment_id: "ASSESSMENT-08", title: "Midterm 1 retake" },
  { assessment_id: "ASSESSMENT-09", title: "Final project report" },
]);
const RUN = "CSS-4007-2026-FALL";
const ROOT = resolve("/courses/ai");

const ids = (text: string) => readWord(text, INDEX).map((order) => [order.id, order.subs.join("+"), order.records.join("+")].join(" ").trim());

test("an order names its action, the one it chooses and its records", () => {
  assert.deepEqual(ids("Опубликуй HW3 в Canvas"), ["publish canvas ASSESSMENT-03"]);
  assert.deepEqual(ids("опубликуйте страницу курса"), ["publish page"]);
  assert.deepEqual(ids("Отправь оценки по квизу 1 в Canvas."), ["lms.push  ASSESSMENT-04"]);
  assert.deepEqual(ids("publish the homework repo for ASSESSMENT-03"), ["publish homework ASSESSMENT-03", "homework.publish  ASSESSMENT-03"]);
  assert.deepEqual(ids("Разошли студентам отчёты по Final project report"), ["lms.send_reports  ASSESSMENT-09"]);
  assert.deepEqual(ids("синхронизируй"), ["sync.run"]);
  assert.deepEqual(ids("отправь задание 3 в Canvas"), ["lms.assignment_push  ASSESSMENT-03"]);
});

test("nothing is granted for a question, a condition, a negation or a statement", () => {
  for (const text of [
    "опубликовать HW3?",
    "Можно опубликовать HW3 в Canvas",
    "should I publish the page",
    "Если всё ок, опубликуй HW3 в Canvas",
    "publish the page once the rubric is in",
    "не публикуй страницу",
    "don't publish the page",
    "Лекция 5 готова",
    "HW3 принимаю",
    "отправь мне отчёт о том, что сделал",
  ]) {
    assert.deepEqual(ids(text), [], text);
  }
});

test("a paste, a quote, a question anywhere or a long letter grants nothing", () => {
  for (const text of [
    "Отправьте, пожалуйста, оценки по квизу 1 в Canvas. Что ответить?",
    "> Опубликуйте страницу курса\nстудент пишет вот так",
    "Студент просит: «отправьте оценки по HW3 в Canvas»",
    'He wrote "publish the page now"',
    "Опубликуй страницу курса.\n\nПотом посмотрим остальное.",
    "Опубликуй страницу курса. " + "Подробности ниже. ".repeat(30),
  ]) {
    assert.deepEqual(ids(text), [], text);
  }
});

test("sending marks for an assignment is not sending the assignment", () => {
  assert.deepEqual(ids("Отправь оценки за задание 3 в Canvas"), ["lms.push  ASSESSMENT-03"]);
});

test("each order keeps to its own clause", () => {
  // The second clause negates; only the first is an order.
  assert.deepEqual(ids("Опубликуй страницу курса. HW3 в Canvas не публикуй."), ["publish page"]);
  assert.deepEqual(ids("опубликуй страницу, а канвас не трогай"), ["publish page"]);
  // "publish" with nothing naming which: no sub, no grant.
  assert.deepEqual(ids("опубликуй HW3"), []);
});

test("a record two assessments could be is not named", () => {
  // "Midterm 1" is the title of one and the start of another's; by kind and number it is two.
  const [order] = readWord("отправь оценки по рубежке 1 в Canvas", INDEX);
  assert.deepEqual(order!.records, []);
  // Written out in full, the title names it.
  assert.deepEqual(readWord("отправь оценки за Midterm 1 retake", INDEX)[0]!.records, ["ASSESSMENT-08"]);
});

test("a grant covers its action, its choice and its records — no more", () => {
  const grant = {
    v: 1 as const,
    session: "s",
    root: ROOT,
    message: "m",
    text: "",
    at: 0,
    expires: Infinity,
    runs: [RUN],
    actions: readWord("Опубликуй HW3 в Canvas. Отправь оценки по HW3.", INDEX),
  };
  const ok = (argv: string[]) => covers(grant, argv, ROOT).ok;
  assert.equal(ok(["publish", "canvas", "ASSESSMENT-03", "--run", RUN, "--confirm"]), true);
  assert.equal(ok(["lms", "push", RUN, "--assessment", "ASSESSMENT-03", "--target", "canvas-api", "--confirm"]), true);
  assert.equal(ok(["publish", "canvas", "ASSESSMENT-04", "--run", RUN, "--confirm"]), false, "another assessment");
  assert.equal(ok(["publish", "page", RUN, "--confirm"]), false, "another target");
  assert.equal(ok(["lms", "send-reports", RUN, "--assessment", "ASSESSMENT-03", "--confirm"]), false, "another action");
  assert.equal(ok(["lms", "push", RUN, "--assessment", "ASSESSMENT-03", "--decisions", "-", "--confirm"]), false, "stdin");
  assert.equal(covers(grant, ["publish", "canvas", "ASSESSMENT-03", "--run", RUN, "--confirm"], resolve("/courses/other")).ok, false, "another workspace");
});

test("ordering an announcement does not cover taking one down (POL-7's Undo is a press)", () => {
  const grant = { v: 1 as const, session: "s", root: ROOT, message: "m", text: "", at: 0, expires: Infinity, runs: [RUN], actions: readWord("Опубликуй объявление в телеграм.", INDEX) };
  assert.equal(covers(grant, ["publish", "telegram", RUN, "--message", "Привет", "--confirm"], ROOT).ok, true);
  assert.equal(covers(grant, ["publish", "telegram", RUN, "--delete", "42", "--confirm"], ROOT).ok, false);
});

test("a sync ordered in chat does not cover a push, which the shell could type itself", () => {
  const grant = { v: 1 as const, session: "s", root: ROOT, message: "m", text: "", at: 0, expires: Infinity, runs: [RUN], actions: readWord("синхронизируй", INDEX) };
  assert.equal(covers(grant, ["lms", "push", RUN, "--assessment", "ASSESSMENT-03", "--target", "canvas-api", "--confirm"], ROOT).ok, false);
  assert.equal(covers(grant, ["lms", "send-reports", RUN, "--assessment", "ASSESSMENT-03", "--confirm"], ROOT).ok, false);
});

test("chat grants publishing and sending, never a mark (decided 2026-12-19)", () => {
  assert.equal(mayRun(actionById("lms.push")!, "grant").ok, true);
  assert.equal(mayRun(actionById("sync.run")!, "grant").ok, true);
  for (const id of ["grade.decide", "defence.mark_criterion", "grade.curve", "integrity.decide", "integrity.open", "decisions.adopt"]) {
    assert.equal(mayRun(actionById(id)!, "grant").ok, false, id);
    assert.equal(actionById(id)!.chat, undefined, id);
  }
});

test("a grant is signed, lasts one turn, and is the session's own", () => {
  const push = ["lms", "push", RUN, "--assessment", "ASSESSMENT-03", "--target", "canvas-api", "--confirm"];
  const signed = grantFromMessage({ session: "sess-1", root: ROOT, message: "msg-1", text: "Отправь оценки по HW3 в Canvas", runs: [RUN], index: INDEX, now: 1000 });
  assert.ok(signed);
  assert.equal(grantFor(push, { DSH_SESSION_ID: "sess-1" }, ROOT, 2000).via, "grant");
  assert.equal(grantFor(push, { DSH_SESSION_ID: "sess-2" }, ROOT, 2000).via, null, "another session has no grant");
  assert.equal(grantFor(push, {}, ROOT, 2000).via, null, "no session");
  assert.match((grantFor(push, { DSH_SESSION_ID: "sess-1" }, ROOT, 1000 + 31 * 60_000) as { why: string }).why, /run out/);

  // A message that orders nothing takes the last grant away; so does the turn's end.
  grantFromMessage({ session: "sess-1", root: ROOT, message: "msg-2", text: "спасибо", runs: [RUN], index: INDEX });
  assert.ok("why" in currentGrant("sess-1"));
  grantFromMessage({ session: "sess-1", root: ROOT, message: "msg-3", text: "Отправь оценки по HW3 в Canvas", runs: [RUN], index: INDEX });
  revokeGrant("sess-1");
  assert.ok("why" in currentGrant("sess-1"));
});

test("a grant the harness did not sign is no grant", async () => {
  const { writeFileSync } = await import("node:fs");
  const signed = grantFromMessage({ session: "sess-forged", root: ROOT, message: "m", text: "синхронизируй", runs: [RUN], index: INDEX })!;
  // The assistant widens it: the signature no longer holds.
  const forged = { ...signed, grant: { ...signed.grant, actions: [...signed.grant.actions, { id: "lms.push", subs: [], records: ["ASSESSMENT-03"] }] } };
  writeFileSync(join(process.env.AINAR_WORDS_DIR!, "grants", "sess-forged.json"), JSON.stringify(forged));
  assert.match((currentGrant("sess-forged") as { why: string }).why, /signed by no harness/);
});

test("the CLI runs a command the professor ordered in chat, and refuses one they did not", () => {
  const root = resolve(process.cwd(), "..", "workspace");
  const run = "CSS-4008-2026-FALL";
  grantFromMessage({ session: "sess-cli", root, message: "m", text: "синхронизируй", runs: [run], index: INDEX });
  const cli = (argv: string[]) =>
    String(
      spawnSync(process.execPath, ["--experimental-strip-types", "bin/ainar.ts", ...argv, "--root", root], {
        env: { ...process.env, DSH_SHELL: "1", DSH_SESSION_ID: "sess-cli", AINAR_PRESS: "" },
        encoding: "utf-8",
      }).stderr,
    );
  // Ordered: past the guard (what the sync then says is its own business).
  assert.doesNotMatch(cli(["sync", "run", run, "no-such-sync", "--confirm"]), /runs only on the professor's word/);
  // A command run on a grant prints the line the harness notes in the ledger.
  const used = cli(["sync", "run", run, "no-such-sync", "--confirm"]);
  assert.match(used, /ainar-word-used: /);
  // Not ordered: refused, saying why.
  const refused = cli(["lms", "push", run, "--assessment", "ASSESSMENT-01", "--target", "canvas-api", "--confirm"]);
  assert.match(refused, /runs only on the professor's word/);
  assert.match(refused, /did not order/);
  revokeGrant("sess-cli");
});
