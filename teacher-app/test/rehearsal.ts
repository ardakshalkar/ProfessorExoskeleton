/**
 * The first part of MYC-7: a whole class of invented students, all at once.
 *
 *     npm run rehearse
 *
 * What the tests cannot show, because their database has one connection and a
 * superuser: a real PostgreSQL with a plain login, a mail server that takes
 * three connections at a time as Microsoft 365 does, and sixty people signing
 * in together, by browser and by Telegram, while the professor sends again.
 *
 * Everything is its own and goes when it ends: a PostgreSQL in a temporary
 * folder on a free port, a mail server that only listens, a Telegram that is
 * a list in memory, a course made of the demo one. It reads no credential and
 * reaches no network. PG_BIN names the folder of `initdb` if it is not found.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "pg";

const scratch = mkdtempSync(join(tmpdir(), "rehearsal-"));
Object.assign(process.env, { AINAR_CONTACTS: join(scratch, "contacts.json"), AINAR_CONNECTIONS: join(scratch, "none.json"), AINAR_ROSTER_DIR: scratch, DSH_HOME: scratch });
const { Workspace } = await import("@ainar/core/src/workspace.ts");
const { coursePackage, planSend, sendCourse, withdrawCourse } = await import("@ainar/core/src/my-course-send.ts");
const { myCoursePage } = await import("@ainar/core/src/my-course-page.ts");
const { botApi } = await import("@ainar/core/src/integrations/telegram-bot.ts");
const { createBot } = await import("../src/bot.ts");
const { newHarnessKey } = await import("../src/harness.ts");
const { smtpMailer } = await import("../src/mail.ts");
const { asReader, schemaSql, sweep } = await import("../src/store.ts");
const { incomingOf, readUpdates, telegramMessenger } = await import("../src/telegram.ts");
const { startWeb } = await import("../src/web.ts");
const { createPageAssistant } = await import("../src/page-assistant.ts");
const { setPageAssistant, pageAssistant } = await import("@ainar/core/src/my-course-send.ts");
const { reply, words } = await import("./fakes.ts");
const { initData } = await import("./fakes.ts");

const RUN = "CSS-4008-2026-FALL";
const STUDENTS = 60;
const HOME = "https://my.uni.example";
const TOKEN = "1:invented";
const NOW = Date.parse("2026-12-01T09:00:00Z");
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const until = async (what: string, ready: () => unknown, ms = 30_000) => {
  for (const end = Date.now() + ms; !(await ready()); ) {
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
    await new Promise((go) => setTimeout(go, 20));
  }
};
const freePort = () =>
  new Promise<number>((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
  });

let failed = 0;
const stage = async (what: string, work: () => Promise<string | void>) => {
  const from = Date.now();
  try {
    const more = await work();
    console.log(`ok    ${what}${more ? `: ${more}` : ""} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${what}: ${String((error as Error).message).slice(0, 600)}`);
  }
};

// ---------------------------------------------------------------- PostgreSQL

const binOf = (): string => {
  const all = [process.env.PG_BIN ?? "", ...(process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":")];
  for (const root of ["C:/Program Files/PostgreSQL", "/usr/lib/postgresql"]) {
    if (existsSync(root)) all.push(...readdirSync(root).sort((a, b) => Number(b) - Number(a)).map((version) => join(root, version, "bin")));
  }
  const found = all.find((dir) => dir && (existsSync(join(dir, "initdb.exe")) || existsSync(join(dir, "initdb"))));
  if (!found) throw new Error("PostgreSQL's initdb was not found; set PG_BIN to its folder");
  return found;
};
const bin = binOf();
const data = join(scratch, "pg");
const pg = (program: string, ...args: string[]) => execFileSync(join(bin, program), args, { stdio: "ignore", timeout: 60_000 });
const dbPort = await freePort();
let stopDb = () => {};

// --------------------------------------------------------------- mail server

/** Takes letters and keeps them. A fourth connection at once is turned away. */
const letters: { to: string; text: string }[] = [];
let connections = 0;
let turnedAway = 0;
const mailServer = net.createServer((socket) => {
  socket.on("error", () => {});
  if (connections >= 3) {
    turnedAway += 1;
    return void socket.end("421 4.3.2 too many concurrent connections\r\n");
  }
  connections += 1;
  socket.on("close", () => (connections -= 1));
  let buffer = "";
  let inLetter = false;
  let to = "";
  socket.write("220 rehearsal\r\n");
  socket.on("data", (chunk) => {
    buffer += chunk.toString("latin1");
    for (;;) {
      const end = buffer.indexOf(inLetter ? "\r\n.\r\n" : "\r\n");
      if (end < 0) return;
      const said = buffer.slice(0, end);
      buffer = buffer.slice(end + (inLetter ? 5 : 2));
      if (inLetter) {
        inLetter = false;
        const at = said.indexOf("\r\n\r\n");
        const [head, body] = [said.slice(0, at), said.slice(at + 4)];
        const text = /transfer-encoding: base64/i.test(head)
          ? Buffer.from(body, "base64").toString("utf-8")
          : Buffer.from(body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1").toString("utf-8");
        // A letter takes a real server about this long.
        setTimeout(() => (letters.push({ to, text }), socket.write("250 taken\r\n")), 50);
      } else if (/^DATA/i.test(said)) (inLetter = true), socket.write("354 go on\r\n");
      else if (/^QUIT/i.test(said)) socket.end("221 bye\r\n");
      else {
        const rcpt = /^RCPT TO:<([^>]+)>/i.exec(said);
        if (rcpt) to = rcpt[1]!;
        socket.write("250 ok\r\n");
      }
    }
  });
});

const codeTo = async (email: string, after: number): Promise<string> => {
  let found: { text: string } | undefined;
  await until(`the letter to ${email}`, () => (found = letters.slice(after).find((letter) => letter.to === email)));
  return /\b\d{6}\b/.exec(found!.text)![0];
};

// ------------------------------------------------------------------ the class

/** The demo course with every student in it copied until there are enough, each copy with its own marks. */
const bigCourse = (): any => {
  const demo: any = new Workspace(here("../../workspace"), "flag").findRun(RUN);
  const out = structuredClone(demo);
  const students: string[] = demo.enrollments.filter((entry: any) => entry.role === "student").map((entry: any) => entry.student_id);
  const idKey: Record<string, string> = { enrollments: "enrollment_id", submissions: "submission_id", item_responses: "response_id", };
  for (let copy = 1; students.length * (copy + 1) <= STUDENTS; copy += 1) {
    const ids = new Set(students);
    for (const [name, key] of Object.entries(idKey)) {
      const mine = demo[name].filter((record: any) => ids.has(record.student_id) || ids.has(record.submission_id));
      for (const record of mine) ids.add(record[key]);
      for (const record of mine) {
        const text = JSON.stringify(record, (_, value) => (typeof value === "string" && ids.has(value) ? `${value}-X${copy}` : value));
        const made = JSON.parse(text);
        // Nobody's page is another's: each copy handed in at its own minute.
        if (made.submitted_at) made.submitted_at = new Date(Date.parse(made.submitted_at) - copy * 60_000).toISOString();
        out[name].push(made);
      }
    }
  }
  // The last homework graded in full, differently for each.
  out.evaluations = out.submissions
    .filter((entry: any) => entry.assessment_id === "ASSESSMENT-04")
    .flatMap((entry: any, i: number) =>
      [1, 2, 3, 4].map((n) => ({
        ...structuredClone(demo.evaluations[0]),
        evaluation_id: `EVAL-${i}-${n}`, submission_id: entry.submission_id, criterion_id: `CRIT-04-0${n}`,
        professor_decision: { ...demo.evaluations[0].professor_decision, score: (i * 7 + n * 5) % 26, comment: "PRIVATE-COMMENT" },
      })),
    );
  return out;
};

// ---------------------------------------------------------------------- people

interface Student {
  id: string;
  email: string;
  /** Their Telegram account. */
  account: number;
  cookies: Map<string, string>;
}
let base = "";
const times: number[] = [];
const visit = async (jar: Map<string, string>, path: string, form: Record<string, string> | null = null) => {
  const from = performance.now();
  const response = await fetch(base + path, {
    method: form ? "POST" : "GET",
    redirect: "manual",
    headers: { cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "), ...(form ? { origin: HOME } : {}) },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const text = await response.text();
  times.push(performance.now() - from);
  for (const line of response.headers.getSetCookie()) {
    const [, key, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    if (value) jar.set(key!, value);
    else jar.delete(key!);
  }
  return { status: response.status, to: response.headers.get("location"), text };
};

const byBrowser = async (student: Student) => {
  assert.equal((await visit(student.cookies, "/")).to, "/sign-in");
  const after = letters.length;
  // As people type it.
  assert.equal((await visit(student.cookies, "/sign-in", { email: ` ${student.email.toUpperCase()} ` })).to, "/sign-in/code");
  const code = await codeTo(student.email, after);
  assert.equal((await visit(student.cookies, "/sign-in/code", { code: `${code.slice(0, 3)} ${code.slice(3)}` })).to, "/", `${student.id} was not let in`);
};

const inbox: any[] = [];
const chats = new Map<number, any[]>();
let update = 0;
const telegram = {
  request: async (_method: string, url: string, { body }: any) => {
    const params = JSON.parse(new TextDecoder().decode(body));
    const answer = (result: unknown) => ({ status: 200, body: JSON.stringify({ ok: true, result }), headers: {} }) as any;
    if (url.endsWith("/getUpdates")) {
      for (let i = 0; i < 20 && !inbox.some((entry) => entry.update_id >= params.offset); i += 1) await new Promise((go) => setTimeout(go, 10));
      return answer(inbox.filter((entry) => entry.update_id >= params.offset).slice(0, 100));
    }
    if (url.endsWith("/sendMessage")) chats.set(Number(params.chat_id), [...(chats.get(Number(params.chat_id)) ?? []), params]);
    return answer({});
  },
};
const say = async (account: number, text: string): Promise<any> => {
  const before = chats.get(account)?.length ?? 0;
  inbox.push({ update_id: (update += 1), message: { message_id: update, from: { id: account, first_name: "S" }, chat: { id: account, type: "private" }, text } });
  await until(`the bot's answer to ${text.startsWith("/") ? text : "a message"}`, () => (chats.get(account)?.length ?? 0) > before);
  return chats.get(account)!.at(-1);
};
const byTelegram = async (student: Student) => {
  await say(student.account, "/page");
  const after = letters.length;
  await say(student.account, student.email);
  const answer = await say(student.account, await codeTo(student.email, after));
  assert.equal(answer.reply_markup?.inline_keyboard[0][0].web_app?.url, `${HOME}/telegram`, `${student.id} got no button: ${answer.text}`);
  await openFromTelegram(student);
};
const openFromTelegram = async (student: Student) => {
  const opened = await visit(student.cookies, "/telegram", { data: initData(student.account, TOKEN, NOW) });
  assert.equal(opened.to, "/", `${student.id}: ${opened.status}`);
};

// ------------------------------------------------------------------- the trial

let web: Awaited<ReturnType<typeof startWeb>> | undefined;
let pool: Pool | undefined;
let mailer: ReturnType<typeof smtpMailer> | undefined;
const stopping = new AbortController();
const complaints: string[] = [];
const began = Date.now();
try {
  pg("initdb", "-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync");
  pg("pg_ctl", "-D", data, "-w", "-l", join(scratch, "pg.log"), "-o", `-p ${dbPort} -h 127.0.0.1`, "start");
  stopDb = () => {
    stopDb = () => {};
    pg("pg_ctl", "-D", data, "-m", "immediate", "-w", "stop");
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  // Also when it ends by an error nobody caught, or is interrupted.
  process.once("exit", () => stopDb());
  process.once("SIGINT", () => process.exit(130));
  const root = new Pool({ host: "127.0.0.1", port: dbPort, user: "postgres", database: "postgres" });
  // As the README asks: an ordinary login that may make a role, and is no superuser.
  await root.query("CREATE ROLE site LOGIN CREATEROLE");
  await root.query("CREATE DATABASE site OWNER site");
  await root.end();
  pool = new Pool({ host: "127.0.0.1", port: dbPort, user: "site", database: "site" });
  const db = pool as any;

  await stage("a database from before this work takes the new tables, twice", async () => {
    await db.query(readFileSync(process.env.OLD_SCHEMA ?? here("./fixtures/schema-2026-12-22.sql"), "utf-8"));
    await db.query(schemaSql());
    await db.query(schemaSql());
  });

  await new Promise<void>((done) => mailServer.listen(0, "127.0.0.1", done));
  mailer = smtpMailer(`smtp://127.0.0.1:${(mailServer.address() as net.AddressInfo).port}`, "course@uni.example");
  const complain = (line: string) => void complaints.push(line);
  // It says back what it was asked, after a while, as a model would.
  const prompts: string[] = [];
  const assistant = createPageAssistant({
    pool: db, modelId: "claude-opus-5-6", say: complain, monthly: 2_500_000,
    model: async (params) => {
      prompts.push(JSON.stringify(params));
      await new Promise((done) => setTimeout(done, 400));
      return reply([words(`ANSWER TO ${String(params.messages.at(-1)!.content).split("\n").at(-1)}`)]);
    },
  });
  web = await startWeb({ pool: db, mailer, address: HOME, say: complain, now: () => NOW, botToken: TOKEN, assistant }, 0);
  base = `http://127.0.0.1:${(web.address() as net.AddressInfo).port}`;
  const api = botApi(TOKEN, telegram);
  const bot = createBot({
    pool: db, messenger: telegramMessenger(api, "demo_bot"), mailer, modelId: "claude-opus-5-6", say: complain, page: `${HOME}/telegram`,
    model: async () => { throw new Error("no model in a rehearsal"); },
  });
  let offset = 0;
  void readUpdates({
    api, offsets: { read: async () => offset, write: async (next) => (offset = next) }, say: complain, signal: stopping.signal,
    handle: (entry) => { const incoming = incomingOf(entry, "demo_bot"); if (incoming) void bot.receive(incoming); },
  });

  const course = bigCourse();
  const ids: string[] = course.enrollments.filter((entry: any) => entry.role === "student").map((entry: any) => entry.student_id);
  const roster: Record<string, any> = Object.fromEntries(ids.map((id, i) => [id, { name: `Secret Name ${i}`, email: `student${i + 1}@uni.example` }]));
  const students: Student[] = ids.map((id, i) => ({ id, email: roster[id].email, account: 1000 + i, cookies: new Map() }));
  process.env.REHEARSAL_KEY = await newHarnessKey(db, "rehearsal");
  const connection = { name: "student-pages", type: "student-pages", baseUrl: base, tokenEnv: "REHEARSAL_KEY" } as any;

  let current = coursePackage(course, RUN, roster, NOW);
  const send = async () => {
    current = coursePackage(course, RUN, roster, NOW);
    const plan = await planSend(current, connection);
    await sendCourse(current, plan.code, connection);
    return plan;
  };
  const drawn = (pack: typeof current, student: Student) => {
    const mine = pack.people.find((person) => person.student_id === student.id);
    if (!mine) return null;
    return myCoursePage(mine.snapshot, {
      lang: "en", now: NOW, switchTo: "/?lang=ru",
      account: { email: student.email, ...(student.cookies.has("__Host-tg") ? {} : { signOut: "/sign-out" }) },
    });
  };
  const seesOwn = async (student: Student) => {
    const page = await visit(student.cookies, "/");
    assert.equal(page.status, 200, `${student.id}: ${page.status}`);
    assert.ok(page.text === drawn(current, student), `${student.id} does not see exactly their own page`);
    for (const other of students) if (other.id !== student.id) assert.ok(!page.text.includes(`>${other.email}`), `${student.id} sees ${other.id}`);
  };

  await stage("the professor sends the class", async () => {
    const plan = await send();
    assert.equal(plan.fresh.length, STUDENTS);
    const kept = JSON.stringify((await db.query("SELECT * FROM app.course_people")).rows);
    assert.ok(!/Secret Name|PRIVATE-COMMENT/.test(kept), "a name or a comment reached the site");
    const different = new Set(current.people.map(({ snapshot: { student_id: _, ...said } }) => JSON.stringify(said))).size;
    const graded = current.people.filter((person) => person.snapshot.work.some((entry) => entry.state === "graded")).length;
    assert.equal(graded, 40);
    return `${plan.fresh.length} students, ${different} different pages, ${graded} with marks`;
  });

  await stage("everybody signs in at once, 40 in a browser and 20 from Telegram", async () => {
    const done = await Promise.allSettled(students.map((student, i) => (i < 40 ? byBrowser(student) : byTelegram(student))));
    const bad = done.filter((entry) => entry.status === "rejected") as PromiseRejectedResult[];
    if (bad.length) throw new Error(`${bad.length} of ${STUDENTS} did not get in, the mail server turned ${turnedAway} away; the first: ${bad[0]!.reason.message}`);
    return `${letters.length} letters, ${turnedAway} turned away`;
  });

  await stage("each sees exactly their own page", async () => {
    await Promise.all(students.map(seesOwn));
  });

  await stage("the same student both ways, on two devices", async () => {
    const telephone = { ...students[0]!, cookies: new Map() };
    await byTelegram(telephone);
    await Promise.all([seesOwn(telephone), seesOwn(students[0]!)]);
  });

  await stage("everybody asks the assistant at once, one of them ten times; each reads their own answer", async () => {
    await setPageAssistant(connection, RUN, 2);
    const path = `/course/${RUN}/ask`;
    const asks = students.map((student, i) => visit(student.cookies, path, { words: `question-${i}.` }));
    const again = Array.from({ length: 9 }, () => visit(new Map(students[0]!.cookies), path, { words: "question-0." }));
    await Promise.all([...asks, ...again]);
    await assistant.settled();
    await Promise.all(students.map(async (student, i) => {
      const { text } = await visit(student.cookies, path);
      assert.ok(text.includes(`ANSWER TO question-${i}.`), `${student.id} has no answer`);
      assert.equal(new Set(text.match(/question-\d+\./g)).size, 1, `${student.id} reads somebody else's`);
    }));
    const state = await pageAssistant(connection, RUN);
    const { rows } = await db.query("SELECT max(used)::int AS most, sum(used)::int AS n FROM app.page_use");
    assert.ok(rows[0].most <= 2, `a limit of 2, and ${rows[0].most} asked`);
    assert.equal(rows[0].n, prompts.length);
    assert.equal(state.tokens, prompts.length * 1_500, "what was set aside is not all given back");
    assert.ok(!/Secret Name|PRIVATE-COMMENT|@uni|STUDENT-/.test(prompts.join("")), "a name, an address or a comment reached the model");
    // Off again: the stages below compare the pages with those the professor previews.
    await setPageAssistant(connection, RUN, null);
    assert.equal((await visit(students[1]!.cookies, path)).status, 404);
    return `${prompts.length} calls for ${asks.length + again.length} presses`;
  });

  await stage("strangers get nothing", async () => {
    const jar = new Map<string, string>();
    const before = letters.length;
    assert.equal((await visit(jar, "/sign-in", { email: "stranger@uni.example" })).to, "/sign-in/code");
    await say(5000, "/page");
    await say(5000, "stranger@uni.example");
    assert.equal((await visit(jar, "/telegram", { data: initData(5000, TOKEN, NOW) })).status, 403);
    assert.equal((await visit(jar, "/telegram", { data: initData(students[45]!.account, "2:other", NOW) })).status, 403);
    assert.equal((await visit(students[1]!.cookies, "/course/CSS-9999-2026-FALL")).status, 404);
    assert.equal(letters.length, before);
  });

  await stage("the database, asked for everything as one student, gives one row", async () => {
    const rows = await asReader(db, students[7]!.email, async (client) => (await client.query<any>("SELECT student_id FROM app.course_people")).rows);
    assert.deepEqual(rows, [{ student_id: students[7]!.id }]);
    // The pool's connections go back to their own login after it.
    assert.equal((await db.query("SELECT current_user AS me")).rows[0].me, "site");
  });

  await stage("a code pressed twice lets in once; five wrong tries end it, also at the same moment", async () => {
    const jar = new Map<string, string>();
    let after = letters.length;
    await visit(jar, "/sign-in", { email: students[2]!.email });
    let code = await codeTo(students[2]!.email, after);
    const both = await Promise.all([1, 2].map(() => visit(new Map(jar), "/sign-in/code", { code })));
    assert.equal(both.filter((entry) => entry.to === "/").length, 1);
    after = letters.length;
    await visit(jar, "/sign-in", { email: students[3]!.email });
    code = await codeTo(students[3]!.email, after);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
    await Promise.all(Array.from({ length: 20 }, () => visit(new Map(jar), "/sign-in/code", { code: wrong })));
    assert.equal((await visit(jar, "/sign-in/code", { code })).to, null);
  });

  await stage("marks corrected and sent again while everybody reads", async () => {
    const before = current;
    let sending = true;
    let reads = 0;
    const readers = students.map(async (student) => {
      while (sending) {
        const page = await visit(student.cookies, "/");
        reads += 1;
        assert.equal(page.status, 200, `${student.id}: ${page.status} in the middle of a send`);
        assert.ok(page.text === drawn(before, student) || page.text === drawn(current, student), `${student.id} saw half of a send`);
      }
    });
    const all = Promise.allSettled(readers);
    const mark = course.evaluations[0];
    try {
      mark.professor_decision.score = mark.professor_decision.score === 7 ? 6 : 7;
      // `send` makes it `current` before it goes, so either may be read meanwhile.
      const plan = await send();
      assert.equal(plan.changed.length, 1);
      assert.equal(plan.same.length, STUDENTS - 1);
    } finally {
      sending = false;
    }
    const bad = (await all).find((entry) => entry.status === "rejected") as PromiseRejectedResult | undefined;
    if (bad) throw bad.reason;
    await Promise.all(students.map(seesOwn));
    return `${reads} pages read meanwhile`;
  });

  await stage("a student who left is out at once, both ways; the rest stay", async () => {
    const [browser, account] = [students[5]!, students[50]!];
    for (const gone of [browser, account]) course.enrollments.find((entry: any) => entry.student_id === gone.id).status = "dropped";
    const plan = await send();
    assert.equal(plan.leaving.length, 2);
    assert.equal((await visit(new Map(browser.cookies), "/")).to, "/sign-in");
    assert.equal((await visit(new Map(account.cookies), "/")).status, 401);
    assert.equal((await visit(new Map(), "/telegram", { data: initData(account.account, TOKEN, NOW) })).status, 403);
    await Promise.all(students.filter((student) => ![browser, account].includes(student)).map(seesOwn));
  });

  await stage("the course is taken down: nobody is in, and nothing of theirs is kept", async () => {
    await withdrawCourse(connection, RUN);
    for (const student of [students[1]!, students[45]!]) assert.notEqual((await visit(new Map(student.cookies), "/")).status, 200);
    const holding = async () => {
      const tables = (await db.query("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'app'")).rows;
      const out: string[] = [];
      for (const { name } of tables) if (JSON.stringify((await db.query(`SELECT * FROM app.${name}`)).rows).includes("@uni.example")) out.push(name);
      return out;
    };
    await db.query("UPDATE app.page_links SET asking_until = NULL");
    await sweep(db);
    const now = await holding();
    // The day after: what limits letters and codes has run out.
    await db.query("UPDATE app.mails SET at = at - interval '8 days'");
    await db.query("UPDATE app.sign_in_codes SET until = until - interval '8 days'");
    await db.query("UPDATE app.sessions SET until = until - interval '40 days'");
    await sweep(db);
    assert.deepEqual(await holding(), []);
    return now.length ? `addresses stay for a while in ${now.join(", ")}` : "";
  });

  await stage("nothing went wrong unnoticed", async () => assert.deepEqual([...new Set(complaints)], []));
  times.sort((a, b) => a - b);
  const at = (part: number) => Math.round(times[Math.floor(times.length * part)]!);
  console.log(`\n${times.length} requests: half within ${at(0.5)} ms, 95% within ${at(0.95)} ms, the slowest ${Math.round(times.at(-1)!)} ms. ${Math.round((Date.now() - began) / 1000)} s in all.`);
} finally {
  stopping.abort();
  web?.closeAllConnections();
  web?.close();
  mailer?.close?.();
  mailServer.close();
  await pool?.end().catch(() => {});
  stopDb();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
