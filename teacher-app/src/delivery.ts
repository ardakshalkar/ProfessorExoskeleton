/**
 * What the teacher sends to students, each copy on its own row.
 *
 * `enqueue` writes down who gets a message, in the transaction that decided to
 * send it. `drain` sends what is waiting; the tap that made it calls it, and
 * every tick does too, so a server that stopped halfway goes on with those not
 * reached yet. A copy is claimed before it is sent, so nobody gets it twice;
 * one whose fate is unknown is reported, not repeated.
 *
 * The teacher reads one line for the whole message when no copy is left.
 */

import { type Messenger, Blocked } from "./messenger.ts";
import { type ClassRow, type SqlClient, type SqlPool, type Teacher, asTeacher } from "./store.ts";
import { T } from "./texts.ts";

interface Deps {
  pool: SqlPool;
  messenger: Messenger;
}

/** The tells of a teacher, given by bot.ts: false when they closed the chat. */
export type Tell = (teacher: Teacher, text: string) => Promise<boolean>;

export const enqueue = async (
  db: SqlClient,
  teacher: Teacher,
  cls: Pick<ClassRow, "id" | "title" | "group_chat">,
  /** `id` makes it happen once; `only` is one student instead of the class. */
  message: {
    id: string;
    text: string;
    done: string;
    until: Date;
    only?: string;
    /** Send only while this is still due then. `standing`: and while the class has its standing order. */
    deadline?: { id: string; due: string };
    standing?: boolean;
  },
): Promise<void> => {
  const made = await db.query(
    `INSERT INTO app.batches (teacher_id, id, class_title, text, done, until, only_member, deadline_id, due_at, standing)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT DO NOTHING RETURNING id`,
    [
      teacher.id, message.id, cls.title, message.text, message.done, message.until.toISOString(),
      message.only ?? null, message.deadline?.id ?? null, message.deadline?.due ?? null, message.standing ?? false,
    ],
  );
  if (!made.rows.length) return;
  await db.query(
    `INSERT INTO app.deliveries (teacher_id, batch, chat, member_id)
     SELECT $1, $2, chat, id FROM app.members WHERE class_id = $3 AND state = 'joined' AND ($4::uuid IS NULL OR id = $4::uuid)
     ON CONFLICT DO NOTHING`,
    [teacher.id, message.id, cls.id, message.only ?? null],
  );
  if (cls.group_chat && !message.only) {
    await db.query("INSERT INTO app.deliveries (teacher_id, batch, chat) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [teacher.id, message.id, cls.group_chat]);
  }
};

export const drain = async (deps: Deps, tell: Tell, teacher: Teacher, now: Date): Promise<void> => {
  const own = <R>(work: (db: SqlClient) => Promise<R>) => asTeacher(deps.pool, teacher.id, work);

  await own(async (db) => {
    // Longer than any send takes: whoever claimed it is gone.
    await db.query("UPDATE app.deliveries SET state = 'failed', error = $1 WHERE state = 'sending' AND at < now() - interval '5 minutes'", [T.fateUnknown]);
    await db.query(
      `UPDATE app.deliveries d SET state = 'failed', error = $1 FROM app.batches b
        WHERE b.teacher_id = d.teacher_id AND b.id = d.batch AND d.state = 'queued' AND b.until <= $2`,
      [T.tooLate, now.toISOString()],
    );
  });

  for (;;) {
    const next = await own(async (db) => {
      await db.query(
        `UPDATE app.deliveries d SET state = 'failed', error = $1 FROM app.batches b
          WHERE b.teacher_id = d.teacher_id AND b.id = d.batch AND d.state = 'queued' AND b.deadline_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM app.deadlines l JOIN app.classes c ON c.id = l.class_id
                             WHERE l.id = b.deadline_id AND l.due_at = b.due_at AND (c.auto_remind OR NOT b.standing))`,
        [T.outdated],
      );
      const claimed = await db.query<any>(
        `UPDATE app.deliveries SET state = 'sending', at = now()
          WHERE id = (SELECT id FROM app.deliveries WHERE state = 'queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING id, batch, chat, member_id`,
      );
      const row = claimed.rows[0];
      if (!row) return null;
      const [batch] = (await db.query<any>("SELECT class_title, text FROM app.batches WHERE id = $1", [row.batch])).rows;
      return { ...row, ...batch };
    });
    if (!next) break;
    const ended = (state: string, error: string | null = null) =>
      own((db) => db.query("UPDATE app.deliveries SET state = $2, error = $3 WHERE id = $1", [next.id, state, error]));
    try {
      // A group is one class's; in a private chat with the bot a student may have several.
      await deps.messenger.send(next.chat, next.member_id ? T.toStudent(next.class_title, next.text) : next.text);
    } catch (error) {
      if ((error as { retryAfter?: number }).retryAfter) {
        await ended("queued");
        return; // the messenger asked for a pause; the next tick goes on
      }
      const closed = error instanceof Blocked && next.member_id;
      if (closed) await own((db) => db.query("UPDATE app.members SET blocked_at = now() WHERE id = $1", [next.member_id]));
      await ended("failed", closed ? T.closedChat : (error as Error).message);
      continue;
    }
    await ended("sent");
  }

  const finished = await own((db) =>
    db.query<any>(
      `UPDATE app.batches b SET reported_at = now() WHERE reported_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM app.deliveries d WHERE d.batch = b.id AND d.state IN ('queued', 'sending'))
        RETURNING id, class_title, done`,
    ),
  );
  for (const batch of finished.rows) {
    try {
      const { rows } = await own((db) =>
        db.query<any>(
          `SELECT d.state, d.error, m.id AS member_id, m.name FROM app.deliveries d LEFT JOIN app.members m ON m.id = d.member_id
            WHERE d.batch = $1 ORDER BY m.name`,
          [batch.id],
        ),
      );
      await tell(teacher, T.delivered(batch, rows));
    } catch (error) {
      await own((db) => db.query("UPDATE app.batches SET reported_at = NULL WHERE id = $1", [batch.id]));
      throw error;
    }
  }
};
