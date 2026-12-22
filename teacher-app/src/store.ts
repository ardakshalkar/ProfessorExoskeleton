/**
 * The database, and the two ways into it (schema.sql).
 *
 * `asTeacher` is where a teacher's records are read and written: its
 * transaction runs as a role that row-level security binds, for one teacher.
 * A query there that forgets its WHERE still sees only that teacher's rows.
 *
 * `asOwner` passes over that, so it is used only in this file and allowance.ts,
 * for what comes before a teacher is known and for what a teacher may not do
 * to themself.
 */

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import type { SqlClient, SqlPool, TransactionSqlClient } from "@ainar/core/src/store/postgres.ts";

export type { SqlClient, SqlPool };

export interface Teacher {
  id: string;
  channel: string;
  person: string;
  chat: string;
  name: string;
  timezone: string;
  digest_hour: number | null;
  active_class: string | null;
}

export interface ClassRow {
  id: string;
  title: string;
  group_chat: string | null;
  auto_remind: boolean;
  students: number;
}

export interface Deadline {
  id: string;
  class_id: string;
  class_title: string;
  title: string;
  due_at: Date;
  group_chat: string | null;
  auto_remind: boolean;
}

export const schemaSql = (): string => readFileSync(new URL("./schema.sql", import.meta.url), "utf-8");

const inTransaction = async <R>(pool: SqlPool, work: (client: TransactionSqlClient) => Promise<R>): Promise<R> => {
  const client = await pool.connect();
  // While a client is out of the pool nobody else listens to it, and a dropped
  // connection would end the process. The query in hand rejects all the same.
  const wire = client as { on?: (event: "error", heard: () => void) => void; off?: (event: "error", heard: () => void) => void };
  const heard = () => {};
  wire.on?.("error", heard);
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => null); // the first error is the one to report
    throw error;
  } finally {
    wire.off?.("error", heard);
    client.release();
  }
};

export const asOwner = inTransaction;

export const asTeacher = <R>(pool: SqlPool, teacherId: string, work: (client: SqlClient) => Promise<R>): Promise<R> =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT set_config('ainar.user_id', $1, true)", [teacherId]);
    await client.query("SET LOCAL ROLE ainar_app");
    return work(client);
  });

const TEACHER = "id, channel, person, chat, name, timezone, digest_hour, active_class";

/** A code nobody guesses, short enough for a link and a button. */
export const newNonce = (): string => randomBytes(15).toString("base64url");

// ------------------------------------------------------- before a teacher is known

export const teacherOf = async (pool: SqlPool, channel: string, person: string): Promise<Teacher | null> => {
  // Writing to the bot is what un-blocks it.
  const found = await pool.query<any>(
    `UPDATE app.teachers SET blocked_at = NULL WHERE channel = $1 AND person = $2 RETURNING ${TEACHER}`,
    [channel, person],
  );
  return found.rows[0] ?? null;
};

/** Everyone the schedule looks at. */
export const reachableTeachers = async (pool: SqlPool): Promise<Teacher[]> =>
  (await pool.query<any>(`SELECT ${TEACHER} FROM app.teachers WHERE blocked_at IS NULL ORDER BY created_at`)).rows;

export const markBlocked = (pool: SqlPool, teacherId: string) =>
  pool.query("UPDATE app.teachers SET blocked_at = now() WHERE id = $1", [teacherId]);

export const newInvitation = async (pool: SqlPool, monthlyTokens: number, note: string | null = null): Promise<string> => {
  const code = newNonce();
  await pool.query("INSERT INTO app.invitations (code, monthly_tokens, note) VALUES ($1, $2, $3)", [code, monthlyTokens, note]);
  return code;
};

/** An account from an invitation, or null when the code is unknown or spent. */
export const joinWith = (
  pool: SqlPool,
  code: string,
  who: { channel: string; person: string; chat: string; name: string },
): Promise<Teacher | null> =>
  asOwner(pool, async (client) => {
    const invitation = await client.query<any>(
      "UPDATE app.invitations SET used_at = now() WHERE code = $1 AND used_at IS NULL RETURNING monthly_tokens",
      [code],
    );
    if (!invitation.rows[0]) return null;
    const made = await client.query<any>(
      `INSERT INTO app.teachers (channel, person, chat, name) VALUES ($1, $2, $3, $4) RETURNING ${TEACHER}`,
      [who.channel, who.person, who.chat, who.name],
    );
    const teacher = made.rows[0] as Teacher;
    await client.query("INSERT INTO app.accounts (teacher_id, monthly_tokens) VALUES ($1, $2)", [
      teacher.id,
      invitation.rows[0].monthly_tokens,
    ]);
    return teacher;
  });

/** The teacher and every row that is theirs (each table cascades). */
export const forgetTeacher = (pool: SqlPool, teacherId: string) =>
  pool.query("DELETE FROM app.teachers WHERE id = $1", [teacherId]);

export const readSetting = async (pool: SqlPool, key: string): Promise<string | null> =>
  (await pool.query<any>("SELECT value FROM app.settings WHERE key = $1", [key])).rows[0]?.value ?? null;

export const writeSetting = (pool: SqlPool, key: string, value: string) =>
  pool.query(
    "INSERT INTO app.settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, value],
  );

/** What has served its time: used and expired cards, month-old words, year-old marks. */
export const sweep = async (pool: SqlPool) => {
  await pool.query("DELETE FROM app.cards WHERE expires_at < now() - interval '1 day'");
  await pool.query("DELETE FROM app.turns WHERE at < now() - interval '30 days'");
  await pool.query("DELETE FROM app.told WHERE at < now() - interval '1 year'");
};

// ------------------------------------------------- a teacher's own, inside asTeacher

export const classesOf = async (db: SqlClient): Promise<ClassRow[]> =>
  (
    await db.query<any>(
      `SELECT id, title, group_chat, auto_remind,
              (SELECT count(*)::int FROM app.students s WHERE s.class_id = c.id) AS students
         FROM app.classes c ORDER BY created_at, title`,
    )
  ).rows;

export const addClass = async (db: SqlClient, teacher: string, title: string): Promise<string> => {
  const made = await db.query<any>("INSERT INTO app.classes (teacher_id, title) VALUES ($1, $2) RETURNING id", [teacher, title]);
  const id = made.rows[0].id as string;
  await db.query("UPDATE app.teachers SET active_class = $1", [id]);
  return id;
};

/** How many were new: a name already in the class is left alone. */
export const addStudents = async (db: SqlClient, teacher: string, classId: string, names: string[]): Promise<number> => {
  let added = 0;
  for (const name of names) {
    const row = await db.query(
      "INSERT INTO app.students (teacher_id, class_id, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id",
      [teacher, classId, name],
    );
    added += row.rows.length;
  }
  return added;
};

export const studentsOf = async (db: SqlClient, classId: string): Promise<{ id: string; name: string }[]> =>
  (await db.query<any>("SELECT id, name FROM app.students WHERE class_id = $1 ORDER BY name", [classId])).rows;

export const addDeadline = async (db: SqlClient, teacher: string, classId: string, title: string, due: Date): Promise<string> =>
  (
    await db.query<any>(
      "INSERT INTO app.deadlines (teacher_id, class_id, title, due_at) VALUES ($1, $2, $3, $4) RETURNING id",
      [teacher, classId, title, due.toISOString()],
    )
  ).rows[0].id;

/** Deadlines due after `from`, soonest first. */
export const deadlinesOf = async (db: SqlClient, from: Date, id: string | null = null): Promise<Deadline[]> =>
  (
    await db.query<any>(
      `SELECT d.id, d.class_id, d.title, d.due_at, c.title AS class_title, c.group_chat, c.auto_remind
         FROM app.deadlines d JOIN app.classes c ON c.id = d.class_id
        WHERE d.due_at > $1 AND ($2::uuid IS NULL OR d.id = $2::uuid) ORDER BY d.due_at, d.title`,
      [from.toISOString(), id],
    )
  ).rows.map((row) => ({ ...row, due_at: new Date(row.due_at) }));

/**
 * Claim a fact to be told: true once per key, whoever asks at the same time.
 * `note` is what the teacher is still to hear about it (schedule.ts).
 */
export const claim = async (db: SqlClient, teacher: string, key: string, note: string | null = null): Promise<boolean> =>
  (
    await db.query("INSERT INTO app.told (teacher_id, key, note) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING key", [
      teacher,
      key,
      note,
    ])
  ).rows.length > 0;
