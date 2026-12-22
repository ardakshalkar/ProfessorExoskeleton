/** What is worth a teacher's attention now, by rule. No model, no tokens. */

import { type Deadline, type SqlClient, type Teacher, deadlinesOf } from "./store.ts";
import { T } from "./texts.ts";
import { localDay, read } from "./times.ts";

const DAY = 86_400_000;

export interface DigestItem {
  /** The fact, so it is told once: a moved deadline is a new fact. */
  key: string;
  line: string;
  stage: "closed" | "soon" | "week";
  deadline: Deadline;
}

/** Deadlines that closed since yesterday, are today or tomorrow, or are within the week. */
export const digestOf = async (db: SqlClient, teacher: Teacher, now: Date): Promise<DigestItem[]> => {
  const tomorrow = localDay(new Date(now.getTime() + DAY), teacher.timezone);
  return (await deadlinesOf(db, new Date(now.getTime() - DAY)))
    .filter((entry) => entry.due_at.getTime() < now.getTime() + 7 * DAY)
    .map((deadline) => {
      const due = read(deadline.due_at, teacher.timezone);
      const stage = deadline.due_at <= now ? "closed" : localDay(deadline.due_at, teacher.timezone) <= tomorrow ? "soon" : "week";
      return {
        key: `${stage}:${deadline.id}:${deadline.due_at.toISOString()}`,
        line: T[stage](deadline.class_title, deadline.title, due),
        stage,
        deadline,
      };
    });
};
