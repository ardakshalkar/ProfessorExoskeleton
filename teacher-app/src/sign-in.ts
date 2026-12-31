/**
 * How a student gets into their own page (BACKLOG E49, MYC-4): with the Google
 * account of the address the class list has for them (google.ts), or from
 * Telegram once it is tied to that address (page-link.ts).
 *
 * The list decides. Google says whose the address is; an address that is on no
 * list opens nothing, and nobody can add themselves.
 *
 * All of it comes before anybody is known, so it runs as the owner, and every
 * query names the address or the session.
 */

import { createHash, randomBytes } from "node:crypto";

import type { MyCourse } from "@ainar/core/src/my-course.ts";

import { type SqlClient, type SqlPool, asOwner, asReader } from "./store.ts";

export const SESSION_DAYS = 30;

export const secret = (): string => randomBytes(32).toString("base64url");
export const hashOf = (...parts: string[]): string => createHash("sha256").update(parts.join(":")).digest("hex");

/** An address as the list and the student both write it, or null. */
export const addressOf = (text: unknown): string | null => {
  const address = String(text ?? "").trim().toLowerCase();
  return address.length <= 254 && /^[^\s@<>,;:"()[\]\\]+@([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(address) ? address : null;
};

// ------------------------------------------------------------------ the class list

/** Who may sign in to a course. A pseudonym and an address: no name is needed here, so none is kept. */
export interface ClassList {
  run_id: string;
  title: string;
  people: { student_id: string; email: string; snapshot?: object | null; digest?: string | null }[];
}

/**
 * Put this list in place of the one there. Whoever is not on it is out at
 * once, open sessions included. Refused whole when any of it is wrong: with
 * half a class let in, the other half would only be told they are not on it.
 *
 * `harness` is who sends it, null for a file at the server's terminal. A
 * course one harness sent is not another's to replace, nor a file's.
 */
export const setClassList = async (pool: SqlPool, list: ClassList, harness: string | null = null): Promise<number> => {
  if (!/^[A-Z0-9][A-Z0-9-]*$/.test(String(list?.run_id ?? ""))) throw new Error("the class list names no course run");
  if (!String(list.title ?? "").trim()) throw new Error("the class list has no course title");
  if (!Array.isArray(list.people) || !list.people.length) throw new Error("the class list is empty; nothing was changed");
  const ids = new Set<string>();
  const addresses = new Set<string>();
  const people = list.people.map((person, i) => {
    // By its place or pseudonym, never by the address: this ends in a terminal or a log.
    const id = String(person?.student_id ?? "");
    if (!/^STUDENT-[A-Z0-9][A-Z0-9-]*$/.test(id)) throw new Error(`entry ${i + 1} of the class list has no pseudonym`);
    const email = addressOf(person.email);
    if (!email) throw new Error(`${id} has no usable email address`);
    if (ids.has(id)) throw new Error(`${id} is on the class list twice`);
    if (addresses.has(email)) throw new Error(`${id} has the same address as another student`);
    ids.add(id);
    addresses.add(email);
    return { student_id: id, email, snapshot: person.snapshot ?? null, digest: person.digest ?? null };
  });
  await asOwner(pool, async (db) => {
    const mine = await db.query(
      `INSERT INTO app.courses (run_id, title, harness_id, sent_at) VALUES ($1, $2, $3::uuid, now())
       ON CONFLICT (run_id) DO UPDATE SET title = EXCLUDED.title, harness_id = EXCLUDED.harness_id, sent_at = EXCLUDED.sent_at
         WHERE app.courses.harness_id IS NULL OR app.courses.harness_id = EXCLUDED.harness_id
       RETURNING run_id`,
      [list.run_id, list.title.trim(), harness],
    );
    if (!mine.rows.length) throw new Error(`${list.run_id} was sent here by another harness; nothing was changed`);
    await db.query("DELETE FROM app.course_people WHERE run_id = $1", [list.run_id]);
    await db.query(
      `INSERT INTO app.course_people (run_id, student_id, email, snapshot, digest)
       SELECT $1, p.student_id, p.email, p.snapshot, p.digest
         FROM jsonb_to_recordset($2::jsonb) AS p(student_id text, email text, snapshot jsonb, digest text)`,
      [list.run_id, JSON.stringify(people)],
    );
  });
  return people.length;
};

// ------------------------------------------------------------------- who they are

/**
 * The address as the class list has it, for one that Google has verified, or
 * null when no course has it. Gmail takes `a.b@` and `ab@` for one mailbox, so
 * a list that writes it the other way is still the same person.
 */
export const listed = async (db: SqlClient | SqlPool, verified: string): Promise<string | null> => {
  const email = addressOf(verified);
  if (!email) return null;
  const [name, domain] = email.split("@") as [string, string];
  const { rows } = await db.query<any>(
    `SELECT email FROM app.course_people
      WHERE email = $1 OR ($2 AND email LIKE '%@gmail.com' AND replace(split_part(email, '@', 1), '.', '') = $3)
      ORDER BY email = $1 DESC, email LIMIT 1`,
    [email, domain === "gmail.com", name.replaceAll(".", "")],
  );
  return rows[0]?.email ?? null;
};

/** `via` is the messenger account it is opened from, if one. */
export const newSession = async (db: SqlClient, email: string, hours: number, via: string | null = null): Promise<string> => {
  const session = secret();
  await db.query("INSERT INTO app.sessions (token_hash, email, until, via) VALUES ($1, $2, now() + make_interval(hours => $3), $4)", [hashOf(session), email, hours, via]);
  return session;
};

/** Signed in as the student with this verified address, or null when no class list has it. */
export const enter = (pool: SqlPool, verified: string): Promise<string | null> =>
  asOwner(pool, async (db) => {
    const email = await listed(db, verified);
    return email ? newSession(db, email, SESSION_DAYS * 24) : null;
  });

// -------------------------------------------------------------------- the session

export interface SignedIn {
  email: string;
  courses: { run_id: string; title: string; student_id: string }[];
}

/** Who this is, read against the class list each time: off the list is signed out. */
export const signedIn = async (pool: SqlPool, session: string): Promise<SignedIn | null> => {
  const { rows } = await pool.query<any>(
    `SELECT s.email, c.run_id, c.title, p.student_id
       FROM app.sessions s JOIN app.course_people p ON p.email = s.email JOIN app.courses c ON c.run_id = p.run_id
      WHERE s.token_hash = $1 AND s.until > now() ORDER BY c.run_id DESC`,
    [hashOf(session)],
  );
  return rows.length ? { email: rows[0].email, courses: rows.map(({ run_id, title, student_id }) => ({ run_id, title, student_id })) } : null;
};

/** This student's snapshot in this course: null when it is not theirs, `none` when nothing was sent for them. */
export const snapshotOf = (pool: SqlPool, email: string, runId: string): Promise<MyCourse | "none" | null> =>
  asReader(pool, email, async (db) => {
    const { rows } = await db.query<any>("SELECT snapshot FROM app.course_people WHERE run_id = $1", [runId]);
    return rows.length ? (rows[0].snapshot ?? "none") : null;
  });

export const signOut = (pool: SqlPool, session: string) => pool.query("DELETE FROM app.sessions WHERE token_hash = $1", [hashOf(session)]);
