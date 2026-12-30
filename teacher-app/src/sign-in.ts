/**
 * How a student gets into their own page (BACKLOG E49, MYC-4): a code to the
 * address the class list has for them.
 *
 * The list is the proof. An address on the university's domain says only that
 * somebody works or studies there (APP-15); an address on the list is one
 * student of one course. One that is not on it gets no letter, and is told
 * nothing: the answer to every address is the same, so this cannot be used to
 * ask who takes a course.
 *
 * All of it comes before anybody is known, so it runs as the owner, and every
 * query names the address, the browser's own secret or the session.
 */

import { createHash, randomBytes, randomInt } from "node:crypto";

import type { MyCourse } from "@ainar/core/src/my-course.ts";

import { type SqlClient, type SqlPool, asOwner, asReader } from "./store.ts";

/** Letters to one address in a day. Somebody else can use them up, so more than a student needs. */
const LETTERS_A_DAY = 6;
const TRIES = 5;
const CODE_MINUTES = 15;
export const SESSION_DAYS = 30;

const secret = (): string => randomBytes(32).toString("base64url");
const hashOf = (...parts: string[]): string => createHash("sha256").update(parts.join(":")).digest("hex");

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
 * half a class let in, the other half would only be told that no letter came.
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

// ----------------------------------------------------------------------- the code

export interface Asked {
  /** The browser's own secret. A code works only where it was asked for. */
  browser: string;
  /** What to send, or null when there is nobody to send it to. The student is not told which. */
  letter: { to: string; code: string } | null;
}

/** Ask for a code. The browser gets its secret whether or not a letter goes. */
export const askForCode = async (pool: SqlPool, typed: string): Promise<Asked> => {
  const browser = secret();
  const email = addressOf(typed);
  if (!email) return { browser, letter: null };
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const goes = await asOwner(pool, async (db) => {
    // One at a time, or two at once would both see room for one more.
    await db.query("LOCK TABLE app.mails IN SHARE ROW EXCLUSIVE MODE");
    const { rows } = await db.query<any>(
      `SELECT EXISTS (SELECT 1 FROM app.course_people WHERE email = $1) AS listed,
              (SELECT count(*)::int FROM app.mails WHERE person = 'web' AND email = $1 AND at > now() - interval '1 day') AS sent`,
      [email],
    );
    if (!rows[0].listed || rows[0].sent >= LETTERS_A_DAY) return false;
    await db.query("INSERT INTO app.mails (person, email) VALUES ('web', $1)", [email]);
    await db.query(
      "INSERT INTO app.sign_in_codes (browser_hash, email, code_hash, until) VALUES ($1, $2, $3, now() + make_interval(mins => $4))",
      [hashOf(browser), email, hashOf(browser, code), CODE_MINUTES],
    );
    return true;
  });
  return { browser, letter: goes ? { to: email, code } : null };
};

/**
 * The address a right code was sent to, or null. Each try counts, right or
 * wrong; the code is spent when used, and five tries end it.
 */
export const codeFits = async (db: SqlClient, browser: string, typed: string): Promise<string | null> => {
  const { rows } = await db.query<any>(
    `UPDATE app.sign_in_codes SET tries = tries + 1 WHERE browser_hash = $1 AND until > now() AND tries < $2
     RETURNING email, code_hash = $3 AS right`,
    [hashOf(browser), TRIES, hashOf(browser, typed.replace(/\s/g, ""))],
  );
  if (rows[0]?.right !== true) return null;
  await db.query("DELETE FROM app.sign_in_codes WHERE browser_hash = $1", [hashOf(browser)]);
  return rows[0].email;
};

/** `via` is the messenger account it is opened from, if one. */
export const newSession = async (db: SqlClient, email: string, hours: number, via: string | null = null): Promise<string> => {
  const session = secret();
  await db.query("INSERT INTO app.sessions (token_hash, email, until, via) VALUES ($1, $2, now() + make_interval(hours => $3), $4)", [hashOf(session), email, hours, via]);
  return session;
};

/** The session for a right code, or null. */
export const useCode = (pool: SqlPool, browser: string, typed: string): Promise<string | null> =>
  asOwner(pool, async (db) => {
    const email = await codeFits(db, browser, typed);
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
