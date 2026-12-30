/** A professor's harness sending its courses (MYC-5): the real command against the real server, with invented students. */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { enrolledIn } from "@ainar/core/src/bundle.ts";
import { MY_COURSE_VERSION, myCourses } from "@ainar/core/src/my-course.ts";
import { ainarHome, signPress } from "@ainar/core/src/press.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";

import { createPageAssistant } from "../src/page-assistant.ts";
import { newHarnessKey } from "../src/harness.ts";
import { askForCode, setClassList, signedIn, useCode } from "../src/sign-in.ts";
import { asStudent, asTeacher } from "../src/store.ts";
import { startWeb } from "../src/web.ts";
import { openDatabase } from "./fakes.ts";

const RUN = "CSS-4008-2026-FALL";
const ROOT = fileURLToPath(new URL("../../workspace", import.meta.url));
const CLI = fileURLToPath(new URL("../../ainar-node/bin/ainar.ts", import.meta.url));
const bundle = new Workspace(ROOT, "flag").findRun(RUN) as any;
const IDS = enrolledIn(bundle, RUN, { roles: new Set(["student", "auditor"]) }).map((entry: any) => entry.student_id as string);
const [ONE, TWO] = IDS as [string, string];
const mailOf = (id: string) => `${id.toLowerCase()}@uni.example`;

const scratch = mkdtempSync(join(tmpdir(), "my-course-send-"));
// The press folder may move only within ~/.ainar (POL-2).
mkdirSync(ainarHome(), { recursive: true });
process.env.AINAR_PRESS_DIR = mkdtempSync(join(ainarHome(), "test-press-"));

let pool: Awaited<ReturnType<typeof openDatabase>>;
let server: Server;
let base: string;
let key: string;
const said: string[] = [];

const roster = (change: (people: Record<string, any>) => void = () => {}) => {
  const people = Object.fromEntries(IDS.map((id) => [id, { name: `NAME-OF-${id}`, institutional_id: `INST-${id}`, email: mailOf(id) }]));
  change(people);
  writeFileSync(join(scratch, "people.json"), JSON.stringify({ version: 1, people }));
};

/** `ainar my-course …` as the pane spawns it; without `press`, as an assistant's shell would. */
const ainar = (args: string[], { press = true, key: with_ = key } = {}): Promise<{ code: number; text: string }> => {
  const argv = [...args, "--root", ROOT];
  const env: NodeJS.ProcessEnv = {
    ...process.env, AINAR_CONNECTIONS: join(scratch, "connections.json"), AINAR_ROSTER_DIR: scratch, AINAR_STUDENT_PAGES_KEY: with_,
    // No credentials of this machine's.
    DSH_HOME: scratch,
    // Its notes of presses used and hosts reached are kept out of this machine's own.
    AINAR_WORDS_DIR: join(process.env.AINAR_PRESS_DIR!, "words"), AINAR_CONTACTS: join(scratch, "contacts.json"),
  };
  delete env.AINAR_PRESS;
  if (press) env.AINAR_PRESS = signPress(argv);
  return new Promise((done) =>
    execFile(process.execPath, ["--experimental-strip-types", CLI, ...argv], { env, cwd: ROOT }, (error: any, stdout, stderr) =>
      done({ code: error ? (error.code ?? 1) : 0, text: stdout + stderr }),
    ),
  );
};
const codeIn = (text: string) => /This plan is ([0-9a-f]{16})\./.exec(text)![1]!;
const send = async () => {
  const plan = await ainar(["my-course", "send", RUN]);
  assert.equal(plan.code, 0, plan.text);
  const sent = await ainar(["my-course", "send", RUN, "--confirm", "--plan", codeIn(plan.text)]);
  assert.equal(sent.code, 0, sent.text);
  return { plan: plan.text, sent: sent.text };
};
const held = async () => (await pool.query<any>("SELECT student_id, email, snapshot, digest FROM app.course_people ORDER BY student_id")).rows;
const call = (method: string, path: string, body: unknown = null, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { authorization: `Bearer ${key}`, ...headers }, body: body === null ? undefined : (body as any) });

before(async () => {
  pool = await openDatabase();
  server = await startWeb({ pool, mailer: { send: async () => {} }, address: "http://localhost", say: (line) => void said.push(line), assistant: createPageAssistant({ pool, model: async () => { throw new Error("no model"); }, modelId: "claude-opus-5-6", say: () => {}, monthly: 1_000 }) }, 0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  writeFileSync(join(scratch, "connections.json"), JSON.stringify({ connections: { "student-pages": { type: "student-pages", baseUrl: base } } }));
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.close();
  rmSync(scratch, { recursive: true, force: true });
  rmSync(process.env.AINAR_PRESS_DIR!, { recursive: true, force: true });
});
beforeEach(async () => {
  said.length = 0;
  for (const table of ["sessions", "sign_in_codes", "mails", "courses", "harnesses"]) await pool.query(`DELETE FROM app.${table}`);
  key = await newHarnessKey(pool, "prof");
  roster();
});

test("a plan sends nothing; the press sends every snapshot, without names; again, all are as before", async () => {
  const plan = await ainar(["my-course", "send", RUN], { press: false });
  assert.equal(plan.code, 0, plan.text);
  assert.match(plan.text, new RegExp(`${IDS.length} students?: ${IDS.length} new, 0 changed, 0 as before`));
  assert.match(plan.text, /Nothing has been sent/);
  assert.doesNotMatch(plan.text, /@|NAME-OF/, "the assistant may read a plan, so no address or name is in it");
  assert.equal((await held()).length, 0);

  const sent = await ainar(["my-course", "send", RUN, "--confirm", "--plan", codeIn(plan.text)]);
  assert.equal(sent.code, 0, sent.text);
  const rows = await held();
  assert.deepEqual(rows.map((row) => [row.student_id, row.email]), [...IDS].sort().map((id) => [id, mailOf(id)]));
  assert.doesNotMatch(JSON.stringify(rows), /NAME-OF|INST-/);
  const mine = { ...myCourses(bundle, RUN, { student: ONE })[0]!, made_at: "" };
  assert.deepEqual({ ...rows.find((row) => row.student_id === ONE)!.snapshot, made_at: "" }, JSON.parse(JSON.stringify(mine)));

  const again = await ainar(["my-course", "send", RUN]);
  assert.match(again.text, new RegExp(`0 new, 0 changed, ${IDS.length} as before`));
  assert.match(again.text, /Last sent 20/);
});

test("only the professor's press sends or takes down", async () => {
  const code = codeIn((await ainar(["my-course", "send", RUN])).text);
  for (const args of [["send", RUN, "--confirm", "--plan", code], ["withdraw", RUN, "--confirm"]]) {
    const refused = await ainar(["my-course", ...args], { press: false });
    assert.equal(refused.code, 3, refused.text);
    assert.match(refused.text, /only on the professor's word/);
  }
  assert.equal((await held()).length, 0);
});

test("what was read is what is sent: a course changed since the plan is refused", async () => {
  const code = codeIn((await ainar(["my-course", "send", RUN])).text);
  roster((people) => void (people[ONE].email = "new@uni.example"));
  const [changed, none] = await Promise.all([
    ainar(["my-course", "send", RUN, "--confirm", "--plan", code]),
    ainar(["my-course", "send", RUN, "--confirm"]),
  ]);
  assert.match(changed.text, /changed since that plan/);
  assert.match(none.text, /needs --plan/);
  assert.equal((await held()).length, 0);
});

test("a correction replaces: a changed address and a missing one are named, and the old page is gone", async () => {
  await send();
  const asked = await askForCode(pool, mailOf(TWO));
  const session = (await useCode(pool, asked.browser, asked.letter!.code))!;
  assert.ok(await signedIn(pool, session));
  roster((people) => {
    people[ONE].email = "new@uni.example";
    delete people[TWO].email;
  });
  const { plan } = await send();
  assert.match(plan, new RegExp(`0 new, 1 changed, ${IDS.length - 2} as before`));
  assert.match(plan, new RegExp(`no page for: ${TWO}`));
  assert.match(plan, new RegExp(`comes off: ${TWO}`));
  const rows = await held();
  assert.equal(rows.length, IDS.length - 1);
  assert.equal(rows.find((row) => row.student_id === ONE)!.email, "new@uni.example");
  assert.equal(await signedIn(pool, session), null, "signed out at once");
});

test("one press takes the course down, and nobody can sign in", async () => {
  await send();
  const asked = await askForCode(pool, mailOf(ONE));
  const session = (await useCode(pool, asked.browser, asked.letter!.code))!;
  const look = await ainar(["my-course", "withdraw", RUN]);
  assert.match(look.text, /Nothing has been taken off/);
  assert.equal((await held()).length, IDS.length);
  assert.match((await ainar(["my-course", "withdraw", RUN, "--confirm"])).text, /Taken off/);
  assert.equal((await held()).length, 0);
  assert.equal(await signedIn(pool, session), null);
  assert.equal((await askForCode(pool, mailOf(ONE))).letter, null);
  assert.match((await ainar(["my-course", "withdraw", RUN, "--confirm"])).text, /has nothing of/);
});

test("two students with one address stop the send before anything leaves", async () => {
  roster((people) => void (people[TWO].email = mailOf(ONE).toUpperCase()));
  const plan = await ainar(["my-course", "send", RUN]);
  assert.equal(plan.code, 1);
  assert.match(plan.text, /same email address/);
  assert.doesNotMatch(plan.text, /@uni/i);
});

test("a wrong key is refused, a new key ends the old one, and the server keeps neither", async () => {
  const old = key;
  key = await newHarnessKey(pool, "prof");
  const refused = await ainar(["my-course", "send", RUN], { key: old });
  assert.match(refused.text, /refused the key in AINAR_STUDENT_PAGES_KEY/);
  assert.equal((await call("GET", "/api/me")).status, 200);
  for (const authorization of ["", "Bearer ", `Basic ${key}`, "Bearer sp_x"]) assert.equal((await call("GET", "/api/me", null, { authorization })).status, 401);
  assert.ok(!JSON.stringify((await pool.query("SELECT * FROM app.harnesses")).rows).includes(key));
  assert.match((await ainar(["connections", "doctor", "student-pages"])).text, /ok\s+student-pages[\s\S]*answered as prof/);
});

test("another harness neither sees, replaces nor removes a course that is not its own; nor does a file", async () => {
  await send();
  const before = await held();
  const mine = key;
  key = await newHarnessKey(pool, "other");
  assert.equal((await call("GET", `/api/courses/${RUN}`)).status, 404);
  assert.equal((await call("DELETE", `/api/courses/${RUN}`)).status, 404);
  const plan = await ainar(["my-course", "send", RUN]);
  assert.match((await ainar(["my-course", "send", RUN, "--confirm", "--plan", codeIn(plan.text)])).text, /another harness/);
  await assert.rejects(setClassList(pool, { run_id: RUN, title: "T", people: [{ student_id: ONE, email: "x@uni.example" }] }), /another harness/);
  assert.deepEqual(await held(), before);
  key = mine;
  assert.equal((await call("GET", `/api/courses/${RUN}`)).status, 200);
});

test("the assistant is turned on and off by the press alone, after the pages are there", async () => {
  assert.match((await ainar(["my-course", "assistant", RUN])).text, /does not have .* yet/);
  await send();
  const plan = await ainar(["my-course", "assistant", RUN, "--daily", "5"], { press: false });
  assert.match(plan.text, /: off\.[\s\S]*up to 5[\s\S]*AI model[\s\S]*Nothing has been changed/);
  assert.notEqual((await ainar(["my-course", "assistant", RUN, "--daily", "5", "--confirm"], { press: false })).code, 0);
  assert.match((await ainar(["my-course", "assistant", RUN])).text, /: off\./);
  assert.equal((await ainar(["my-course", "assistant", RUN, "--daily", "5", "--confirm"])).code, 0);
  assert.match((await ainar(["my-course", "assistant", RUN])).text, /on, up to 5/);
  for (const bad of [["--daily", "0"], ["--daily", "51"], ["--daily", "5", "--off"], []]) assert.notEqual((await ainar(["my-course", "assistant", RUN, ...bad, "--confirm"])).code, 0, bad.join(" "));
  assert.equal((await ainar(["my-course", "assistant", RUN, "--off", "--confirm"])).code, 0);
  assert.match((await ainar(["my-course", "assistant", RUN])).text, /: off\./);
});

test("a course that is not what it says is refused whole", async () => {
  await send();
  const before = await held();
  const good = { student_id: ONE, email: mailOf(ONE), digest: "a".repeat(64), snapshot: myCourses(bundle, RUN, { student: ONE })[0]! };
  const put = (body: unknown, headers = {}) => call("PUT", `/api/courses/${RUN}`, typeof body === "string" ? body : JSON.stringify(body), headers);
  const course = (person: object, version = MY_COURSE_VERSION) => ({ version, title: "T", people: [{ ...good, ...person }] });
  assert.equal((await put(course({}, "my-course/1999"))).status, 409);
  assert.equal((await put(course({ student_id: TWO }))).status, 400, "somebody else's marks under this name");
  assert.equal((await put(course({ snapshot: { ...good.snapshot, course: { ...good.snapshot.course, run_id: "OTHER" } } }))).status, 400);
  assert.equal((await put(course({ snapshot: null }))).status, 400);
  assert.equal((await put({ version: MY_COURSE_VERSION, title: "T", people: [] })).status, 409);
  assert.equal((await put("{")).status, 400);
  const bomb = await call("PUT", `/api/courses/${RUN}`, gzipSync(Buffer.alloc(70 * 1024 * 1024)), { "content-encoding": "gzip" });
  assert.equal(bomb.status, 400);
  assert.deepEqual(await held(), before);
  assert.deepEqual(said, [], "none of it was the server's own failure");
});

test("the bot's roles see no snapshot and no key", async () => {
  const nobody = "00000000-0000-0000-0000-000000000000";
  for (const table of ["harnesses", "course_people"]) {
    for (const as of [asTeacher, asStudent]) await assert.rejects(as(pool, nobody, (db) => db.query(`SELECT * FROM app.${table}`)), /permission denied/);
  }
});
