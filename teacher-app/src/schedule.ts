/**
 * What the app does without being asked (APP-5). None of it calls the model.
 *
 * - **The morning digest**, at the teacher's hour, when there is something
 *   they have not been told. A server that was down sends it up to two hours
 *   late, and then not at all.
 * - **Reminders to the students**, 48 and 24 hours before a deadline: sent under
 *   the class's standing order, else a card. Never at night, so a reminder may
 *   be hours late, and its text says when the work is due, not how long is left.
 *
 * Each is claimed in the database before it is sent, so two ticks, or two
 * servers by mistake, send it once. What fails to reach the teacher is tried
 * again; what goes to students is delivery.ts's to account for. The tick also
 * sends on what was waiting there, and tells of students who came.
 */

import { reminderText, reminderWindows } from "@ainar/core/src/triggers.ts";

import { type BotDeps, announceStudents, sendWaiting, tellTeacher } from "./bot.ts";
import { newCard, yesNo } from "./cards.ts";
import { enqueue } from "./delivery.ts";
import { type DigestItem, digestOf } from "./digest.ts";
import type { Button } from "./messenger.ts";
import { type Teacher, asTeacher, awayWithUnsent, claim, classesOf, deadlinesOf, hasAudience, reachableTeachers, sweep } from "./store.ts";
import { T } from "./texts.ts";
import { localHour, read } from "./times.ts";

const DIGEST_LATE = 2;
const DAY_STARTS = 8;
const DAY_ENDS = 21;

type Deps = Pick<BotDeps, "pool" | "messenger" | "say">;

const unclaim = (deps: Deps, teacher: Teacher, keys: string[]) =>
  asTeacher(deps.pool, teacher.id, (db) => db.query("DELETE FROM app.told WHERE key = ANY($1)", [keys]));

const morningDigest = async (deps: Deps, teacher: Teacher, now: Date) => {
  const hour = localHour(now, teacher.timezone);
  if (teacher.digest_hour === null || hour < teacher.digest_hour || hour > teacher.digest_hour + DIGEST_LATE) return;

  const fresh = await asTeacher(deps.pool, teacher.id, async (db) => {
    const items: DigestItem[] = [];
    for (const item of await digestOf(db, teacher, now)) if (await claim(db, teacher.id, item.key)) items.push(item);
    // One offer, for the nearest thing there is still time to prepare for.
    const next = items.find((item) => item.stage !== "closed")?.deadline;
    if (!next) return { items, buttons: undefined };
    const prompt = T.planPrompt(next.class_title, next.title, read(next.due_at, teacher.timezone));
    const buttons: Button[][] = [[{ text: T.plan(next.title), data: await newCard(db, teacher, { do: "ask", prompt }, now) }]];
    return { items, buttons };
  });
  if (!fresh.items.length) return;
  try {
    await tellTeacher(deps, teacher, [T.digest, ...fresh.items.map((item) => item.line)].join("\n"), fresh.buttons);
  } catch (error) {
    await unclaim(deps, teacher, fresh.items.map((item) => item.key));
    throw error;
  }
};

const reminders = async (deps: Deps, teacher: Teacher, now: Date) => {
  const hour = localHour(now, teacher.timezone);
  if (hour < DAY_STARTS || hour >= DAY_ENDS) return;

  for (const deadline of await asTeacher(deps.pool, teacher.id, (db) => deadlinesOf(db, now))) {
    const due = deadline.due_at.getTime();
    const window = reminderWindows(due).find(({ at, until }) => at <= now.getTime() && now.getTime() < until);
    if (!window) continue;
    const dueIso = deadline.due_at.toISOString();
    const key = `remind:${deadline.id}:${window.hours}:${dueIso}`;
    const text = reminderText(
      T.reminder,
      { title: deadline.title, due: dueIso, hours: window.hours, course: deadline.class_title },
      teacher.timezone,
    );

    // The class is read again with the claim: the order may have been revoked since the list was made.
    const step = await asTeacher(deps.pool, teacher.id, async (db) => {
      const cls = (await classesOf(db)).find((entry) => entry.id === deadline.class_id);
      const [still] = await deadlinesOf(db, now, deadline.id);
      if (!cls || !hasAudience(cls) || still?.due_at.getTime() !== due || !(await claim(db, teacher.id, key))) return null;
      if (cls.auto_remind) {
        await enqueue(db, teacher, cls, { id: key, text, done: T.reminded(cls.title, text), until: new Date(window.until), deadline: { id: deadline.id, due: dueIso }, standing: true });
        return null; // sent below, with whatever else is waiting
      }
      const action = { do: "post", class_id: cls.id, text, deadline: { id: deadline.id, due: dueIso } } as const;
      return { cls, nonce: await newCard(db, teacher, action, now, window.until - now.getTime()) };
    });
    if (!step) continue;

    try {
      await tellTeacher(deps, teacher, T.postPlan(step.cls, text), yesNo(step.nonce, T.send));
    } catch (error) {
      await unclaim(deps, teacher, [key]);
      throw error;
    }
  }
};

/** One look at every teacher. One teacher's trouble is not the next one's. */
export const tick = async (deps: Deps, now = new Date()): Promise<void> => {
  for (const teacher of await reachableTeachers(deps.pool)) {
    for (const [name, work] of [["students", announceStudents], ["digest", morningDigest], ["reminders", reminders], ["delivery", sendWaiting]] as const) {
      await work(deps, teacher, now).catch((error) => deps.say(`schedule: ${name}: ${(error as Error).name}: ${(error as Error).message}`));
    }
  }
  // What they confirmed is still sent.
  for (const teacher of await awayWithUnsent(deps.pool)) {
    await sendWaiting(deps, teacher, now).catch((error) => deps.say(`schedule: delivery: ${(error as Error).name}: ${(error as Error).message}`));
  }
  await sweep(deps.pool);
};

/** Tick every minute, never two at once. Returns what stops it, after the tick that runs. */
export const startSchedule = (deps: Deps, every = 60_000): (() => Promise<void>) => {
  let running: Promise<void> | null = null;
  const run = () => {
    running ??= tick(deps)
      .catch((error) => deps.say(`schedule: ${(error as Error).message}`))
      .finally(() => (running = null));
  };
  const timer = setInterval(run, every);
  run();
  return async () => {
    clearInterval(timer);
    await running;
  };
};
