/** Signing in to a student's own page (MYC-4): the class list decides, and nobody learns who is on it. */

import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { addressIn, newTrip } from "../src/google.ts";
import { SESSION_DAYS, addressOf, enter, setClassList, signedIn } from "../src/sign-in.ts";
import { asStudent, asTeacher, sweep } from "../src/store.ts";
import { startWeb, webHandler } from "../src/web.ts";
import { fakeGoogle, noGoogle, openDatabase } from "./fakes.ts";

const HOME = "http://localhost";
const ANNA = "anna@uni.kz";
const LIST = { run_id: "CSS-1-2027-SPRING", title: "AI <b>course</b>", people: [{ student_id: "STUDENT-AAAAAA", email: "Anna@Uni.kz " }, { student_id: "STUDENT-BBBBBB", email: "boris@gmail.com" }] };

let pool: Awaited<ReturnType<typeof openDatabase>>;
let server: Server;
let base: string;
const said: string[] = [];
let google: Awaited<ReturnType<typeof fakeGoogle>>;
before(async () => {
  pool = await openDatabase();
  google = await fakeGoogle();
  server = await startWeb({ pool, google: google.signIn, address: HOME, say: (line) => void said.push(line) }, 0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  google.close();
  server.closeAllConnections();
  server.close();
  await pool.close();
});
beforeEach(async () => {
  said.length = 0;
  for (const table of ["sessions", "courses"]) await pool.query(`DELETE FROM app.${table}`);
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
/** All the way to Google and back, as this account; the last answer of ours. */
const signIn = async (b: ReturnType<typeof browser>, as: string, start = "/sign-in/google") => {
  const away = await b.ask(start);
  const chosen = await fetch(`${away.to}&${new URLSearchParams({ as })}`, { redirect: "manual" });
  return b.ask(new URL(chosen.headers.get("location")!).pathname + new URL(chosen.headers.get("location")!).search);
};

test("a student on the list comes in with Google, and is in until they leave", async () => {
  const b = browser();
  assert.equal((await b.ask("/")).to, "/sign-in");
  assert.match((await b.ask("/sign-in")).text, /href="\/sign-in\/google"/);
  const away = new URL((await b.ask("/sign-in/google")).to!).searchParams;
  assert.deepEqual([away.get("scope"), away.get("prompt"), away.get("redirect_uri")], ["openid email", "select_account", `${HOME}/sign-in/google/done`]);
  assert.equal((await signIn(b, "Anna@UNI.kz")).to, "/");
  assert.ok(!b.jar.has("google"), "what it left with is gone");
  const home = await b.ask("/");
  assert.equal(home.status, 200);
  assert.match(home.text, /anna@uni\.kz/);
  assert.match(home.text, /AI &#60;b&#62;course/);
  assert.doesNotMatch(home.text, /boris|STUDENT-/);
  const kept = b.jar.get("me")!;
  await b.ask("/sign-out", {});
  assert.equal((await b.ask("/")).to, "/sign-in");
  assert.equal(await signedIn(pool, kept), null, "the session itself is over, not only the cookie");
  assert.deepEqual(said, []);
});

test("whoever is not on a list, or whose address Google has not verified, does not come in", async () => {
  const stranger = await signIn(browser(), "vera@uni.kz");
  assert.equal(stranger.status, 403);
  assert.match(stranger.text, /vera@uni\.kz/);
  assert.doesNotMatch(stranger.text, /anna|boris/);
  for (const email_verified of [false, "false", undefined, null]) {
    google.next.claims = { email_verified };
    const response = await signIn(browser(), ANNA);
    assert.equal(response.status, 403);
    assert.ok(!response.cookies.some((line) => /^me=[\w-]/.test(line)));
  }
  assert.equal((await pool.query("SELECT * FROM app.sessions")).rows.length, 0);
});

test("one Gmail mailbox written two ways is one student; elsewhere a dot is another person", async () => {
  assert.equal((await signedIn(pool, (await enter(pool, "b.o.ris@gmail.com"))!))!.email, "boris@gmail.com");
  assert.equal(await enter(pool, "an.na@uni.kz"), null);
  assert.equal(await enter(pool, "boris@gmail.com.evil.kz"), null);
});

test("only the browser that went to Google comes back, and once", async () => {
  const [mine, other] = [browser(), browser()];
  const away = await mine.ask("/sign-in/google");
  await other.ask("/sign-in/google");
  const chosen = new URL((await fetch(`${away.to}&as=${ANNA}`, { redirect: "manual" })).headers.get("location")!);
  const path = chosen.pathname + chosen.search;
  assert.equal((await browser().ask(path)).status, 400, "a browser that never left");
  assert.equal((await other.ask(path)).status, 400, "one that left for another");
  assert.equal((await mine.ask(path)).to, "/");
  assert.equal((await mine.ask(path)).status, 400, "again");
  // Refused at Google, or closed.
  const b = browser();
  await b.ask("/sign-in/google");
  assert.equal((await b.ask(`/sign-in/google/done?error=access_denied&state=${b.jar.get("google")!.split(".")[0]}`)).status, 400);
});

test("an answer that is not Google's, not for us, old or for another browser is not believed", async () => {
  const made = (claims: object) => `h.${Buffer.from(JSON.stringify({ iss: "accounts.google.com", aud: "us", exp: 2_000, nonce: "n", email: ANNA, email_verified: "true", ...claims })).toString("base64url")}.s`;
  assert.equal(addressIn(made({}), "us", "n", 1_000_000), ANNA);
  for (const bad of [{ iss: "https://evil.example" }, { aud: "them" }, { exp: 999 }, { exp: undefined }, { nonce: "m" }, { nonce: undefined }]) {
    assert.throws(() => addressIn(made(bad), "us", "n", 1_000_000), /did not answer/, JSON.stringify(bad));
  }
  for (const bad of [undefined, "", "a.b.c", "null"]) assert.throws(() => addressIn(bad, "us", "n", 0));
  google.next.claims = { aud: "them" };
  assert.equal((await signIn(browser(), ANNA)).status, 502);
  google.next.status = 500;
  assert.equal((await signIn(browser(), ANNA)).status, 502);
  assert.deepEqual(said, ["sign-in: Google audience", "sign-in: Google 500"]);
  assert.equal(new Set(Object.values(newTrip())).size, 3);
});

test("off the class list, or a changed address, is out at once", async () => {
  const session = (await enter(pool, ANNA))!;
  assert.equal((await signedIn(pool, session))!.courses[0]!.student_id, "STUDENT-AAAAAA");
  // A second course, under the same address.
  await setClassList(pool, { ...LIST, run_id: "CSS-2-2027-SPRING" });
  assert.equal((await signedIn(pool, session))!.courses.length, 2);
  await setClassList(pool, { ...LIST, run_id: "CSS-2-2027-SPRING", people: [LIST.people[1]!] });
  await setClassList(pool, { ...LIST, people: [{ student_id: "STUDENT-AAAAAA", email: "new@uni.kz" }] });
  assert.equal(await signedIn(pool, session), null);
  assert.equal(await enter(pool, ANNA), null);
});

test("a session ends by itself, and old ones are swept", async () => {
  const session = (await enter(pool, ANNA))!;
  await pool.query("UPDATE app.sessions SET until = now() - interval '1 second'");
  assert.equal(await signedIn(pool, session), null);
  await sweep(pool);
  assert.equal((await pool.query("SELECT * FROM app.sessions")).rows.length, 0);
});

test("a wrong class list changes nothing, and the reason names no address", async () => {
  const person = LIST.people[0]!;
  for (const people of [[], [{ ...person, student_id: "Anna" }], [{ ...person, email: "anna" }], [person, { ...person, student_id: "STUDENT-CCCCCC" }], [person, { ...person, email: "x@uni.kz" }]]) {
    await assert.rejects(setClassList(pool, { ...LIST, people }), (error: Error) => !/@|anna$/i.test(error.message));
  }
  assert.ok(await enter(pool, "boris@gmail.com"), "the old list still stands");
  assert.deepEqual([addressOf("a@b"), addressOf("a b@uni.kz"), addressOf("a@uni.kz, b@uni.kz"), addressOf(null)], [null, null, null, null]);
});

test("the database holds no session word and no name; the other roles see none of it", async () => {
  const session = (await enter(pool, ANNA))!;
  assert.ok(!JSON.stringify((await pool.query("SELECT * FROM app.sessions")).rows).includes(session));
  const nobody = "00000000-0000-0000-0000-000000000000";
  for (const table of ["courses", "course_people", "sessions", "page_links", "page_ties"]) {
    for (const as of [asTeacher, asStudent]) await assert.rejects(as(pool, nobody, (db) => db.query(`SELECT * FROM app.${table}`)), /permission denied/, table);
  }
});

test("only our own forms are taken, and only short ones", async () => {
  const b = browser();
  await signIn(b, ANNA);
  for (const origin of ["https://evil.example", "null", ""]) assert.equal((await b.ask("/sign-out", {}, { origin })).status, 403);
  assert.equal((await b.ask("/")).status, 200);
  assert.equal((await b.ask("/sign-out", { x: "x".repeat(5_000) })).status, 413);
  assert.equal((await b.ask("/nowhere")).status, 404);
  assert.equal((await b.ask("/connect")).status, 404, "no bot here to connect");
  const page = await b.ask("/sign-in?lang=ru");
  assert.match(page.text, /Вход в курс/);
  assert.match(page.headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/);
  assert.doesNotMatch(page.text, /<script|t\.me/);
  assert.match((await b.ask("/sign-in")).text, /Вход в курс/, "the language is remembered");
});

test("in the open it is https only, with cookies no neighbour can set or read", async () => {
  const deps = { pool, google: noGoogle, say: () => {} };
  assert.throws(() => webHandler({ ...deps, address: "http://my.uni.kz" }), /https/);
  assert.throws(() => webHandler({ ...deps, address: "https://uni.kz/course" }), /no path/);
  const open = await startWeb({ ...deps, address: "https://my.uni.kz" }, 0);
  const response = await fetch(`http://127.0.0.1:${(open.address() as any).port}/sign-in/google`, { redirect: "manual" });
  assert.match(response.headers.getSetCookie()[0]!, /^__Host-google=[\w.-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  open.closeAllConnections();
  open.close();
  assert.equal(SESSION_DAYS, 30);
});
