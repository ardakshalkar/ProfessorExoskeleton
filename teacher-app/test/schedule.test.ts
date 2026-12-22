import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { tick } from "../src/schedule.ts";
import { reachableTeachers } from "../src/store.ts";
import { T } from "../src/texts.ts";
import { empty, openDatabase, reply, words, world } from "./fakes.ts";

let pool: Awaited<ReturnType<typeof openDatabase>>;
before(async () => void (pool = await openDatabase()));
after(() => pool.close());
beforeEach(() => empty(pool));

/** A time in Almaty (UTC+5). */
const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:00`);

const classWith = async (auto: boolean) => {
  const w = world(pool);
  await w.teacher("a");
  await w.write("a", "/new 7А");
  await w.link("a", "group");
  if (auto) {
    await w.write("a", "/auto");
    await w.tap("a", w.button("a"));
  }
  await w.write("a", "/digest off");
  await w.write("a", "/deadline 28.12 18:00 Эссе");
  w.sent.length = 0;
  const go = async (day: string, time: string) => {
    w.time.now = at(day, time);
    await tick(w, w.time.now);
  };
  const to = (chat: string) => w.sent.filter((entry) => entry.chat === chat);
  return { ...w, go, to };
};

test("under a standing order each reminder goes to the class once", async () => {
  const w = await classWith(true);
  await w.go("2026-12-26", "17:59");
  assert.equal(w.sent.length, 0);
  await w.go("2026-12-26", "18:00");
  await w.go("2026-12-26", "18:01");
  assert.equal(w.to("group").length, 1);
  assert.match(w.to("group")[0]!.text, /«Эссе»/);
  assert.equal(w.to("a").length, 1);
  await w.go("2026-12-27", "18:00");
  assert.equal(w.to("group").length, 2);
  await w.go("2026-12-28", "18:01");
  assert.equal(w.to("group").length, 2);
  assert.equal(w.asked.length, 0);
});

test("a server that was off sends only the reminder that still stands", async () => {
  const w = await classWith(true);
  await w.go("2026-12-28", "09:00");
  assert.equal(w.to("group").length, 1);
});

test("students are not written to at night", async () => {
  const w = await classWith(true);
  await w.write("a", "/deadline 29.12 23:59 Проект");
  await w.go("2026-12-27", "23:59");
  assert.equal(w.to("group").length, 0);
  await w.go("2026-12-28", "08:00");
  assert.equal(w.to("group").length, 2);
});

test("a reminder that fails is reported and not sent again", async () => {
  const w = await classWith(true);
  w.failing.set("group", new Error("бот удалён"));
  await w.go("2026-12-26", "18:00");
  w.failing.clear();
  await w.go("2026-12-26", "18:01");
  assert.equal(w.to("group").length, 0);
  assert.match(w.to("a")[0]!.text, /не отправлено: бот удалён/);
});

test("what became of a reminder reaches the teacher when Telegram is back", async () => {
  const w = await classWith(true);
  w.failing.set("group", new Error("сеть"));
  w.failing.set("a", new Error("сеть"));
  await w.go("2026-12-26", "18:00");
  assert.equal(w.sent.length, 0);
  w.failing.clear();
  await w.go("2026-12-26", "18:01");
  await w.go("2026-12-26", "18:02");
  assert.equal(w.to("group").length, 0);
  assert.equal(w.to("a").length, 1);
  assert.match(w.to("a")[0]!.text, /не отправлено: сеть/);
});

test("without an order the teacher is asked, and a moved deadline is not announced", async () => {
  const w = await classWith(false);
  await w.go("2026-12-26", "18:00");
  assert.equal(w.to("group").length, 0);
  const nonce = w.button("a");
  await pool.query("UPDATE app.deadlines SET due_at = due_at + interval '1 day'");
  await w.tap("a", nonce);
  assert.equal(w.to("group").length, 0);
  assert.equal(w.lastTo("a").text, T.changed);
  await w.go("2026-12-27", "18:00"); // the moved deadline's own reminder
  await w.tap("a", w.button("a"));
  assert.equal(w.to("group").length, 1);
});

test("the digest comes in its hours, with what is new, and spends nothing until asked", async () => {
  const w = await classWith(false);
  await w.write("a", "/digest 8");
  w.sent.length = 0;
  await w.go("2026-12-23", "07:59");
  await w.go("2026-12-23", "11:00"); // too late
  assert.equal(w.sent.length, 0);
  await w.go("2026-12-24", "08:00");
  await w.go("2026-12-24", "08:01");
  await w.go("2026-12-25", "08:00"); // nothing new
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0]!.text, /на этой неделе/);
  assert.equal(w.asked.length, 0);
  w.answers.push(reply([words("План.")]));
  await w.tap("a", w.button("a"));
  assert.equal(w.lastTo("a").text, "План.");
});

test("a digest that did not arrive is tried again; a teacher who left is not", async () => {
  const w = await classWith(false);
  await w.write("a", "/digest 8");
  w.sent.length = 0;
  w.failing.set("a", new Error("сеть"));
  await w.go("2026-12-24", "08:00");
  w.failing.clear();
  await w.go("2026-12-24", "08:01");
  assert.equal(w.sent.length, 1);
  w.failing.set("a", new w.Blocked("blocked"));
  await w.go("2026-12-26", "18:00");
  assert.equal((await reachableTeachers(pool)).length, 0);
  w.failing.clear();
  await w.write("a", "/help");
  assert.equal((await reachableTeachers(pool)).length, 1);
});
