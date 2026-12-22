import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { accountOf } from "../src/allowance.ts";
import { T, cut } from "../src/texts.ts";
import { asTeacher, classesOf, deadlinesOf, studentsOf } from "../src/store.ts";
import { parseDeadline, read } from "../src/times.ts";
import { MORNING, call, empty, openDatabase, reply, words, world } from "./fakes.ts";

let pool: Awaited<ReturnType<typeof openDatabase>>;
before(async () => void (pool = await openDatabase()));
after(() => pool.close());
beforeEach(() => empty(pool));

const ALMATY = "Asia/Almaty";

test("a stranger is told about invitations, and nothing else happens", async () => {
  const w = world(pool);
  await w.write("x", "привет");
  assert.equal(w.lastTo("x").text, T.invited);
  await w.write("x", "/start wrong");
  assert.equal(w.lastTo("x").text, T.wrongCode);
  assert.equal(w.asked.length, 0);
});

test("dates are read in the teacher's timezone", () => {
  const due = (text: string, zone = ALMATY) => parseDeadline(text, zone, MORNING)?.due.toISOString();
  assert.equal(due("28.12 18:00 Эссе"), "2026-12-28T13:00:00.000Z");
  assert.equal(due("28.12 Эссе"), "2026-12-28T18:59:00.000Z");
  assert.equal(due("2026-12-28 9:05 Эссе", "UTC"), "2026-12-28T09:05:00.000Z");
  assert.equal(due("10.01 Эссе"), "2027-01-10T18:59:00.000Z"); // the next one
  assert.equal(due("31.02 Эссе"), undefined);
  assert.equal(due("28.12 25:00 Эссе"), undefined);
  assert.equal(due("28.12"), undefined);
  assert.equal(due("28.12 18:00"), undefined); // no title
  assert.equal(due("22.12 09:00 Эссе"), "2026-12-22T04:00:00.000Z"); // an hour ago: past, not next year
  assert.match(read(new Date("2027-12-22T04:00:00Z"), ALMATY, MORNING), /2027/);
  assert.doesNotMatch(read(MORNING, ALMATY, MORNING), /2026/);
});

test("classes, students and deadlines need no tokens and no model", async () => {
  const w = world(pool);
  const teacher = await w.teacher("a", 0);
  await w.write("a", "/new 7А");
  await w.write("a", "/students Анна  Ким, Борис\nАнна Ким");
  await w.write("a", "/deadline 28.12 18:00 Эссе");
  await asTeacher(pool, teacher.id, async (db) => {
    const [cls] = await classesOf(db);
    assert.deepEqual((await studentsOf(db, cls!.id)).map((s) => s.name), ["Анна Ким", "Борис"]);
    assert.equal((await deadlinesOf(db, MORNING))[0]!.title, "Эссе");
  });
  await w.write("a", "/today");
  assert.match(w.lastTo("a").text, /Эссе/);
  await w.write("a", "помоги с планом");
  assert.equal(w.lastTo("a").text, T.empty);
  for (const command of ["/classes", "/deadlines", "/balance", "/zone Europe/Paris", "/zone Mars/Base", "/digest 9", "/auto", "/toString"]) await w.write("a", command);
  assert.equal(w.asked.length, 0);
  assert.deepEqual(w.said, []);
});

test("the assistant's changes happen at the tap, once, and are paid for", async () => {
  const w = world(pool);
  const teacher = await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.write("a", "/students Анна Ким");
  const [cls] = await asTeacher(pool, teacher.id, classesOf);
  const wrong = { class_id: "другой", title: "Эссе", day: "2026-12-28", time: "18:00" };
  w.answers.push(
    reply([{ type: "thinking", thinking: "", signature: "s" }, call("propose_deadline", wrong)]),
    reply([call("propose_deadline", { ...wrong, class_id: cls!.id })]),
    reply([words("Предлагаю срок.")]),
  );
  await w.write("a", "Эссе к понедельнику, 18:00");

  const due = () => asTeacher(pool, teacher.id, (db) => deadlinesOf(db, MORNING));
  assert.equal((await due()).length, 0);
  assert.match(w.lastTo("a").text, /Добавить срок в «7А»/);
  // Within a turn the messages are only added to, thinking included.
  assert.deepEqual(w.asked[2]!.messages.slice(0, w.asked[1]!.messages.length), w.asked[1]!.messages);
  assert.equal((w.asked[1]!.messages.at(-1)!.content as any)[0].is_error, true);
  assert.ok(!JSON.stringify(w.asked).includes("Анна"), "no student's name leaves");
  assert.equal((await accountOf(pool, teacher.id, MORNING)).balance, 500_000 - 3 * 1_500);

  const nonce = w.button("a");
  await Promise.all([w.tap("a", nonce), w.tap("a", nonce)]);
  assert.equal((await due()).length, 1);
  assert.equal(w.lastTo("a").text, T.stale);

  // The next turn carries words, and no thinking or tool calls from the last.
  w.answers.push(reply([words("Да.")]));
  await w.write("a", "спасибо");
  assert.ok(w.asked[3]!.messages.every((message) => typeof message.content === "string"));
});

test("nothing the model says reaches students without the teacher's tap", async () => {
  const w = world(pool);
  const teacher = await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.link("a", "group");
  const [cls] = await asTeacher(pool, teacher.id, classesOf);
  assert.equal(cls!.group_chat, "group");
  const toGroup = () => w.sent.filter((entry) => entry.chat === "group").map((entry) => entry.text);
  assert.deepEqual(toGroup(), [T.hello]);
  const propose = () => w.answers.push(reply([call("propose_message", { class_id: cls!.id, text: "Принесите тетради" })]), reply([words("Вот текст.")]));
  propose();
  await w.write("a", "напиши им про тетради");
  assert.match(w.lastTo("a").text, /Принесите тетради/);
  await w.tap("a", "no");
  assert.equal(toGroup().length, 1);
  await w.tap("a", w.button("a"));
  assert.deepEqual(toGroup(), [T.hello, "Принесите тетради"]);

  propose();
  await w.write("a", "ещё раз");
  w.failing.set("group", new Error("нет прав"));
  await w.tap("a", w.button("a"));
  assert.match(w.lastTo("a").text, /не отправлено: нет прав/);
});

test("another teacher cannot use a card or a group code", async () => {
  const w = world(pool);
  const a = await w.teacher("a");
  await w.teacher("b");
  await w.write("a", "/new 7А");
  await w.write("a", "/link");
  const code = w.lastTo("a").text.split("/").at(-1)!;
  await w.write("b", `/start ${code}`, "b-group");
  assert.equal((await asTeacher(pool, a.id, classesOf))[0]!.group_chat, null);
  await w.write("a", "/forget");
  await w.tap("b", w.button("a"));
  assert.equal(w.lastTo("b").text, T.stale);
  assert.equal((await asTeacher(pool, a.id, classesOf)).length, 1);
});

test("a call that fails costs nothing; one that was cut runs no tools", async () => {
  const w = world(pool);
  const teacher = await w.teacher("a");
  await w.write("a", "/new 7А");
  w.answers.push(new Error("в запросе было: секрет"));
  await w.write("a", "привет");
  assert.equal(w.lastTo("a").text, T.noAnswer);
  assert.equal((await accountOf(pool, teacher.id, MORNING)).balance, 500_000);
  assert.equal((await pool.query("SELECT 1 FROM app.reservations")).rows.length, 0);
  assert.ok(!w.said.join().includes("секрет"));
  w.answers.push(reply([words("Начало"), call("propose_class", { title: "8Б" })], { stop_reason: "max_tokens" }));
  await w.write("a", "создай 8Б");
  assert.equal(w.lastTo("a").text, `Начало${T.cut}`);
});

test("/forget leaves nothing", async () => {
  const w = world(pool);
  await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.write("a", "/students Анна");
  w.answers.push(reply([words("Да.")]));
  await w.write("a", "привет");
  await w.write("a", "/forget");
  await w.tap("a", w.button("a"));
  assert.equal(w.lastTo("a").text, T.forgotten);
  for (const table of ["teachers", "accounts", "ledger", "reservations", "classes", "students", "deadlines", "cards", "told", "turns", "members", "joining", "batches", "deliveries", "day_use", "student_turns"]) {
    assert.equal((await pool.query(`SELECT 1 FROM app.${table}`)).rows.length, 0, table);
  }
});

test("a slow answer to one teacher does not hold another", async () => {
  const w = world(pool);
  await w.teacher("a");
  await w.teacher("b");
  let answer!: (message: any) => void;
  w.answers.push(new Promise((resolve) => (answer = resolve)) as any);
  const slow = w.write("a", "подумай");
  await w.write("b", "/new 8Б");
  assert.match(w.lastTo("b").text, /создан/);
  answer(reply([words("Готово.")]));
  await slow;
  assert.equal(w.lastTo("a").text, "Готово.");
});

test("a new chat does not inherit the standing order, and one closed to the bot is said to be", async () => {
  const w = world(pool);
  const a = await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.link("a", "group");
  await w.write("a", "/auto");
  await w.tap("a", w.button("a"));
  const cls = async () => (await asTeacher(pool, a.id, classesOf))[0]!;
  assert.equal((await cls()).auto_remind, true);
  w.failing.set("new", new Error("нет прав"));
  await w.link("a", "new");
  assert.deepEqual([(await cls()).group_chat, (await cls()).auto_remind], ["new", false]);
  assert.equal(w.lastTo("a").text, T.linkedMute("7А", "нет прав"));
});

test("a cut never leaves half an emoji", () => {
  assert.equal(cut("ab😀c", 3), "ab😀");
  assert.ok(T.drop("я".repeat(37) + "😀😀").isWellFormed());
});

test("a group that changed its id stays linked", async () => {
  const w = world(pool);
  const a = await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.link("a", "group");
  await w.bot.receive({ kind: "moved", from: "group", to: "supergroup" });
  assert.equal((await asTeacher(pool, a.id, classesOf))[0]!.group_chat, "supergroup");
});
