import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";

import { PGlite } from "@electric-sql/pglite";

import { accountOf } from "../src/allowance.ts";
import { sendWaiting } from "../src/bot.ts";
import { addressIn, domainIn } from "../src/mail.ts";
import { classCodeIn, letIn, membershipsOf, newClassCode, useOne, waitingOf } from "../src/members.ts";
import { tick } from "../src/schedule.ts";
import { asStudent, asTeacher, classesOf, schemaSql, studentsOf } from "../src/store.ts";
import { S, T } from "../src/texts.ts";
import { MORNING, call, empty, openDatabase, reply, words, world } from "./fakes.ts";

let pool: Awaited<ReturnType<typeof openDatabase>>;
before(async () => void (pool = await openDatabase()));
after(() => pool.close());
beforeEach(() => empty(pool));

/** A teacher `a` with the class 7А, its code, and ways to bring students. */
const school = async (tokens = 500_000) => {
  const w = world(pool);
  const teacher = await w.teacher("a", tokens);
  await w.write("a", "/new 7А");
  await w.write("a", "/code");
  const cls = async () => (await asTeacher(pool, teacher.id, classesOf))[0]!;
  const code = (await cls()).join_code!;
  const knock = async (person: string, name: string) => {
    await w.write(person, `/start ${code}`);
    await w.write(person, name);
  };
  const acceptAll = async () =>
    asTeacher(pool, teacher.id, async (db) => letIn(db, (await waitingOf(db)).map((entry) => entry.id)));
  const member = async (person: string) => (await membershipsOf(pool, { channel: "test", person }))[0]!;
  const to = (chat: string) => w.sent.filter((entry) => entry.chat === chat).map((entry) => entry.text);
  /** Tap the button with this label among those last shown to `person`. */
  const press = (person: string, label: string | RegExp) => {
    const shown = w.sent.filter((entry) => entry.chat === person && entry.buttons?.length).at(-1)!.buttons!.flat();
    return w.tap(person, shown.find((entry) => (typeof label === "string" ? entry.text === label : label.test(entry.text)))!.data);
  };
  return { ...w, account: teacher, cls, code, knock, acceptAll, member, to, press };
};

test("a student knocks with a code, and is nobody until the teacher says so", async () => {
  const w = await school();
  await w.write("a", "/deadline 28.12 18:00 Эссе");
  await w.write("s", w.code.toLowerCase().replace(/^(.{4})/, "$1-")); // typed off the board
  assert.equal(w.lastTo("s").text, S.hello("7А"));
  await w.write("s", "Анна Ким");
  assert.equal(w.lastTo("s").text, S.waiting("7А"));
  assert.match(w.lastTo("a").text, /Анна Ким/);
  for (const attempt of ["/deadlines", "/ask можно?", "объясни дроби"]) {
    await w.write("s", attempt);
    assert.equal(w.lastTo("s").text, S.waiting("7А"));
  }
  const waiting = await w.member("s");
  assert.deepEqual(await asStudent(pool, waiting.id, async (db) => (await db.query("SELECT title FROM app.classes")).rows), []);
  await w.write("a", "/post Привет");
  assert.equal(w.lastTo("a").text, T.nobody("7А"));

  await w.press("a", "✓ Анна Ким");
  assert.equal(w.lastTo("s").text, S.joined("7А"));
  await w.write("s", "/deadlines");
  assert.match(w.lastTo("s").text, /Эссе — пн, 28 декабря/);
  assert.equal(w.asked.length, 0);
});

test("a name of the list is no key: it waits too, takes its place, and a second one is flagged", async () => {
  const w = await school();
  await w.write("a", "/students Анна Ким, Борис");
  await w.knock("s", "анна ким");
  assert.equal((await w.member("s")).state, "waiting");
  await w.acceptAll();
  await w.knock("x", "Анна Ким");
  w.time.now = new Date(MORNING.getTime() + 3_600_000);
  await w.write("a", "/requests");
  assert.match(w.lastTo("a").text, /⚠/);
  assert.ok(!w.lastTo("a").buttons!.flat().some((entry) => /всех/.test(entry.text)));
  assert.equal(w.lastTo("x").text, S.waiting("7А")); // and is not told why
  await w.press("a", /✓/);
  const cls = await w.cls();
  const roster = await asTeacher(pool, w.account.id, (db) => studentsOf(db, cls.id));
  assert.deepEqual(roster.map((entry) => [entry.name, Boolean(entry.member_id)]), [["Анна Ким", true], ["Анна Ким (2)", true], ["Борис", false]]);
});

test("one refused may not knock again that day; one removed is out", async () => {
  const w = await school();
  await w.knock("s", "Шутник");
  await w.press("a", "✕");
  assert.equal(w.lastTo("s").text, S.refused("7А"));
  await w.write("s", `/start ${w.code}`);
  assert.equal(w.lastTo("s").text, S.refused("7А"));
  await w.knock("b", "Борис");
  await w.acceptAll();
  await w.write("a", "/remove Борис");
  await w.press("a", T.remove);
  assert.equal(w.lastTo("b").text, S.removed("7А"));
  await w.write("b", "/deadlines");
  assert.equal(w.lastTo("b").text, T.invited);
});

test("a changed code and a closed class let nobody in, and guessing ends", async () => {
  const w = await school();
  await w.press("a", T.newCode);
  await w.write("s", `/start ${w.code}`);
  assert.equal(w.lastTo("s").text, S.noSuchClass);
  await w.write("t", `/start ${(await w.cls()).join_code}`);
  await w.press("a", T.closeCode);
  await w.write("t", "Тимур"); // was on the way in
  assert.equal((await pool.query("SELECT 1 FROM app.members")).rows.length, 0);
  for (let at = 0; at < 10; at += 1) await w.write("s", "/start BCDF2345");
  assert.equal(w.lastTo("s").text, S.tooManyCodes);
  assert.equal(classCodeIn("привет"), null);
  assert.equal(classCodeIn(newClassCode())!.length, 8);
});

test("a message goes to each student and the group once, and the teacher reads who was not reached", async () => {
  const w = await school();
  for (const [person, name] of [["s1", "Анна"], ["s2", "Борис"], ["s3", "Вера"]] as const) await w.knock(person, name);
  await w.acceptAll();
  await w.link("a", "group");
  w.failing.set("s2", new w.Blocked("Forbidden"));
  await w.write("a", "/post Принесите тетради");
  assert.match(w.lastTo("a").text, /лично: 3, общий чат/);
  await w.press("a", T.send);
  assert.equal(w.lastTo("s1").text, T.toStudent("7А", "Принесите тетради"));
  assert.equal(w.lastTo("group").text, "Принесите тетради");
  assert.equal(w.to("s3").filter((text) => /тетради/.test(text)).length, 1);
  assert.match(w.lastTo("a").text, /Дошло: 3 из 4[\s\S]*Борис: закрыл/);
});

test("a server that stopped halfway goes on with the rest, repeats nobody, and says whose fate is unknown", async () => {
  const w = await school();
  for (const person of ["s1", "s2", "s3"]) await w.knock(person, person.toUpperCase());
  await w.acceptAll();
  await w.write("a", "/post Привет");
  const slow = Object.assign(new Error("Too Many Requests"), { retryAfter: 5 });
  w.failing.set("s2", slow);
  await w.press("a", T.send);
  assert.ok(!/Дошло|Отправлено/.test(w.lastTo("a").text), "not reported while some wait");
  w.failing.clear();
  // s2 was being sent to when the server stopped, ten minutes ago.
  await pool.query("UPDATE app.deliveries SET state = 'sending', at = now() - interval '10 minutes' WHERE chat = 's2'");
  await tick(w, w.time.now);
  await tick(w, w.time.now);
  const got = (chat: string) => w.to(chat).filter((text) => text.endsWith("\nПривет")).length;
  assert.deepEqual([got("s1"), got("s2"), got("s3")], [1, 0, 1]);
  assert.equal(w.to("a").filter((text) => /Дошло: 2 из 3/.test(text)).length, 1);
});

test("two senders at once send one copy", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("a", "/post Привет");
  await Promise.all([w.press("a", T.send), sendWaiting(w, w.account, w.time.now), sendWaiting(w, w.account, w.time.now)]);
  assert.equal(w.to("s").filter((text) => text.endsWith("\nПривет")).length, 1);
});

test("reminders reach students in private under the standing order", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("a", "/auto");
  await w.press("a", T.yes);
  await w.write("a", "/deadline 28.12 18:00 Эссе");
  w.time.now = new Date("2026-12-26T13:00:00Z");
  await tick(w, w.time.now);
  await tick(w, w.time.now);
  assert.equal(w.to("s").filter((text) => /Напоминание/.test(text)).length, 1);
});

test("a question goes to the teacher, and the answer back after they confirm it", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("s", "/ask Можно в среду?");
  assert.match(w.lastTo("a").text, /Анна[\s\S]*Можно в среду\?/);
  await w.press("a", T.answer);
  await w.write("a", "Да, до 18:00");
  assert.equal(w.to("s").filter((text) => /до 18:00/.test(text)).length, 0);
  await w.press("a", T.send);
  assert.match(w.lastTo("s").text, /Можно в среду\?»:\nДа, до 18:00/);
  // The answer was one message: the next is the assistant's again. A late one is too.
  w.answers.push(reply([words("Ок.")]), reply([words("Ок.")]));
  await w.write("a", "спасибо");
  await w.write("s", "/ask Ещё?");
  await w.press("a", T.answer);
  w.time.now = new Date(MORNING.getTime() + 3_600_000);
  await w.write("a", "составь план");
  assert.equal(w.asked.length, 2);
  for (let at = 0; at < 9; at += 1) await w.write("s", "/ask Ещё?");
  assert.equal(w.lastTo("s").text, S.enoughQuestions);
});

test("a proved address on the domain opens the door, and nothing else does", async () => {
  const w = await school();
  await w.write("a", "/domain gmail.com");
  assert.equal(w.lastTo("a").text, T.domainPublic);
  await w.write("a", "/domain @Uni.kz");
  await w.knock("s", "Анна Ким");
  assert.equal(w.lastTo("s").text, S.askMail("uni.kz"));
  await w.write("s", "anna@evil-uni.kz");
  assert.equal(w.mails.length, 0);
  await w.write("s", "Anna@uni.kz");
  assert.equal(w.mails[0]!.to, "anna@uni.kz");
  const code = /\d{6}/.exec(w.mails[0]!.text)![0];
  assert.ok(!JSON.stringify((await pool.query("SELECT * FROM app.joining")).rows).includes(code));
  const wrong = code === "000000" ? "000001" : "000000";
  await w.write("s", wrong);
  assert.equal(w.lastTo("s").text, S.wrongMailCode);
  await w.write("s", code);
  assert.equal(w.lastTo("s").text, S.joined("7А"));
  assert.match(w.lastTo("a").text, /Анна Ким \(anna@uni\.kz\)/);

  // The same mailbox is one student; five wrong tries end a code; a day has three letters.
  await w.knock("x", "Анна Ким");
  await w.write("x", "anna@uni.kz");
  await w.write("x", /\d{6}/.exec(w.mails.at(-1)!.text)![0]);
  assert.equal(w.lastTo("x").text, S.mailTaken);
  await w.write("x", "boris@uni.kz");
  const right = /\d{6}/.exec(w.mails.at(-1)!.text)![0];
  for (let at = 0; at < 5; at += 1) await w.write("x", right === "000000" ? "000001" : "000000");
  await w.write("x", right);
  assert.equal(w.lastTo("x").text, S.wrongMailCode);
  await w.write("x", "boris@uni.kz");
  await w.write("x", "boris@uni.kz");
  assert.equal(w.lastTo("x").text, S.enoughMails);
  await w.write("x", "/skip");
  assert.equal((await w.member("x")).state, "waiting");
});

test("a code sent before the teacher changed the domain does not open the door", async () => {
  const w = await school();
  await w.write("a", "/domain uni.kz");
  await w.knock("s", "Анна");
  await w.write("s", "anna@uni.kz");
  await w.write("a", "/domain school.kz");
  await w.write("s", /\d{6}/.exec(w.mails[0]!.text)![0]);
  assert.equal(w.lastTo("s").text, S.askMail("school.kz"));
  assert.equal((await pool.query("SELECT 1 FROM app.members")).rows.length, 0);
});

test("addresses and domains are read strictly", () => {
  for (const bad of ["a@b@uni.kz", "a@uni.kz\nbcc: x@y.z", "a@sub.uni.kz", "a@uni.kz.evil.com", "a b@uni.kz", "<a@uni.kz>", "a@uni.kz,b@uni.kz", "a+1@uni.kz", "@uni.kz"]) {
    assert.equal(addressIn(bad, "uni.kz"), null, bad);
  }
  assert.equal(addressIn(" A.Kim@UNI.kz ", "uni.kz"), "a.kim@uni.kz");
  assert.deepEqual([domainIn("@Uni.kz"), domainIn("mail.ru"), domainIn("uni"), domainIn("uni.kz evil.kz")], ["uni.kz", "public", null, null]);
});

test("the students' assistant is off until the teacher turns it on, and knows no names", async () => {
  const w = await school();
  await w.write("a", "/students Борис Тайный");
  await w.knock("s", "Анна Ким");
  await w.acceptAll();
  await w.write("s", "объясни дроби");
  assert.equal(w.lastTo("s").text, S.noHelper);
  await w.write("a", "/about Оценка: 40% экзамен");
  await w.write("a", "/helper 2");
  assert.equal((await w.cls()).helper_limit, null);
  await w.press("a", T.yes);
  assert.equal(w.lastTo("s").text, T.toStudent("7А", S.helperOn));

  w.answers.push(reply([words("Дробь — это часть.")]), new Error("сеть"), reply([words("Ещё пример.")]));
  await w.write("s", "объясни дроби");
  assert.equal(w.lastTo("s").text, "Дробь — это часть.");
  assert.equal(w.asked[0]!.tools, undefined);
  assert.match(JSON.stringify(w.asked[0]), /40% экзамен/);
  assert.doesNotMatch(JSON.stringify(w.asked[0]), /Анна|Борис/);
  await w.write("s", "ещё"); // failed: not counted
  assert.equal(w.lastTo("s").text, S.helperAway);
  await w.write("s", "ещё");
  await w.write("s", "ещё");
  assert.equal(w.lastTo("s").text, S.enoughToday(2));
  assert.equal((await accountOf(pool, w.account.id, MORNING)).balance, 500_000 - 2 * 1_500);

  // One who comes later is told who reads their words, too.
  await w.knock("late", "Поздний");
  await w.write("a", "/requests");
  await w.press("a", /Поздний/);
  assert.equal(w.lastTo("late").text, S.joined("7А", true));

  // The teacher sees how much, never what; and their own assistant is not told either.
  await w.write("a", "/helper");
  assert.match(w.lastTo("a").text, /вопросов 2, учеников 1[\s\S]*3\s000/);
  w.answers.push(reply([words("Да.")]));
  await w.write("a", "как дела у класса?");
  assert.doesNotMatch(JSON.stringify(w.asked.at(-1)), /дроби/);
  await assert.rejects(asTeacher(pool, w.account.id, (db) => db.query("SELECT * FROM app.student_turns")), /permission denied/);
});

test("students cannot spend the part kept for the teacher", async () => {
  const w = await school(20_000);
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("a", "/helper 5");
  await w.press("a", T.yes);
  await accountOf(pool, w.account.id, MORNING); // the month's refill comes first
  await pool.query("UPDATE app.accounts SET balance = 9000"); // 4000 of them are kept
  await w.write("s", "вопрос");
  assert.equal(w.lastTo("s").text, S.helperAway);
  assert.equal(w.asked.length, 0);
});

test("a day's limit holds for two at once", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  const member = await w.member("s");
  const got = await Promise.all([1, 2, 3].map(() => useOne(pool, member, "helper", "2026-12-22", 2)));
  assert.equal(got.filter(Boolean).length, 2);
});

test("a student's role sees one class and its own words, and writes nothing else", async () => {
  const w = await school();
  await w.write("a", "/deadline 28.12 Эссе");
  await w.write("a", "/new 8Б");
  await w.write("a", "/deadline 28.12 Тайна");
  await w.knock("s", "Анна");
  await w.knock("t", "Тимур");
  await w.acceptAll();
  const [s, t] = [await w.member("s"), await w.member("t")];
  await asStudent(pool, t.id, (db) => db.query("INSERT INTO app.student_turns (member_id, asked, answered) VALUES ($1, 'q', 'a')", [t.id]));
  const as = (sql: string, values: unknown[] = []) => asStudent(pool, s.id, async (db) => (await db.query<any>(sql, values)).rows);
  assert.deepEqual(await as("SELECT title FROM app.classes"), [{ title: "7А" }]);
  assert.deepEqual(await as("SELECT title FROM app.deadlines"), [{ title: "Эссе" }]);
  assert.deepEqual(await as("SELECT id FROM app.members"), [{ id: s.id }]);
  assert.deepEqual(await as("SELECT * FROM app.student_turns"), []);
  await assert.rejects(as("INSERT INTO app.student_turns (member_id, asked, answered) VALUES ($1, 'q', 'a')", [t.id]), /row-level security/);
  for (const sql of ["SELECT * FROM app.students", "SELECT name FROM app.members", "SELECT group_chat FROM app.classes", "SELECT * FROM app.teachers", "SELECT * FROM app.turns", "UPDATE app.deadlines SET title = 'x'"]) {
    await assert.rejects(as(sql), /permission denied/, sql);
  }
});

test("another teacher can neither let in, answer nor remove", async () => {
  const w = await school();
  const b = await w.teacher("b");
  await w.knock("s", "Анна");
  const { id } = await w.member("s");
  assert.deepEqual(await asTeacher(pool, b.id, (db) => letIn(db, [id])), []);
  await w.tap("b", w.button("a"));
  assert.equal(w.lastTo("b").text, T.stale);
  assert.equal((await w.member("s")).state, "waiting");
  await w.tap("x", `leave:${id}`); // nor can a stranger use a student's button
  assert.equal(w.lastTo("x").text, T.stale);
});

test("leaving erases the student's words and address, and keeps the teacher's list", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("a", "/post Привет");
  await w.press("a", T.send);
  await w.write("s", "/forget");
  await w.press("s", T.remove);
  for (const table of ["members", "student_turns", "deliveries", "joining"]) {
    assert.equal((await pool.query(`SELECT 1 FROM app.${table}`)).rows.length, 0, table);
  }
  assert.equal((await pool.query("SELECT 1 FROM app.students")).rows.length, 1);
});

test("thirty at the door are one message, and the rest are not forgotten", async () => {
  const w = await school();
  const before = w.to("a").length;
  for (let at = 0; at < 6; at += 1) await w.knock(`s${at}`, `Ученик ${at}`);
  assert.equal(w.to("a").length, before + 1);
  w.time.now = new Date(MORNING.getTime() + 11 * 60_000);
  await tick(w, w.time.now);
  assert.match(w.to("a").find((text) => /Ученик 5/.test(text)) ?? "", /Ученик 0/);
  await w.press("a", T.acceptAll(6));
  assert.equal(w.lastTo("s5").text, S.joined("7А"));
});

test("a teacher can try the student's side and come back", async () => {
  const w = await school();
  await w.write("a", `/start ${w.code}`);
  await w.write("a", "Я сам");
  await w.press("a", /✓ Я сам/);
  await w.write("a", "/help");
  assert.match(w.lastTo("a").text, /Вы в классе/);
  await w.write("a", "/teacher");
  await w.write("a", "/classes");
  assert.match(w.lastTo("a").text, /7А — учеников: 1, вошли: 1/);
});

test("the assistant proposes a message where students joined and no group is linked", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  const { id } = await w.cls();
  w.answers.push(reply([call("propose_message", { class_id: id, text: "Тест в среду" })]), reply([words("Вот.")]));
  await w.write("a", "напиши про тест");
  assert.equal(w.to("s").filter((text) => /Тест/.test(text)).length, 0);
  await w.press("a", T.send);
  assert.match(w.lastTo("s").text, /Тест в среду/);
});

test("a teacher who does not hear is not told to send again, and an accepted student hears anyway", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  const accept = w.button("a");
  w.failing.set("a", new Error("network"));
  await w.tap("a", accept);
  assert.equal(w.lastTo("s").text, S.joined("7А"));
  w.failing.clear();
  await w.write("a", "/post Привет");
  const send = w.button("a");
  w.failing.set("a", new Error("network"));
  await w.tap("a", send);
  w.failing.clear();
  assert.ok(!w.to("a").includes(T.failed) || w.to("a").lastIndexOf(T.failed) < w.to("a").findIndex((text) => /Привет/.test(text)));
  await tick(w, w.time.now);
  assert.equal(w.lastTo("a").text, T.posted("7А"));
  assert.equal(w.to("s").filter((text) => text.endsWith("\nПривет")).length, 1);
});

test("one refused does not come in by /forget and an email", async () => {
  const w = await school();
  await w.write("a", "/domain uni.kz");
  await w.knock("s", "Шутник");
  await w.write("s", "/skip");
  await w.press("a", "✕");
  await w.write("s", "/forget");
  assert.equal(w.lastTo("s").text, S.forgotten);
  await w.write("s", `/start ${w.code}`);
  assert.equal(w.lastTo("s").text, S.refused("7А"));
  assert.equal((await w.member("s")).name, "—");
});

test("a reminder waiting to be sent is dropped with its deadline or its order", async () => {
  for (const change of ["DELETE FROM app.deadlines", "UPDATE app.deadlines SET due_at = due_at + interval '1 day'", "UPDATE app.classes SET auto_remind = FALSE"]) {
    await empty(pool);
    const w = await school();
    await w.knock("s", "Анна");
    await w.acceptAll();
    await w.write("a", "/auto");
    await w.press("a", T.yes);
    await w.write("a", "/deadline 28.12 18:00 Эссе");
    w.time.now = new Date("2026-12-26T13:00:00Z");
    w.failing.set("s", Object.assign(new Error("slow down"), { retryAfter: 5 }));
    await tick(w, w.time.now);
    w.failing.clear();
    await pool.query(change);
    await tick(w, w.time.now);
    assert.equal(w.to("s").filter((text) => /28 декабря/.test(text)).length, 0, change);
  }
});

test("someone's student can become a teacher by invitation", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.teacher("s");
  await w.write("s", "/new Моя");
  assert.equal(w.lastTo("s").text, T.classMade("Моя"));
});

test("an answer that is too long can be shortened, and never goes to the model", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("s", "/ask Можно?");
  await w.press("a", T.answer);
  await w.write("a", "д".repeat(3001));
  assert.equal(w.lastTo("a").text, T.tooLong);
  await w.write("a", "Да");
  await w.press("a", T.send);
  assert.match(w.lastTo("s").text, /Да$/);
  assert.equal(w.asked.length, 0);
});

test("names that differ only in case are told apart, and either can be removed", async () => {
  const w = await school();
  await w.knock("s", "Анна Ким");
  await w.acceptAll();
  await w.knock("x", "анна ким");
  await w.acceptAll();
  await w.write("a", "/remove анна ким (2)");
  await w.press("a", T.remove);
  assert.equal(w.lastTo("x").text, S.removed("7А"));
  assert.equal((await w.member("s")).state, "joined");
});

test("/forget takes a question and its answer along, also on the way in", async () => {
  const w = await school();
  await w.write("a", "/domain uni.kz");
  await w.knock("s", "Анна");
  await w.write("s", "/forget");
  assert.equal(w.lastTo("s").text, S.forgotten);
  assert.equal((await pool.query("SELECT 1 FROM app.joining")).rows.length, 0);
  await w.knock("s", "Анна");
  await w.write("a", "/domain off");
  await w.write("s", "/help"); // no accident lets them in
  assert.equal(w.lastTo("s").text, S.askSkip);
  await w.write("s", "/skip");
  await w.acceptAll();
  await w.write("s", "/ask ТАЙНА");
  await w.press("a", T.answer);
  await w.write("a", "ответ ТАЙНА");
  await w.press("a", T.send);
  await w.write("s", "/ask ТАЙНА");
  await w.write("s", "/forget");
  await w.press("s", T.remove);
  for (const table of ["cards", "batches", "deliveries", "members", "teachers"]) {
    assert.doesNotMatch(JSON.stringify((await pool.query(`SELECT * FROM app.${table}`)).rows), /ТАЙНА/, table);
  }
});

test("to leave and come back is not a new day", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  for (let at = 0; at < 10; at += 1) await w.write("s", "/ask Да?");
  await w.write("s", "/leave");
  await w.press("s", S.leave);
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("s", "/ask Да?");
  assert.equal(w.lastTo("s").text, S.enoughQuestions);
});

test("what a teacher confirmed is sent though they closed the chat since", async () => {
  const w = await school();
  await w.knock("s", "Анна");
  await w.acceptAll();
  await w.write("a", "/post Привет");
  w.failing.set("s", Object.assign(new Error("slow down"), { retryAfter: 5 }));
  await w.press("a", T.send);
  w.failing.clear();
  await pool.query("UPDATE app.teachers SET blocked_at = now()");
  await tick(w, w.time.now);
  assert.match(w.lastTo("s").text, /Привет/);
});

test("init works for a login that may create roles and is no superuser", async () => {
  const db = new PGlite();
  await db.exec("CREATE ROLE plain LOGIN CREATEROLE; GRANT CREATE ON DATABASE postgres TO plain; SET SESSION AUTHORIZATION plain");
  await db.exec(schemaSql());
  await db.exec("BEGIN; SET LOCAL ROLE ainar_app; SELECT * FROM app.classes; COMMIT; BEGIN; SET LOCAL ROLE ainar_student; SELECT id FROM app.members; COMMIT");
  await db.close();
});

test("a database of the first version is upgraded by init, with its rows", async () => {
  const db = new PGlite();
  await db.exec(readFileSync(new URL("./fixtures/schema-2026-12-22.sql", import.meta.url), "utf-8"));
  await db.exec(`INSERT INTO app.teachers (id, channel, person, chat, name) VALUES ('00000000-0000-0000-0000-000000000001', 't', '1', '1', 'n');
    INSERT INTO app.classes (teacher_id, title) VALUES ('00000000-0000-0000-0000-000000000001', '7А')`);
  await db.exec(schemaSql());
  const { rows } = await db.query("SELECT title, join_code, helper_limit FROM app.classes");
  assert.deepEqual(rows, [{ title: "7А", join_code: null, helper_limit: null }]);
  await db.query("SELECT as_student, replying FROM app.teachers");
  await db.close();
});
