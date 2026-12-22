import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { accountOf, costOf, grant, release, reserve, settle } from "../src/allowance.ts";
import { asTeacher, classesOf, newInvitation, joinWith } from "../src/store.ts";
import { MORNING, empty, openDatabase, world } from "./fakes.ts";

let pool: Awaited<ReturnType<typeof openDatabase>>;
before(async () => void (pool = await openDatabase()));
after(() => pool.close());
beforeEach(() => empty(pool));

const TABLES = ["teachers", "accounts", "ledger", "classes", "students", "deadlines", "cards", "told", "turns"];
const MODEL = "claude-opus-5-6";

const fill = async (person: string) => {
  const w = world(pool);
  const teacher = await w.teacher(person);
  await w.write(person, `/new Класс ${person}`);
  await w.write(person, "/students Анна, Борис");
  await w.write(person, "/deadline 28.12 Эссе");
  await w.write(person, "/link");
  await accountOf(pool, teacher.id, MORNING);
  await pool.query("INSERT INTO app.told (teacher_id, key) VALUES ($1, 'x')", [teacher.id]);
  await pool.query("INSERT INTO app.turns (teacher_id, asked, answered) VALUES ($1, 'a', 'b')", [teacher.id]);
  return teacher;
};

test("a query with no WHERE sees one teacher's rows, in every table", async () => {
  const [a] = [await fill("a"), await fill("b")];
  for (const table of TABLES) {
    const all = Number((await pool.query<any>(`SELECT count(*) AS n FROM app.${table}`)).rows[0]!.n);
    const own = await asTeacher(pool, a.id, (db) => db.query<any>(`SELECT * FROM app.${table}`));
    assert.ok(own.rows.length > 0 && own.rows.length < all, `${table}: ${own.rows.length} of ${all}`);
    for (const row of own.rows) assert.equal(row.teacher_id ?? row.id, a.id, table);
  }
});

test("a teacher cannot write another's rows, their own allowance, or an invitation", async () => {
  const [a, b] = [await fill("a"), await fill("b")];
  const [theirs] = await asTeacher(pool, b.id, classesOf);
  const as = (sql: string, values: unknown[] = []) => asTeacher(pool, a.id, (db) => db.query(sql, values));
  await assert.rejects(as("INSERT INTO app.classes (teacher_id, title) VALUES ($1, 'x')", [b.id]), /row-level security/);
  await assert.rejects(as("INSERT INTO app.students (teacher_id, class_id, name) VALUES ($1, $2, 'x')", [a.id, theirs!.id]), /foreign key/);
  await as("UPDATE app.classes SET title = 'взято'");
  assert.equal((await asTeacher(pool, b.id, classesOf))[0]!.title, "Класс b");
  for (const sql of [
    "UPDATE app.accounts SET balance = 1",
    "INSERT INTO app.ledger (teacher_id, tokens, kind) VALUES (gen_random_uuid(), 1, 'grant')",
    "SELECT * FROM app.invitations",
    "SELECT * FROM app.reservations",
    "SELECT * FROM app.settings",
    "UPDATE app.teachers SET person = 'b'",
  ]) await assert.rejects(as(sql), /permission denied/, sql);
});

test("the role does not outlive its transaction", async () => {
  const a = await fill("a");
  await asTeacher(pool, a.id, classesOf);
  const who = (await pool.query<any>("SELECT current_user AS who, current_setting('ainar.user_id', true) AS id")).rows[0]!;
  assert.notEqual(who.who, "ainar_app");
  assert.ok(!who.id);
});

test("an invitation makes one account", async () => {
  const code = await newInvitation(pool, 100);
  const who = (person: string) => ({ channel: "test", person, chat: person, name: person });
  assert.ok(await joinWith(pool, code, who("a")));
  assert.equal(await joinWith(pool, code, who("b")), null);
  assert.equal(await joinWith(pool, "нет", who("b")), null);
});

test("cost: every kind of token at its price, rounded up", () => {
  assert.equal(costOf(MODEL, { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 1000 }), 1000 + 500 + 50 + 1250);
  assert.equal(costOf(MODEL, { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1 }), 1);
  assert.throws(() => costOf("unknown", { input_tokens: 1, output_tokens: 1 }), /no price/);
});

test("a reservation holds tokens until it is settled or released", async () => {
  const { id } = await world(pool).teacher("a", 100_000);
  await accountOf(pool, id, MORNING);
  const ask = { inputTokens: 8_000, wanted: 16_000, least: 2_000 };
  const first = (await reserve(pool, id, MODEL, ask))!;
  assert.equal(first.maxTokens, 16_000); // holds 10 000 + 80 000
  assert.equal(await reserve(pool, id, MODEL, ask), null); // 10 000 left pays for no reply
  await release(pool, first);
  const second = (await reserve(pool, id, MODEL, ask))!;
  await settle(pool, id, second, MODEL, { input_tokens: 5_000, output_tokens: 1_000 });
  assert.equal((await accountOf(pool, id, MORNING)).balance, 90_000);
  // Less left than a full reply costs: a shorter one is bought.
  const third = (await reserve(pool, id, MODEL, { ...ask, inputTokens: 16_000 }))!;
  assert.equal(third.maxTokens, 14_000);
  // One left by a crash stops counting.
  await pool.query("UPDATE app.reservations SET created_at = now() - interval '1 hour'");
  assert.ok(await reserve(pool, id, MODEL, ask));
});

test("the refill comes once a month, up to the monthly amount", async () => {
  const { id } = await world(pool).teacher("a", 1_000);
  const at = async (day: string) => (await accountOf(pool, id, new Date(day))).balance;
  assert.equal(await at("2026-12-01T00:00:00Z"), 1_000);
  await pool.query("UPDATE app.accounts SET balance = 300");
  assert.equal(await at("2026-12-31T23:00:00Z"), 300);
  assert.equal(await at("2027-01-01T00:00:00Z"), 1_000);
  await grant(pool, id, 5_000, new Date("2027-01-02T00:00:00Z"));
  assert.equal(await at("2027-02-01T00:00:00Z"), 6_000); // a grant is not taken back
  // Given before the month's refill, it still comes on top.
  await pool.query("UPDATE app.accounts SET balance = 0");
  await grant(pool, id, 200, new Date("2027-03-01T00:00:00Z"));
  assert.equal(await at("2027-03-02T00:00:00Z"), 1_200);
});
