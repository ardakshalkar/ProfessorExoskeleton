/** A student's own page on the site (MYC-6): theirs alone, honest about its age, and gone with the class list. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { askForCode, setClassList, snapshotOf, useCode } from "../src/sign-in.ts";
import { asReader } from "../src/store.ts";
import { startWeb } from "../src/web.ts";
import { demoCourse } from "./demo-course.ts";
import { openDatabase } from "./fakes.ts";

const RUN = "CSS-1-2027-SPRING";
const OTHER = "CSS-2-2027-SPRING";
const [ANNA, BORIS] = ["anna@uni.kz", "boris@uni.kz"];
const NOW = Date.parse("2027-02-10T10:00:00Z");
const DAY = 86_400_000;

let pool: Awaited<ReturnType<typeof openDatabase>>;
let server: Server;
let base: string;
let clock = NOW;
const said: string[] = [];
before(async () => {
  pool = await openDatabase();
  server = await startWeb({ pool, mailer: { send: async () => {} }, address: "http://localhost", say: (line) => void said.push(line), now: () => clock }, 0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.close();
});

const person = (id: string, email: string, change: (my: any) => void = () => {}, runId = RUN) => {
  const snapshot = demoCourse(runId, id, NOW);
  change(snapshot);
  return { student_id: id, email, snapshot };
};
const BOTH = () => [
  person("STUDENT-A", ANNA, (my) => void (my.work[0].title = "WORK-OF-ANNA")),
  person("STUDENT-B", BORIS, (my) => void (my.work[0].title = "WORK-OF-BORIS")),
];
beforeEach(async () => {
  clock = NOW;
  for (const table of ["sessions", "sign_in_codes", "mails", "courses"]) await pool.query(`DELETE FROM app.${table}`);
  await setClassList(pool, { run_id: RUN, title: "AI", people: BOTH() });
});
const enter = async (email: string) => {
  const asked = await askForCode(pool, email);
  return (await useCode(pool, asked.browser, asked.letter!.code))!;
};
const see = async (session: string, path = "/", init: RequestInit = {}) => {
  const response = await fetch(base + path, { redirect: "manual", ...init, headers: { cookie: `me=${session}`, ...(init.headers as any) } });
  return { status: response.status, to: response.headers.get("location"), text: await response.text(), headers: response.headers };
};

test("after signing in a student sees their own page, all four parts, and nobody else's", async () => {
  const page = await see(await enter(ANNA));
  assert.equal(page.status, 200);
  for (const part of ["home", "work", "marks", "course"]) assert.match(page.text, new RegExp(`<section id="${part}"`));
  assert.match(page.text, /WORK-OF-ANNA/);
  assert.match(page.text, /8\.5 \/ 10/);
  assert.match(page.text, /anna@uni\.kz/);
  assert.doesNotMatch(page.text, /BORIS|boris|STUDENT-|<script|Nothing has been sent/);
  assert.match(page.headers.get("cache-control")!, /no-store/);
  assert.match((await see(await enter(BORIS))).text, /WORK-OF-BORIS/);
});

test("the database itself shows a reader only their own rows, and nothing without an address", async () => {
  const all = (email: string) => asReader(pool, email, async (db) => (await db.query<any>("SELECT student_id FROM app.course_people")).rows.map((row) => row.student_id));
  assert.deepEqual(await all(ANNA), ["STUDENT-A"]);
  assert.deepEqual(await all(""), []);
  await setClassList(pool, { run_id: OTHER, title: "Two", people: [person("STUDENT-B", BORIS, undefined, OTHER)] });
  assert.equal(await snapshotOf(pool, ANNA, OTHER), null);
  assert.deepEqual(await asReader(pool, ANNA, async (db) => (await db.query<any>("SELECT run_id FROM app.courses")).rows), [{ run_id: RUN }]);
  for (const table of ["sessions", "sign_in_codes", "harnesses", "members", "teachers"]) {
    await assert.rejects(asReader(pool, ANNA, (db) => db.query(`SELECT * FROM app.${table}`)), /permission denied/, table);
  }
  await assert.rejects(asReader(pool, ANNA, (db) => db.query("UPDATE app.course_people SET digest = 'x'")), /permission denied/);
});

test("several courses are a list, each its own page; somebody else's course is no page at all", async () => {
  const anna = await enter(ANNA);
  const missing = await see(anna, "/course/NO-SUCH");
  await setClassList(pool, { run_id: OTHER, title: "Two <b>", people: [person("STUDENT-B", BORIS, undefined, OTHER)] });
  const foreign = await see(anna, `/course/${OTHER}`);
  assert.equal(foreign.status, 404);
  assert.equal(foreign.text, missing.text, "it does not say that the course exists");

  const boris = await enter(BORIS);
  const list = await see(boris);
  assert.match(list.text, new RegExp(`href="/course/${RUN}"`));
  assert.match(list.text, /Two &#60;b&#62;/);
  const page = await see(boris, `/course/${RUN}`);
  assert.match(page.text, /WORK-OF-BORIS/);
  assert.match(page.text, /<a href="\/">My courses<\/a>/);
  assert.match(page.text, new RegExp(`href="/course/${RUN}\\?lang=ru"`));
  assert.equal((await see("nobody", `/course/${RUN}`)).to, "/sign-in");
});

test("an old snapshot does not call passed work to do, nor missed, and says how old it is", async () => {
  const anna = await enter(ANNA);
  const homeOf = (text: string) => /<section id="home"[\s\S]*?<\/section>/.exec(text)![0];
  const fresh = homeOf((await see(anna)).text);
  assert.match(fresh, /Homework 4/);
  assert.match(fresh, /As of Wed.? 10 Feb/);
  clock = NOW + 5 * DAY;
  const later = await see(anna);
  assert.doesNotMatch(homeOf(later.text), /Homework 4/);
  assert.match(homeOf(later.text), /Midterm/, "still ahead");
  assert.match(homeOf(later.text), /As of Wed.? 10 Feb/, "the age is of the data, not of the visit");
  assert.match(later.text, /Homework 4: tuning<\/b>[\s\S]{0,200}?Not recorded yet/);
  clock = NOW + 7 * DAY;
  assert.match((await see(anna)).text, /Week 5 of 7/);
  clock = NOW + 90 * DAY;
  assert.match((await see(anna)).text, /The course has ended/);
});

test("nothing sent yet, or sent in an older shape: a sentence, not a broken page", async () => {
  const anna = await enter(ANNA);
  await setClassList(pool, { run_id: RUN, title: "AI", people: [{ student_id: "STUDENT-A", email: ANNA }] });
  assert.match((await see(anna)).text, /will appear here soon/);
  await setClassList(pool, { run_id: RUN, title: "AI", people: [person("STUDENT-A", ANNA, (my) => void (my.version = "my-course/1999"))] });
  const old = await see(anna);
  assert.equal(old.status, 200);
  assert.match(old.text, /will appear here soon/);
  assert.doesNotMatch(old.text, /WORK-OF|Homework/);
});

test("a correction shows on the next look, and the sign-out on the page works", async () => {
  const anna = await enter(ANNA);
  await setClassList(pool, { run_id: RUN, title: "AI", people: [person("STUDENT-A", ANNA, (my) => void (my.work[0].score = 9.5))] });
  const page = await see(anna);
  assert.match(page.text, /9\.5 \/ 10/);
  assert.doesNotMatch(page.text, /8\.5 \/ 10/);
  assert.match(page.text, /<form method="post" action="\/sign-out">/);
  // With `no-referrer` a browser would send `Origin: null` on that form, and be refused.
  assert.match(page.text, /name="referrer" content="same-origin"/);
  assert.equal((await see(anna, "/sign-out", { method: "POST", headers: { origin: "http://localhost" } })).to, "/sign-in");
  assert.equal((await see(anna)).to, "/sign-in");
  assert.deepEqual(said, []);
});
