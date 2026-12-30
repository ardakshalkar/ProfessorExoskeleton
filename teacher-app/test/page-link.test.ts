/** A student's page from Telegram (MYC-4b): who opened it is proved by a signature, and which student that is by a code. */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";

import { botApi } from "@ainar/core/src/integrations/telegram-bot.ts";

import { letIn, waitingOf } from "../src/members.ts";
import { enterFrom, openedBy, untie } from "../src/page-link.ts";
import { setClassList, signedIn } from "../src/sign-in.ts";
import { asTeacher, sweep } from "../src/store.ts";
import { P, S, T } from "../src/texts.ts";
import { HAND_OVER, startWeb } from "../src/web.ts";
import { demoCourse } from "./demo-course.ts";
import { empty, initData, openDatabase, world } from "./fakes.ts";

const TOKEN = "123:the-bot";
const NOW = Date.parse("2027-02-10T10:00:00Z");
const PAGE = "https://my.uni.kz/telegram";
const RUN = "CSS-1-2027-SPRING";
const [ANNA, BORIS] = ["anna@uni.kz", "boris@uni.kz"];

let pool: Awaited<ReturnType<typeof openDatabase>>;
let server: Server;
let base: string;
const HOME = "https://my.uni.kz";
before(async () => {
  pool = await openDatabase();
  server = await startWeb({ pool, mailer: { send: async () => {} }, address: HOME, say: () => {}, now: () => NOW, botToken: TOKEN }, 0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.close();
});
const classOf = (...emails: string[]) =>
  setClassList(pool, { run_id: RUN, title: "AI", people: emails.map((email, i) => ({ student_id: `STUDENT-${i}`, email, snapshot: demoCourse(RUN, `STUDENT-${i}`, NOW) })) });
beforeEach(async () => {
  await empty(pool);
  for (const table of ["page_links", "sessions", "sign_in_codes", "mails", "courses", "joining", "members"]) await pool.query(`DELETE FROM app.${table}`);
  await classOf(ANNA, BORIS);
});

const codeIn = (text: string) => /\d{6}/.exec(text)![0];
const tieBy = async (w: ReturnType<typeof world>, person: string, email: string) => {
  await w.write(person, "/page");
  await w.write(person, email);
  await w.write(person, codeIn(w.mails.at(-1)!.text));
};
const who = (person: string, channel = "test") => ({ channel, person });
const telegramTie = (person: string, email: string) => pool.query("INSERT INTO app.page_links (channel, person, email) VALUES ('telegram', $1, $2)", [person, email]);
const post = (data: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/telegram`, { method: "POST", redirect: "manual", headers: { origin: HOME, ...headers }, body: new URLSearchParams({ data }) });
const get = (path: string, cookie = "") => fetch(base + path, { redirect: "manual", headers: { cookie } });

test("only what Telegram signed with this bot's token, lately, says who opened the page", () => {
  const good = initData(7, TOKEN, NOW);
  assert.equal(openedBy(good, TOKEN, NOW), "7");
  assert.equal(openedBy(good, "123:another", NOW), null);
  assert.equal(openedBy(good, TOKEN, NOW + 61 * 60_000), null, "an old one");
  assert.equal(openedBy(initData(7, TOKEN, NOW + 3_600_000), TOKEN, NOW), null, "one from the future");
  const changed = new URLSearchParams(good);
  changed.set("user", JSON.stringify({ id: 8 }));
  assert.equal(openedBy(changed.toString(), TOKEN, NOW), null);
  assert.equal(openedBy(`${good}&user=${encodeURIComponent('{"id":8}')}`, TOKEN, NOW), null, "a second user beside the first");
  assert.equal(openedBy(`${good}&hash=${"0".repeat(64)}`, TOKEN, NOW), null);
  const none = new URLSearchParams(good);
  none.delete("hash");
  for (const bad of [none.toString(), "", "hash=zz", "%%%", initData(7, TOKEN, NOW, { user: "null" }), initData(7, TOKEN, NOW, { user: "{" }), initData(7, TOKEN, NOW, { auth_date: "x" })]) {
    assert.equal(openedBy(bad, TOKEN, NOW), null, bad);
  }
});

test("once by a code in the chat, then a button that opens the page", async () => {
  const w = world(pool, PAGE);
  await w.write("a", "hello");
  assert.match(w.lastTo("a").text, /\/page/);
  await w.write("a", "/page");
  assert.equal(w.lastTo("a").text, P.askMail);
  await w.write("a", "not an address");
  assert.equal(w.lastTo("a").text, P.askMail);
  await w.write("a", " Anna@Uni.kz ");
  assert.equal(w.lastTo("a").text, P.askCode);
  assert.equal(w.mails[0]!.to, ANNA);
  await w.write("a", "000000" === codeIn(w.mails[0]!.text) ? "111111" : "000000");
  assert.equal(w.lastTo("a").text, P.wrong);
  assert.equal(await enterFrom(pool, who("a")), null);
  await w.write("a", codeIn(w.mails[0]!.text));
  assert.equal(w.lastTo("a").text, P.done(ANNA));
  assert.equal(w.lastTo("a").buttons![0]![0]!.webApp, PAGE);
  await w.write("a", "/start page");
  assert.equal(w.lastTo("a").text, P.tied(ANNA));
  assert.equal((await signedIn(pool, (await enterFrom(pool, who("a")))!))!.email, ANNA);
  assert.deepEqual(w.said, []);
});

test("an address that is not on the list gets the same words and no letter", async () => {
  const w = world(pool, PAGE);
  await w.write("x", "/page");
  await w.write("x", "stranger@uni.kz");
  assert.equal(w.lastTo("x").text, P.askCode);
  assert.deepEqual(w.mails, []);
  await w.write("x", "123456");
  assert.equal(w.lastTo("x").text, P.wrong);
});

test("a code is good only in the chat that asked for it", async () => {
  const w = world(pool, PAGE);
  await w.write("a", "/page");
  await w.write("a", ANNA);
  await w.write("thief", "/page");
  await w.write("thief", "nobody@uni.kz");
  await w.write("thief", codeIn(w.mails[0]!.text));
  assert.equal(w.lastTo("thief").text, P.wrong);
  assert.equal(await enterFrom(pool, who("thief")), null);
});

test("untying closes what is open; so does another account tied to the same address, and leaving the class list", async () => {
  const w = world(pool, PAGE);
  await tieBy(w, "a", ANNA);
  const first = (await enterFrom(pool, who("a")))!;
  await w.tap("a", "page:untie");
  assert.equal(w.lastTo("a").text, P.untied);
  assert.equal(await signedIn(pool, first), null);
  assert.equal(await enterFrom(pool, who("a")), null);

  await tieBy(w, "a", ANNA);
  const second = (await enterFrom(pool, who("a")))!;
  await tieBy(w, "new-phone", ANNA);
  assert.equal(await signedIn(pool, second), null);
  assert.equal(await enterFrom(pool, who("a")), null);
  const third = (await enterFrom(pool, who("new-phone")))!;

  await classOf(BORIS);
  assert.equal(await signedIn(pool, third), null);
  assert.equal(await enterFrom(pool, who("new-phone")), null);
  await w.write("new-phone", "/page");
  assert.equal(w.lastTo("new-phone").text, P.askMail);
  await w.write("new-phone", "/cancel");
  assert.equal(w.lastTo("new-phone").text, P.stopped);
  await sweep(pool);
  assert.deepEqual((await pool.query("SELECT * FROM app.page_links")).rows, [], "an address no course has is not kept");
});

test("/forget unties, for a student of a class, for a teacher and for one who has only the page", async () => {
  const w = world(pool, PAGE);
  await tieBy(w, "a", ANNA);
  await w.write("a", "/forget");
  assert.equal(w.lastTo("a").text, P.untied);

  await w.teacher("t");
  await tieBy(w, "t", BORIS);
  await w.write("t", "/forget");
  await w.tap("t", w.button("t"));
  assert.equal(w.lastTo("t").text, T.forgotten);
  assert.equal(await enterFrom(pool, who("t")), null);

  const teacher = await w.teacher("t2");
  await w.write("t2", "/new Class");
  const code = "BCDF2345";
  await pool.query("UPDATE app.classes SET join_code = $1", [code]);
  await w.write("s", code);
  await w.write("s", "Sam Student");
  await tieBy(w, "s", ANNA);
  await w.write("s", "/forget");
  assert.equal(w.lastTo("s").text, S.forgotten);
  assert.equal(await enterFrom(pool, who("s")), null);

  // Let into the class: asked first, and tied until they say so.
  await w.write("j", code);
  await w.write("j", "Jo Student");
  await asTeacher(pool, teacher.id, async (db) => letIn(db, (await waitingOf(db)).map((entry) => entry.id)));
  await tieBy(w, "j", BORIS);
  await w.write("j", "/forget");
  assert.ok(await enterFrom(pool, who("j")));
  await w.tap("j", "leave:all");
  assert.equal(await enterFrom(pool, who("j")), null);
});

test("without a students' site the bot knows no /page", async () => {
  const w = world(pool);
  await w.write("x", "/page");
  assert.equal(w.lastTo("x").text, T.invited);
});

test("another command, or a tap elsewhere, ends the asking and is itself obeyed", async () => {
  const w = world(pool, PAGE);
  await w.teacher("t");
  await w.write("t", "/page");
  await w.write("t", "/classes");
  assert.notEqual(w.lastTo("t").text, P.askMail);
  await w.write("t", ANNA).catch(() => {});
  assert.deepEqual(w.mails, [], "these words were for the assistant");
  await w.write("t", "/page");
  await w.tap("t", "no-such-card");
  await w.write("t", BORIS).catch(() => {});
  assert.deepEqual(w.mails, []);
});

test("opened from the button, the page is the student's own, and signing out is left to the chat", async () => {
  await telegramTie("7", ANNA);
  const opened = await post(initData(7, TOKEN, NOW));
  assert.equal(opened.status, 303);
  const cookie = opened.headers.getSetCookie().find((line) => line.startsWith("__Host-tg="))!;
  assert.match(cookie, /HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=43200/);
  const page = await get("/", cookie.split(";")[0]);
  const text = await page.text();
  assert.equal(page.status, 200);
  assert.match(text, /anna@uni\.kz/);
  assert.doesNotMatch(text, /boris|<script|sign-out/);
  assert.match(page.headers.get("content-security-policy")!, /frame-ancestors https:\/\/web\.telegram\.org;/);
  await untie(pool, who("7", "telegram"));
  const closed = await get("/", cookie.split(";")[0]);
  assert.equal(closed.status, 401);
  assert.doesNotMatch(await closed.text(), /anna/);
});

test("an account tied to nobody, a forged one and another site's form open nothing", async () => {
  await telegramTie("7", ANNA);
  for (const response of [await post(initData(8, TOKEN, NOW)), await post(initData(7, "1:other", NOW)), await post("")]) {
    assert.equal(response.status, 403);
    assert.ok(!response.headers.getSetCookie().some((line) => /(tg|me)=[\w-]{10}/.test(line)));
    assert.doesNotMatch(await response.text(), /anna/);
  }
  const foreign = await post(initData(7, TOKEN, NOW), { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  assert.deepEqual(foreign.headers.getSetCookie(), []);
});

test("only the hand-over page has scripts and a frame; the rest stays closed in a browser", async () => {
  const page = await get("/telegram");
  const policy = page.headers.get("content-security-policy")!;
  assert.match(policy, new RegExp(`script-src https://telegram\\.org/js/ 'sha256-${createHash("sha256").update(HAND_OVER).digest("base64").replace(/[+/]/g, "\\$&")}'`));
  assert.ok((await page.text()).includes(`<script>${HAND_OVER}</script>`));
  assert.match((await get("/sign-in")).headers.get("content-security-policy")!, /frame-ancestors 'none'/);
  assert.doesNotMatch((await get("/sign-in")).headers.get("content-security-policy")!, /script-src/);
});

test("Telegram is sent a page to open, not a tap, for such a button", async () => {
  let body: any;
  const api = botApi(TOKEN, { request: async (_m, _u, options) => ((body = JSON.parse(new TextDecoder().decode(options.body!))), { status: 200, body: '{"ok":true,"result":{}}', headers: {} }) as any });
  await api.send("7", "x", [[{ text: "Open", data: "page:open", webApp: PAGE }], [{ text: "No", data: "no" }]]);
  assert.deepEqual(body.reply_markup.inline_keyboard, [[{ text: "Open", web_app: { url: PAGE } }], [{ text: "No", callback_data: "no" }]]);
});
