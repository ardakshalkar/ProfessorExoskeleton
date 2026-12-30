/**
 * Students as people in the messenger: joining a class, being let in, leaving.
 *
 * Most of it runs as the owner, because it comes before the person is known to
 * be anyone's student. Every query here therefore names the person or the class.
 */

import { createHash, randomInt } from "node:crypto";

import { untieIn } from "./page-link.ts";
import { type SqlClient, type SqlPool, asOwner } from "./store.ts";

/** No vowels, so no words; no 0, 1, O, I or L, so it can be read off a board. */
const LETTERS = "BCDFGHJKMNPQRSTVWXZ23456789";
export const newClassCode = (): string => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/** What was typed as a class code, or null: `bcdf-2345` is one. */
export const classCodeIn = (text: string): string | null => {
  const code = text.trim().toUpperCase().replace(/[\s-]/g, "");
  return code.length === 8 && [...code].every((letter) => LETTERS.includes(letter)) ? code : null;
};

export interface Who {
  channel: string;
  person: string;
}

export interface Member extends Who {
  id: string;
  name: string;
  chat: string;
  state: "waiting" | "joined" | "refused";
  class_id: string;
  class_title: string;
  helper_limit: number | null;
  teacher_id: string;
  timezone: string;
}

/** A person's classes, the one their words are about first. */
export const membershipsOf = async (pool: SqlPool, who: Who): Promise<Member[]> =>
  (
    await pool.query<any>(
      `SELECT m.id, m.channel, m.person, m.name, m.chat, m.state, m.class_id, c.title AS class_title, c.helper_limit, m.teacher_id, t.timezone
         FROM app.members m JOIN app.classes c ON c.id = m.class_id JOIN app.teachers t ON t.id = m.teacher_id
        WHERE m.channel = $1 AND m.person = $2 ORDER BY (m.state = 'joined') DESC, m.chosen_at DESC`,
      [who.channel, who.person],
    )
  ).rows;

/** They wrote, so they can be written to. */
export const unblock = (pool: SqlPool, who: Who) =>
  pool.query("UPDATE app.members SET blocked_at = NULL WHERE channel = $1 AND person = $2 AND blocked_at IS NOT NULL", [who.channel, who.person]);

export const choose = async (pool: SqlPool, who: Who, memberId: string): Promise<boolean> =>
  (
    await pool.query(
      "UPDATE app.members SET chosen_at = clock_timestamp() WHERE id = $3 AND channel = $1 AND person = $2 AND state = 'joined' RETURNING id",
      [who.channel, who.person, memberId],
    )
  ).rows.length > 0;

/**
 * Out of one class, or of all: their link to the name, their words, their
 * questions still with the teacher, what they were on the way to; and with all,
 * the tie to their own page (page-link.ts). What stays a
 * while is what would let them start over: that they were refused, without the
 * name, and how much of a limit they used.
 */
export const leave = (pool: SqlPool, who: Who, memberId: string | null = null): Promise<void> =>
  asOwner(pool, async (db) => {
    const mine = "channel = $1 AND person = $2 AND ($3::uuid IS NULL OR id = $3::uuid)";
    const values = [who.channel, who.person, memberId];
    const gone = await db.query<any>(`DELETE FROM app.members WHERE ${mine} AND state <> 'refused' RETURNING id`, values);
    const kept = await db.query<any>(`UPDATE app.members SET name = '—', email = NULL WHERE ${mine} RETURNING id`, values);
    const ids = [...gone.rows, ...kept.rows].map((row: any) => row.id);
    await db.query("DELETE FROM app.cards WHERE action->>'member_id' = ANY($1)", [ids]);
    await db.query("UPDATE app.teachers SET replying = NULL WHERE replying->>'member_id' = ANY($1)", [ids]);
    if (memberId) return;
    await db.query("DELETE FROM app.joining WHERE channel = $1 AND person = $2", [who.channel, who.person]);
    await untieIn(db, who);
  });

// ------------------------------------------------------------------- on the way in

export interface OpenClass {
  id: string;
  title: string;
  teacher_id: string;
  email_domain: string | null;
}

export const classByCode = async (pool: SqlPool, code: string): Promise<OpenClass | null> =>
  (await pool.query<any>("SELECT id, title, teacher_id, email_domain FROM app.classes WHERE join_code = $1", [code])).rows[0] ?? null;

export interface Joining {
  class_id: string;
  class_title: string;
  teacher_id: string;
  email_domain: string | null;
  helper: boolean;
  step: "name" | "email" | "code";
  name: string | null;
  email: string | null;
}

export const joiningOf = async (pool: SqlPool, who: Who): Promise<Joining | null> =>
  (
    await pool.query<any>(
      `SELECT j.class_id, c.title AS class_title, c.teacher_id, c.email_domain, c.helper_limit IS NOT NULL AS helper, j.step, j.name, j.email
         FROM app.joining j JOIN app.classes c ON c.id = j.class_id
        WHERE j.channel = $1 AND j.person = $2 AND j.at > now() - interval '1 day' AND c.join_code IS NOT NULL`,
      [who.channel, who.person],
    )
  ).rows[0] ?? null;

export const startJoining = (pool: SqlPool, who: Who, classId: string) =>
  pool.query(
    `INSERT INTO app.joining (channel, person, class_id, step) VALUES ($1, $2, $3, 'name')
     ON CONFLICT (channel, person) DO UPDATE
       SET class_id = EXCLUDED.class_id, step = 'name', name = NULL, email = NULL, code_hash = NULL, code_until = NULL, tries = 0, at = now()`,
    [who.channel, who.person, classId],
  );

export const stopJoining = (pool: SqlPool, who: Who) =>
  pool.query("DELETE FROM app.joining WHERE channel = $1 AND person = $2", [who.channel, who.person]);

export const nameGiven = (pool: SqlPool, who: Who, name: string) =>
  pool.query("UPDATE app.joining SET name = $3, step = 'email' WHERE channel = $1 AND person = $2", [who.channel, who.person, name]);

const personKey = (who: Who) => `${who.channel}:${who.person}`;
/** Six digits are few, so the hash is no secret keeper; the tries and the minutes are. It keeps codes out of a dump read at a glance. */
const hashOf = (who: Who, code: string) => createHash("sha256").update(`${personKey(who)}:${code}`).digest("hex");

const MAILS_A_DAY = 3;
const TRIES = 5;

/** A code to send to this address, or null when this person or this address had enough today. */
export const newMailCode = (pool: SqlPool, who: Who, email: string): Promise<string | null> =>
  asOwner(pool, async (client) => {
    // One at a time, or two at once would both see room for one more.
    await client.query("LOCK TABLE app.mails IN SHARE ROW EXCLUSIVE MODE");
    const sent = await client.query<any>(
      `SELECT count(*) FILTER (WHERE person = $1)::int AS person, count(*) FILTER (WHERE email = $2)::int AS email
         FROM app.mails WHERE at > now() - interval '1 day'`,
      [personKey(who), email],
    );
    if (sent.rows[0].person >= MAILS_A_DAY || sent.rows[0].email >= MAILS_A_DAY) return null;
    await client.query("INSERT INTO app.mails (person, email) VALUES ($1, $2)", [personKey(who), email]);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    await client.query(
      `UPDATE app.joining SET step = 'code', email = $3, code_hash = $4, code_until = now() + interval '15 minutes', tries = 0
        WHERE channel = $1 AND person = $2`,
      [who.channel, who.person, email, hashOf(who, code)],
    );
    return code;
  });

/** Whether the code is right. Each try counts, right or wrong, and the last one ends the code. */
export const checkMailCode = async (pool: SqlPool, who: Who, code: string): Promise<boolean> =>
  (
    await pool.query<any>(
      `UPDATE app.joining SET tries = tries + 1
        WHERE channel = $1 AND person = $2 AND step = 'code' AND code_until > now() AND tries < $3
        RETURNING code_hash = $4 AS right`,
      [who.channel, who.person, TRIES, hashOf(who, code)],
    )
  ).rows[0]?.right === true;

const MOST_WAITING = 200;

/**
 * Ask to be let in; with `email`, which the caller has proved, be let in. What
 * came of it: `full` is a class with too many waiting, `taken` an address
 * somebody in the class already used.
 */
export const enter = (
  pool: SqlPool,
  who: Who & { chat: string },
  joining: Joining,
  email: string | null,
): Promise<"waiting" | "joined" | "full" | "taken"> =>
  asOwner(pool, async (client) => {
    // The class's row is the lock: joins of one class go one after another.
    await client.query("SELECT 1 FROM app.classes WHERE id = $1 FOR UPDATE", [joining.class_id]);
    const now = await client.query<any>(
      `SELECT count(*) FILTER (WHERE state = 'waiting')::int AS waiting, count(*) FILTER (WHERE email = $2)::int AS taken
         FROM app.members WHERE class_id = $1`,
      [joining.class_id, email],
    );
    if (now.rows[0].taken) return "taken";
    if (!email && now.rows[0].waiting >= MOST_WAITING) return "full";
    await client.query("DELETE FROM app.joining WHERE channel = $1 AND person = $2", [who.channel, who.person]);
    const made = await client.query<any>(
      `INSERT INTO app.members (teacher_id, class_id, channel, person, chat, name, email, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'waiting') ON CONFLICT DO NOTHING RETURNING id`,
      [joining.teacher_id, joining.class_id, who.channel, who.person, who.chat, joining.name, email],
    );
    if (email && made.rows[0]) await letIn(client, [made.rows[0].id]);
    return email ? "joined" : "waiting";
  });

// -------------------------------------------------- the teacher's side, as either role

export interface Waiting {
  id: string;
  name: string;
  class_title: string;
  /** Someone who joined already has this name: one of the two is not who they say. */
  twice: boolean;
  /** The teacher's list has names nobody took yet, and this is none of them. */
  unknown: boolean;
}

export const waitingOf = async (db: SqlClient): Promise<Waiting[]> =>
  (
    await db.query<any>(
      `SELECT m.id, m.name, c.title AS class_title,
              EXISTS (SELECT 1 FROM app.students s JOIN app.members o ON o.student_id = s.id
                       WHERE s.class_id = m.class_id AND lower(s.name) = lower(m.name)) AS twice,
              EXISTS (SELECT 1 FROM app.students s WHERE s.class_id = m.class_id
                       AND NOT EXISTS (SELECT 1 FROM app.members o WHERE o.student_id = s.id))
                AND NOT EXISTS (SELECT 1 FROM app.students s WHERE s.class_id = m.class_id AND lower(s.name) = lower(m.name)) AS unknown
         FROM app.members m JOIN app.classes c ON c.id = m.class_id
        WHERE m.state = 'waiting' ORDER BY m.created_at`,
    )
  ).rows;

export interface LetIn {
  helper: boolean;
  id: string;
  name: string;
  chat: string;
  class_title: string;
}

/**
 * Let waiting students in, each under a name of the roster: the one they typed
 * if it is there and free, else a new one. Those let in already are passed over.
 */
export const letIn = async (db: SqlClient, memberIds: string[]): Promise<LetIn[]> => {
  const all: LetIn[] = [];
  // One at a time in a class, or two could take the same free name.
  await db.query("SELECT 1 FROM app.classes WHERE id IN (SELECT class_id FROM app.members WHERE id = ANY($1)) ORDER BY id FOR UPDATE", [memberIds]);
  for (const id of memberIds) {
    const found = await db.query<any>(
      `SELECT m.id, m.name, m.chat, m.class_id, m.teacher_id, c.title AS class_title, c.helper_limit
         FROM app.members m JOIN app.classes c ON c.id = m.class_id WHERE m.id = $1 AND m.state = 'waiting' FOR UPDATE OF m`,
      [id],
    );
    const member = found.rows[0];
    if (!member) continue;
    let student = (
      await db.query<any>(
        `SELECT s.id FROM app.students s WHERE s.class_id = $1 AND lower(s.name) = lower($2)
            AND NOT EXISTS (SELECT 1 FROM app.members m WHERE m.student_id = s.id) LIMIT 1`,
        [member.class_id, member.name],
      )
    ).rows[0]?.id;
    for (let copy = 1; !student; copy += 1) {
      student = (
        await db.query<any>(
          `INSERT INTO app.students (teacher_id, class_id, name) SELECT $1, $2, $3::text
            WHERE NOT EXISTS (SELECT 1 FROM app.students WHERE class_id = $2 AND lower(name) = lower($3::text))
           ON CONFLICT DO NOTHING RETURNING id`,
          [member.teacher_id, member.class_id, copy === 1 ? member.name : `${member.name} (${copy})`],
        )
      ).rows[0]?.id;
    }
    const joined = await db.query("UPDATE app.members SET state = 'joined', student_id = $2 WHERE id = $1 AND state = 'waiting' RETURNING id", [id, student]);
    if (joined.rows.length) all.push({ id, name: member.name, chat: member.chat, class_title: member.class_title, helper: member.helper_limit !== null });
  }
  return all;
};

// ------------------------------------------------------------------ limits of a day

/** One more of today's `limit`, or false. Two at once cannot both be the last. */
type InClass = Pick<Member, "class_id" | "channel" | "person">;

export const useOne = async (pool: SqlPool, who: InClass, kind: "ask" | "helper", day: string, limit: number): Promise<boolean> =>
  (
    await pool.query(
      `INSERT INTO app.day_use (class_id, channel, person, kind, day, used) VALUES ($1, $2, $3, $4, $5, 1)
       ON CONFLICT (class_id, channel, person, kind, day) DO UPDATE SET used = day_use.used + 1 WHERE day_use.used < $6 RETURNING used`,
      [who.class_id, who.channel, who.person, kind, day, limit],
    )
  ).rows.length > 0;

export const giveBack = (pool: SqlPool, who: InClass, kind: "ask" | "helper", day: string) =>
  pool.query("UPDATE app.day_use SET used = used - 1 WHERE class_id = $1 AND channel = $2 AND person = $3 AND kind = $4 AND day = $5 AND used > 0", [who.class_id, who.channel, who.person, kind, day]);

/** What a class's students asked of the assistant in a week: numbers, and never words. */
export const helperUse = async (pool: SqlPool, classId: string): Promise<{ questions: number; students: number }> =>
  (
    await pool.query<any>(
      `SELECT coalesce(sum(used), 0)::int AS questions, count(DISTINCT (channel, person))::int AS students
         FROM app.day_use WHERE class_id = $1 AND kind = 'helper' AND used > 0`,
      [classId],
    )
  ).rows[0];
