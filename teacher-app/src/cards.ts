/**
 * Cards: a question to the teacher, and what their tap does.
 *
 * What a card does is written down when it is shown and is all a tap can do; a
 * button carries only its nonce. A card is one teacher's (row-level security),
 * is used once, and expires.
 */

import { newClassCode } from "./members.ts";
import type { Button } from "./messenger.ts";
import {
  type SqlClient,
  type Teacher,
  addClass,
  addDeadline,
  addStudents,
  classesOf,
  deadlinesOf,
  hasAudience,
  newNonce,
} from "./store.ts";
import { T } from "./texts.ts";
import { read } from "./times.ts";

export type Action =
  | { do: "add_class"; title: string }
  | { do: "add_students"; class_id: string; names: string[] }
  | { do: "add_deadline"; class_id: string; title: string; due: string }
  | { do: "move_deadline"; deadline_id: string; was: string; due: string }
  | { do: "drop_deadline"; deadline_id: string }
  | { do: "choose"; class_id: string }
  | { do: "auto_remind"; class_id: string; on: boolean }
  | { do: "open_code"; class_id: string; open: boolean }
  | { do: "accept"; member_ids: string[] }
  | { do: "refuse"; member_id: string }
  | { do: "remove"; student_id: string }
  | { do: "reply"; member_id: string; question: string }
  /** Send `text` to one student. */
  | { do: "write"; member_id: string; text: string }
  | { do: "helper"; class_id: string; limit: number }
  /** Send `text` to the class's students. With a deadline, only while it is still due then. */
  | { do: "post"; class_id: string; text: string; deadline?: { id: string; due: string } }
  | { do: "ask"; prompt: string }
  | { do: "link"; class_id: string }
  | { do: "forget" };

const DAY = 86_400_000;

/** The nonce of a new card. */
export const newCard = async (db: SqlClient, teacher: Teacher, action: Action, now: Date, lasts = 2 * DAY): Promise<string> => {
  const nonce = newNonce();
  await db.query("INSERT INTO app.cards (nonce, teacher_id, action, expires_at) VALUES ($1, $2, $3, $4)", [
    nonce,
    teacher.id,
    JSON.stringify(action),
    new Date(now.getTime() + lasts).toISOString(),
  ]);
  return nonce;
};

export const NO = "no";

/** Yes and No under a card. No is not an action: it only takes the buttons away. */
export const yesNo = (nonce: string, yes: string = T.yes): Button[][] => [[{ text: yes, data: nonce }, { text: T.no, data: NO }]];

/** Take a card to act on it: null when it is not theirs, spent or late. Two taps at once get it once. */
export const takeCard = async (db: SqlClient, nonce: string, now: Date): Promise<Action | null> => {
  const taken = await db.query<any>(
    "UPDATE app.cards SET used_at = $2 WHERE nonce = $1 AND used_at IS NULL AND expires_at > $2 RETURNING action",
    [nonce, now.toISOString()],
  );
  const action = taken.rows[0]?.action;
  return action ? ((typeof action === "string" ? JSON.parse(action) : action) as Action) : null;
};

/**
 * Do what only changes the teacher's own records, and say what was done. Null
 * for the actions that reach outside the database, which bot.ts does. The
 * records are looked up again: they may have changed since the card was shown.
 */
export const applyToRecords = async (db: SqlClient, teacher: Teacher, action: Action, now: Date): Promise<string | null> => {
  const classNow = async (id: string) => (await classesOf(db)).find((entry) => entry.id === id);
  switch (action.do) {
    case "add_class":
      await addClass(db, teacher.id, action.title);
      return T.classMade(action.title);
    case "add_students": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      return T.studentsAdded(cls.title, await addStudents(db, teacher.id, cls.id, action.names), action.names.length);
    }
    case "add_deadline": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      if (new Date(action.due) <= now) return T.past;
      await addDeadline(db, teacher.id, cls.id, action.title, new Date(action.due));
      return T.deadlineAdded(cls.title, action.title, read(new Date(action.due), teacher.timezone));
    }
    case "move_deadline": {
      if (new Date(action.due) <= now) return T.past;
      const moved = await db.query<any>("UPDATE app.deadlines SET due_at = $2 WHERE id = $1 AND due_at = $3 RETURNING title", [
        action.deadline_id,
        action.due,
        action.was,
      ]);
      return moved.rows[0] ? T.moved(moved.rows[0].title, read(new Date(action.due), teacher.timezone)) : T.stale;
    }
    case "drop_deadline": {
      const gone = await db.query<any>("DELETE FROM app.deadlines WHERE id = $1 RETURNING title", [action.deadline_id]);
      return gone.rows[0] ? T.dropped(gone.rows[0].title) : T.stale;
    }
    case "choose": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      await db.query("UPDATE app.teachers SET active_class = $1", [cls.id]);
      return T.chosen(cls.title);
    }
    case "auto_remind": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      if (action.on && !hasAudience(cls)) return T.nobody(cls.title);
      await db.query("UPDATE app.classes SET auto_remind = $2 WHERE id = $1", [cls.id, action.on]);
      return T.autoDone(cls.title, action.on);
    }
    case "helper": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      await db.query("UPDATE app.classes SET helper_limit = $2 WHERE id = $1", [cls.id, action.limit]);
      return T.helperOn(cls.title, action.limit);
    }
    case "open_code": {
      const cls = await classNow(action.class_id);
      if (!cls) return T.stale;
      if (action.open) {
        await db.query("UPDATE app.classes SET join_code = $2 WHERE id = $1", [cls.id, newClassCode()]);
        return null; // bot.ts shows it
      }
      await db.query("UPDATE app.classes SET join_code = NULL WHERE id = $1", [cls.id]);
      return T.codeClosed(cls.title);
    }
    default:
      return null;
  }
};

/** Whether a `post` about a deadline still says the truth. */
export const stillDue = async (db: SqlClient, deadline: { id: string; due: string }, now: Date): Promise<boolean> =>
  (await deadlinesOf(db, now, deadline.id)).some((entry) => entry.due_at.toISOString() === deadline.due);
