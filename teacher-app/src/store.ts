/**
 * The database, and the ways into it (schema.sql).
 *
 * `asTeacher` is where a teacher's records are read and written: its
 * transaction runs as a role that row-level security binds, for one teacher.
 * A query there that forgets its WHERE still sees only that teacher's rows.
 *
 * `asStudent` is the same for one student in one class, and sees far less.
 *
 * `asReader` is one signed-in address on the students' site.
 *
 * `asOwner` passes over all of them, so it is used only in this file, members.ts,
 * sign-in.ts, harness.ts and allowance.ts, for what comes before a person is known and for what they may
 * not do to themself.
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
  as_student: boolean;
  replying: Replying | null;
}

/** The student whose question the teacher's next words answer. */
export interface Replying {
  member_id: string;
  question: string;
  until: string;
}

export interface ClassRow {
  id: string;
  title: string;
  group_chat: string | null;
  auto_remind: boolean;
  students: number;
  /** Students the bot can write to. */
  joined: number;
  join_code: string | null;
  email_domain: string | null;
  helper_limit: number | null;
  about: string | null;
}

/** Whether a message to the class would reach anyone. */
export const hasAudience = (cls: Pick<ClassRow, "group_chat" | "joined">): boolean => Boolean(cls.group_chat) || cls.joined > 0;

export interface Deadline {
  id: string;
  class_id: string;
  class_title: string;
  title: string;
  due_at: Date;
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

export const asStudent = <R>(pool: SqlPool, memberId: string, work: (client: SqlClient) => Promise<R>): Promise<R> =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT set_config('ainar.member_id', $1, true)", [memberId]);
    await client.query("SET LOCAL ROLE ainar_student");
    return work(client);
  });

export const asReader = <R>(pool: SqlPool, email: string, work: (client: SqlClient) => Promise<R>): Promise<R> =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT set_config('ainar.email', $1, true)", [email]);
    await client.query("SET LOCAL ROLE ainar_page");
    return work(client);
  });

const TEACHER = "id, channel, person, chat, name, timezone, digest_hour, active_class, as_student, replying";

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

export const teacherById = async (pool: SqlPool, id: string): Promise<Teacher | null> =>
  (await pool.query<any>(`SELECT ${TEACHER} FROM app.teachers WHERE id = $1`, [id])).rows[0] ?? null;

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
/** Teachers who closed the chat after confirming something that is not all sent. */
export const awayWithUnsent = async (pool: SqlPool): Promise<Teacher[]> =>
  (
    await pool.query<any>(
      `SELECT ${TEACHER} FROM app.teachers t WHERE blocked_at IS NOT NULL
          AND EXISTS (SELECT 1 FROM app.batches b WHERE b.teacher_id = t.id AND b.reported_at IS NULL)`,
    )
  ).rows;

export const forgetTeacher = (pool: SqlPool, teacherId: string) =>
  asOwner(pool, async (db) => {
    // The account first, as the allowance does: a student's call may be paying from it now.
    await db.query("SELECT 1 FROM app.accounts WHERE teacher_id = $1 FOR UPDATE", [teacherId]);
    await db.query("DELETE FROM app.teachers WHERE id = $1", [teacherId]);
  });

export const readSetting = async (pool: SqlPool, key: string): Promise<string | null> =>
  (await pool.query<any>("SELECT value FROM app.settings WHERE key = $1", [key])).rows[0]?.value ?? null;

export const writeSetting = (pool: SqlPool, key: string, value: string) =>
  pool.query(
    "INSERT INTO app.settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, value],
  );

/** What has served its time: spent cards, month-old words, year-old marks, and what was left on the way in. */
export const sweep = async (pool: SqlPool) => {
  await pool.query("DELETE FROM app.cards WHERE expires_at < now() - interval '1 day'");
  await pool.query("DELETE FROM app.turns WHERE at < now() - interval '30 days'");
  await pool.query("DELETE FROM app.told WHERE at < now() - interval '1 year'");
  await pool.query("DELETE FROM app.student_turns WHERE at < now() - interval '30 days'");
  await pool.query("DELETE FROM app.batches WHERE reported_at < now() - interval '7 days'");
  await pool.query("DELETE FROM app.joining WHERE at < now() - interval '1 day'");
  await pool.query("DELETE FROM app.mails WHERE at < now() - interval '1 day'");
  await pool.query("DELETE FROM app.sign_in_codes WHERE until < now()");
  await pool.query("DELETE FROM app.sessions WHERE until < now()");
  await pool.query("DELETE FROM app.page_turns WHERE at < now() - interval '30 days'");
  await pool.query("DELETE FROM app.page_use WHERE day < current_date - 7");
  // Whoever left the class takes their words along.
  for (const table of ["page_turns", "page_checks", "page_use"]) {
    await pool.query(`DELETE FROM app.${table} t WHERE NOT EXISTS (SELECT 1 FROM app.course_people p WHERE p.run_id = t.run_id AND p.email = t.email)`);
  }
  // An address that no course has any more opens nothing, so it is not kept.
  await pool.query("DELETE FROM app.sessions s WHERE NOT EXISTS (SELECT 1 FROM app.course_people p WHERE p.email = s.email)");
  await pool.query(
    "DELETE FROM app.page_links l WHERE coalesce(asking_until, '-infinity') < now() AND NOT EXISTS (SELECT 1 FROM app.course_people p WHERE p.email = l.email)",
  );
  await pool.query("DELETE FROM app.day_use WHERE day < current_date - 7");
  await pool.query("DELETE FROM app.members WHERE state = 'refused' AND chosen_at < now() - interval '1 day'");
};

// ------------------------------------------------- a teacher's own, inside asTeacher

export const classesOf = async (db: SqlClient): Promise<ClassRow[]> =>
  (
    await db.query<any>(
      `SELECT id, title, group_chat, auto_remind, join_code, email_domain, helper_limit, about,
              (SELECT count(*)::int FROM app.members m WHERE m.class_id = c.id AND m.state = 'joined') AS joined,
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

export interface StudentRow {
  id: string;
  name: string;
  /** Who is behind the name, once they joined. */
  member_id: string | null;
}

export const studentsOf = async (db: SqlClient, classId: string): Promise<StudentRow[]> =>
  (
    await db.query<any>(
      `SELECT s.id, s.name, m.id AS member_id FROM app.students s LEFT JOIN app.members m ON m.student_id = s.id
        WHERE s.class_id = $1 ORDER BY s.name`,
      [classId],
    )
  ).rows;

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
      `SELECT d.id, d.class_id, d.title, d.due_at, c.title AS class_title
         FROM app.deadlines d JOIN app.classes c ON c.id = d.class_id
        WHERE d.due_at > $1 AND ($2::uuid IS NULL OR d.id = $2::uuid) ORDER BY d.due_at, d.title`,
      [from.toISOString(), id],
    )
  ).rows.map((row) => ({ ...row, due_at: new Date(row.due_at) }));

/** Claim a fact to be told: true once per key, whoever asks at the same time. */
export const claim = async (db: SqlClient, teacher: string, key: string): Promise<boolean> =>
  (await db.query("INSERT INTO app.told (teacher_id, key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING key", [teacher, key]))
    .rows.length > 0;
