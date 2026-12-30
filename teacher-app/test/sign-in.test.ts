/** Signing in to a student's own page (MYC-4): the class list decides, and nobody learns who is on it. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { SESSION_DAYS, addressOf, askForCode, setClassList, signedIn, useCode } from "../src/sign-in.ts";
import { asStudent, asTeacher, sweep } from "../src/store.ts";
import { startWeb, webHandler } from "../src/web.ts";
import { openDatabase } from "./fakes.ts";

const HOME = "http://localhost";
const ANNA = "anna@uni.kz";
const LIST = { run_id: "CSS-1-2027-SPRING", title: "AI <b>course</b>", people: [{ student_id: "STUDENT-AAAAAA", email: "Anna@Uni.kz " }, { student_id: "STUDENT-BBBBBB", email: "boris@gmail.com" }] };

let pool: Awaited<ReturnType<typeof openDatabase>>;
let server: Server;
let base: string;
const mails: { to: string; subject: string; text: string }[] = [];
const said: string[] = [];
let mailFails = false;
const mailer = {
  send: async (to: string, subject: string, text: string) => {
    if (mailFails) throw Object.assign(new Error(`550 no such user ${to}`), { code: "EENVELOPE" });
    mails.push({ to, subject, text });
  },
};
before(async () => {
  pool = await openDatabase();
  server = await startWeb({ pool, mailer, address: HOME, say: (line) => void said.push(line) }, 0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.close();
});
beforeEach(async () => {
  mails.length = 0;
  said.length = 0;
  mailFails = false;
  for (const table of ["sessions", "sign_in_codes", "mails", "courses"]) await pool.query(`DELETE FROM app.${table}`);
  await setClassList(pool, LIST);
});

/** A browser: keeps its cookies and does not follow redirects. */
const browser = () => {
  const jar = new Map<string, string>();
  const ask = async (path: string, form: Record<string, string> | null = null, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, {
      method: form ? "POST" : "GET",
      redirect: "manual",
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(form ? { origin: HOME } : {}), ...headers },
      body: form ? new URLSearchParams(form) : undefined,
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [k, v] = pair!.split("=") as [string, string];
      if (/Max-Age=0/.test(line)) jar.delete(k);
      else jar.set(k, v);
    }
    return { status: response.status, to: response.headers.get("location"), text: await response.text(), cookies: response.headers.getSetCookie(), headers: response.headers };
  };
  return { ask, jar };
};
const codeIn = (i = -1) => /\d{6}/.exec(mails.at(i)!.text)![0];
const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

test("a student on the list gets a letter, types the code, and is in until they leave", async () => {
  const b = browser();
  assert.equal((await b.ask("/")).to, "/sign-in");
  assert.equal((await b.ask("/sign-in", { email: " ANNA@uni.kz" })).to, "/sign-in/code");
  assert.equal(mails[0]!.to, ANNA);
  assert.equal((await b.ask("/sign-in/code", { code: codeIn().replace(/(...)/, "$1 ") })).to, "/");
  const home = await b.ask("/");
  assert.equal(home.status, 200);
  assert.match(home.text, /anna@uni\.kz/);
  assert.match(home.text, /AI &#60;b&#62;course/);
  assert.doesNotMatch(home.text, /boris|STUDENT-/);
  const kept = b.jar.get("me")!;
  await b.ask("/sign-out", {});
  assert.equal((await b.ask("/")).to, "/sign-in");
  assert.equal(await signedIn(pool, kept), null, "the session itself is over, not only the cookie");
});

test("an address not on the list is answered word for word the same, and gets no letter", async () => {
  const [listed, stranger, nonsense] = await Promise.all([ANNA, "vera@uni.kz", "not an address"].map((email) => browser().ask("/sign-in", { email })));
  const shape = (r: any) => ({ status: r.status, to: r.to, text: r.text, cookies: r.cookies.map((line: string) => line.replace(/=[\w-]{43};/, "=…;")) });
  assert.deepEqual(shape(stranger), shape(listed));
  assert.deepEqual(shape(nonsense), shape(listed));
  assert.deepEqual(mails.map((mail) => mail.to), [ANNA]);
  // …and so are their wrong codes.
  const [a, v] = [browser(), browser()];
  await a.ask("/sign-in", { email: ANNA });
  await v.ask("/sign-in", { email: "vera@uni.kz" });
  const tried = await Promise.all([a.ask("/sign-in/code", { code: wrong(codeIn()) }), v.ask("/sign-in/code", { code: "123456" })]);
  assert.deepEqual(shape(tried[1]), shape(tried[0]));
});

test("a code works once, only in the browser that asked, five tries, fifteen minutes", async () => {
  const [mine, theirs] = [await askForCode(pool, ANNA), await askForCode(pool, ANNA)];
  assert.equal(await useCode(pool, theirs.browser, mine.letter!.code === theirs.letter!.code ? wrong(mine.letter!.code) : mine.letter!.code), null);
  assert.ok(await useCode(pool, mine.browser, mine.letter!.code), "somebody else asking does not end it");
  assert.equal(await useCode(pool, mine.browser, mine.letter!.code), null, "spent");

  const guessed = await askForCode(pool, ANNA);
  for (let i = 0; i < 5; i++) assert.equal(await useCode(pool, guessed.browser, wrong(guessed.letter!.code)), null);
  assert.equal(await useCode(pool, guessed.browser, guessed.letter!.code), null, "the sixth is too late, though right");

  const old = await askForCode(pool, ANNA);
  await pool.query("UPDATE app.sign_in_codes SET until = now() - interval '1 second'");
  assert.equal(await useCode(pool, old.browser, old.letter!.code), null);
});

test("one address gets six letters a day, and another's are not touched", async () => {
  for (let i = 0; i < 6; i++) assert.ok((await askForCode(pool, ANNA)).letter);
  assert.equal((await askForCode(pool, ANNA)).letter, null);
  assert.ok((await askForCode(pool, "boris@gmail.com")).letter);
  await pool.query("UPDATE app.mails SET at = now() - interval '25 hours'");
  assert.ok((await askForCode(pool, ANNA)).letter);
});

test("off the class list, or a changed address, is out at once", async () => {
  const asked = await askForCode(pool, ANNA);
  const session = (await useCode(pool, asked.browser, asked.letter!.code))!;
  assert.equal((await signedIn(pool, session))!.courses[0]!.student_id, "STUDENT-AAAAAA");
  // A second course, under the same address.
  await setClassList(pool, { ...LIST, run_id: "CSS-2-2027-SPRING" });
  assert.equal((await signedIn(pool, session))!.courses.length, 2);
  await setClassList(pool, { ...LIST, run_id: "CSS-2-2027-SPRING", people: [LIST.people[1]!] });
  await setClassList(pool, { ...LIST, people: [{ student_id: "STUDENT-AAAAAA", email: "new@uni.kz" }] });
  assert.equal(await signedIn(pool, session), null);
  assert.equal((await askForCode(pool, ANNA)).letter, null);
});

test("a session ends by itself, and old codes and sessions are swept", async () => {
  const asked = await askForCode(pool, ANNA);
  const session = (await useCode(pool, asked.browser, asked.letter!.code))!;
  await askForCode(pool, ANNA);
  await pool.query("UPDATE app.sessions SET until = now() - interval '1 second'");
  await pool.query("UPDATE app.sign_in_codes SET until = now() - interval '1 second'");
  assert.equal(await signedIn(pool, session), null);
  await sweep(pool);
  for (const table of ["sessions", "sign_in_codes"]) assert.equal((await pool.query<any>(`SELECT count(*)::int AS n FROM app.${table}`)).rows[0]!.n, 0);
});

test("a wrong class list changes nothing, and the reason names no address", async () => {
  const person = LIST.people[0]!;
  for (const people of [[], [{ ...person, student_id: "Anna" }], [{ ...person, email: "anna" }], [person, { ...person, student_id: "STUDENT-CCCCCC" }], [person, { ...person, email: "x@uni.kz" }]]) {
    await assert.rejects(setClassList(pool, { ...LIST, people }), (error: Error) => !/@|anna$/i.test(error.message));
  }
  assert.ok((await askForCode(pool, "boris@gmail.com")).letter, "the old list still stands");
  assert.deepEqual([addressOf("a@b"), addressOf("a b@uni.kz"), addressOf("a@uni.kz, b@uni.kz"), addressOf(null)], [null, null, null, null]);
});

test("the database holds no code, no session and no name; the other roles see none of it", async () => {
  const asked = await askForCode(pool, ANNA);
  const session = (await useCode(pool, asked.browser, asked.letter!.code))!;
  const again = await askForCode(pool, ANNA);
  const held = JSON.stringify([(await pool.query("SELECT * FROM app.sessions")).rows, (await pool.query("SELECT * FROM app.sign_in_codes")).rows]);
  for (const secret of [session, again.browser, again.letter!.code]) assert.ok(!held.includes(`"${secret}"`));
  const nobody = "00000000-0000-0000-0000-000000000000";
  for (const table of ["courses", "course_people", "sign_in_codes", "sessions"]) {
    for (const as of [asTeacher, asStudent]) await assert.rejects(as(pool, nobody, (db) => db.query(`SELECT * FROM app.${table}`)), /permission denied/, table);
  }
});

test("only our own forms are taken, and only short ones", async () => {
  const b = browser();
  for (const origin of ["https://evil.example", "null", ""]) assert.equal((await b.ask("/sign-in", { email: ANNA }, { origin })).status, 403);
  assert.equal(mails.length, 0);
  assert.equal((await b.ask("/sign-in", { email: "x".repeat(5_000) })).status, 413);
  assert.equal((await b.ask("/nowhere")).status, 404);
  const page = await b.ask("/sign-in?lang=ru");
  assert.match(page.text, /Вход в курс/);
  assert.match(page.headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/);
  assert.doesNotMatch(page.text, /<script/);
  assert.match((await b.ask("/sign-in")).text, /Вход в курс/, "the language is remembered");
});

test("a letter that cannot be sent is logged without the address", async () => {
  mailFails = true;
  assert.equal((await browser().ask("/sign-in", { email: ANNA })).to, "/sign-in/code");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(said, ["sign-in letter not sent: EENVELOPE"]);
});

test("in the open it is https only, with cookies no neighbour can set or read", async () => {
  const deps = { pool, mailer, say: () => {} };
  assert.throws(() => webHandler({ ...deps, address: "http://my.uni.kz" }), /https/);
  assert.throws(() => webHandler({ ...deps, address: "https://uni.kz/course" }), /no path/);
  const open = await startWeb({ ...deps, address: "https://my.uni.kz" }, 0);
  const response = await fetch(`http://127.0.0.1:${(open.address() as any).port}/sign-in`, {
    method: "POST", redirect: "manual", headers: { origin: "https://my.uni.kz" }, body: new URLSearchParams({ email: ANNA }),
  });
  assert.match(response.headers.getSetCookie()[0]!, /^__Host-sign-in=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  open.closeAllConnections();
  open.close();
  assert.equal(SESSION_DAYS, 30);
});
