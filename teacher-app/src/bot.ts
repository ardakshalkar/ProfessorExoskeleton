/**
 * The conversation: what a teacher's message or tap does.
 *
 * - Commands are rules and cost nothing. Any other text goes to the assistant.
 * - A group is only ever linked, by its teacher, with a code from their
 *   private chat. Nothing else said in a group is answered or read.
 * - One person's messages are handled in order, and nobody waits for anybody
 *   else's.
 */

import { accountOf } from "./allowance.ts";
import { type Model, type Proposal, ask } from "./assistant.ts";
import { type Action, NO, applyToRecords, newCard, stillDue, takeCard, yesNo } from "./cards.ts";
import { digestOf } from "./digest.ts";
import { type Button, type Incoming, type Messenger, type Person, Blocked } from "./messenger.ts";
import {
  type ClassRow,
  type SqlClient,
  type SqlPool,
  type Teacher,
  addClass,
  addDeadline,
  addStudents,
  asOwner,
  asTeacher,
  classesOf,
  deadlinesOf,
  forgetTeacher,
  joinWith,
  markBlocked,
  studentsOf,
  teacherOf,
} from "./store.ts";
import { HELP, T } from "./texts.ts";
import { isTimezone, parseDeadline, read } from "./times.ts";

export interface BotDeps {
  pool: SqlPool;
  messenger: Messenger;
  model: Model;
  modelId: string;
  say: (line: string) => void;
  now?: () => Date;
}

const WAITING = 5;
const HOUR = 3_600_000;
/** Below this part of the month's tokens, an answer says how little is left. */
const LOW = 0.1;

/** Send to a class's group; what the teacher is then told, either way. */
export const postToClass = async (
  deps: Pick<BotDeps, "messenger">,
  cls: Pick<ClassRow, "title" | "group_chat">,
  text: string,
  done: string,
): Promise<string> => {
  if (!cls.group_chat) return T.noGroup(cls.title);
  try {
    await deps.messenger.send(cls.group_chat, text);
    return done;
  } catch (error) {
    return T.notPosted(cls.title, (error as Error).message);
  }
};

/** Send to the teacher. False when they closed the chat, which is remembered. */
export const tellTeacher = async (deps: Pick<BotDeps, "pool" | "messenger">, teacher: Teacher, text: string, buttons?: Button[][]) => {
  try {
    await deps.messenger.send(teacher.chat, text, buttons);
    return true;
  } catch (error) {
    if (!(error instanceof Blocked)) throw error;
    await markBlocked(deps.pool, teacher.id);
    return false;
  }
};

export const createBot = (deps: BotDeps) => {
  const { pool, messenger, say } = deps;
  const clock = deps.now ?? (() => new Date());
  const queues = new Map<string, { last: Promise<void>; waiting: number }>();

  const tell = (teacher: Teacher, text: string, buttons?: Button[][]) => tellTeacher(deps, teacher, text, buttons);
  const own = <R>(teacher: Teacher, work: (db: SqlClient) => Promise<R>) => asTeacher(pool, teacher.id, work);

  /** Show a card: `text`, and a button that does `action`. */
  const show = async (teacher: Teacher, text: string, action: Action, yes?: string) => {
    const nonce = await own(teacher, (db) => newCard(db, teacher, action, clock()));
    await tell(teacher, text, yesNo(nonce, yes));
  };

  /** The class commands are about: the chosen one, else the newest. */
  const currentClass = async (teacher: Teacher): Promise<ClassRow | null> => {
    const all = await own(teacher, classesOf);
    return all.find((entry) => entry.id === teacher.active_class) ?? all.at(-1) ?? null;
  };

  // ------------------------------------------------------------- the assistant

  const toAssistant = async (teacher: Teacher, words: string) => {
    await messenger.typing(teacher.chat);
    const typing = setInterval(() => void messenger.typing(teacher.chat).catch(() => null), 5_000);
    let answer: { text: string; proposals: Proposal[] };
    try {
      answer = await ask(deps, teacher, words, clock());
    } finally {
      clearInterval(typing);
    }
    const { balance, monthly } = await accountOf(pool, teacher.id, clock());
    const low = balance > 0 && balance < monthly * LOW ? T.low(balance) : "";
    const text = [answer.text, low].filter(Boolean).join("\n\n");
    if (text) await tell(teacher, text);
    for (const { text: card, action, yes } of answer.proposals) await show(teacher, card, action, yes);
  };

  // -------------------------------------------------------------- the commands

  const commands: Record<string, (teacher: Teacher, rest: string) => Promise<unknown>> = {
    start: (teacher) => tell(teacher, T.already),
    help: (teacher) => tell(teacher, HELP),

    new: async (teacher, title) => {
      if (!title) return tell(teacher, T.needTitle);
      if (title.length > 100) return tell(teacher, T.tooLong);
      await own(teacher, (db) => addClass(db, teacher.id, title));
      return tell(teacher, T.classMade(title));
    },

    classes: async (teacher) => {
      const current = await currentClass(teacher);
      if (!current) return tell(teacher, T.noClass);
      const { all, buttons } = await own(teacher, async (db) => {
        const all = await classesOf(db);
        const buttons: Button[][] = [];
        for (const cls of all.length > 1 ? all.slice(0, 30) : []) {
          buttons.push([{ text: cls.title, data: await newCard(db, teacher, { do: "choose", class_id: cls.id }, clock()) }]);
        }
        return { all, buttons };
      });
      return tell(teacher, [T.classes, ...all.map((cls) => T.classLine(cls, cls.id === current.id))].join("\n"), buttons);
    },

    students: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      const names = [...new Set(rest.split(/[\n,;]+/).map((name) => name.trim().replace(/\s+/g, " ")).filter(Boolean))];
      if (names.some((name) => name.length > 120)) return tell(teacher, T.tooLong);
      if (names.length) {
        const added = await own(teacher, (db) => addStudents(db, teacher.id, cls.id, names));
        return tell(teacher, T.studentsAdded(cls.title, added, names.length));
      }
      const students = await own(teacher, (db) => studentsOf(db, cls.id));
      if (!students.length) return tell(teacher, T.noStudents(cls.title));
      return tell(teacher, [`«${cls.title}»:`, ...students.map((student, at) => `${at + 1}. ${student.name}`)].join("\n"));
    },

    deadline: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      const parsed = parseDeadline(rest, teacher.timezone, clock());
      if (!parsed) return tell(teacher, T.deadlineHow);
      if (parsed.title.length > 200) return tell(teacher, T.tooLong);
      if (parsed.due <= clock()) return tell(teacher, T.past);
      await own(teacher, (db) => addDeadline(db, teacher.id, cls.id, parsed.title, parsed.due));
      return tell(teacher, T.deadlineAdded(cls.title, parsed.title, read(parsed.due, teacher.timezone)));
    },

    deadlines: async (teacher) => {
      const { lines, buttons } = await own(teacher, async (db) => {
        const lines: string[] = [];
        const buttons: Button[][] = [];
        for (const entry of (await deadlinesOf(db, clock())).slice(0, 20)) {
          lines.push(`• ${T.deadlineAdded(entry.class_title, entry.title, read(entry.due_at, teacher.timezone))}`);
          buttons.push([{ text: T.drop(entry.title), data: await newCard(db, teacher, { do: "drop_deadline", deadline_id: entry.id }, clock()) }]);
        }
        return { lines, buttons };
      });
      return lines.length ? tell(teacher, lines.join("\n"), buttons) : tell(teacher, T.noDeadlines);
    },

    link: async (teacher) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      const code = await own(teacher, (db) => newCard(db, teacher, { do: "link", class_id: cls.id }, clock(), HOUR));
      return tell(teacher, T.link(cls.title, await messenger.groupLink(code)));
    },

    post: async (teacher, text) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!cls.group_chat) return tell(teacher, T.noGroup(cls.title));
      if (!text) return tell(teacher, T.postHow);
      if (text.length > 3500) return tell(teacher, T.tooLong);
      return show(teacher, T.postPlan(cls.title, text), { do: "post", class_id: cls.id, text }, T.send);
    },

    auto: async (teacher) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!cls.group_chat) return tell(teacher, T.noGroup(cls.title));
      const on = !cls.auto_remind;
      return show(teacher, T.autoPlan(cls.title, on), { do: "auto_remind", class_id: cls.id, on });
    },

    today: async (teacher) => {
      const items = await own(teacher, (db) => digestOf(db, teacher, clock()));
      return tell(teacher, items.length ? [T.today, ...items.map((item) => item.line)].join("\n") : T.quiet);
    },

    digest: async (teacher, rest) => {
      const hour = /^\d{1,2}$/.test(rest) && Number(rest) < 24 ? Number(rest) : null;
      if (hour === null && rest !== "off") return tell(teacher, T.digestHow);
      await own(teacher, (db) => db.query("UPDATE app.teachers SET digest_hour = $1", [hour]));
      return tell(teacher, hour === null ? T.digestOff : T.digestAt(hour));
    },

    zone: async (teacher, zone) => {
      if (!isTimezone(zone)) return tell(teacher, T.zoneHow);
      await own(teacher, (db) => db.query("UPDATE app.teachers SET timezone = $1", [zone]));
      return tell(teacher, T.zoneSet(zone, read(clock(), zone)));
    },

    balance: async (teacher) => {
      const { balance, monthly } = await accountOf(pool, teacher.id, clock());
      return tell(teacher, T.balance(balance, monthly));
    },

    forget: (teacher) => show(teacher, T.forgetPlan, { do: "forget" }, T.remove),
  };

  // --------------------------------------------------------------- what arrives

  const join = async (person: Person, chat: string, code: string) => {
    const teacher = code ? await joinWith(pool, code, { channel: messenger.channel, person: person.id, chat, name: person.name }) : null;
    if (teacher) await tell(teacher, T.welcome(teacher.name));
    else await messenger.send(chat, code ? T.wrongCode : T.invited);
  };

  const onText = async (message: Extract<Incoming, { kind: "text" }>) => {
    const command = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(message.text.trim());
    const name = command?.[1]?.toLowerCase();
    const rest = command?.[2]?.trim() ?? "";
    const teacher = await teacherOf(pool, messenger.channel, message.person.id);
    if (!message.private) {
      if (teacher && name === "start" && rest) await linkGroup(teacher, message.chat, rest);
      return;
    }
    if (!teacher) return join(message.person, message.chat, name === "start" ? rest : "");
    if (!name) return toAssistant(teacher, message.text);
    await (Object.hasOwn(commands, name) ? commands[name]!(teacher, rest) : tell(teacher, T.unknown));
  };

  const linkGroup = async (teacher: Teacher, chat: string, code: string) => {
    const cls = await own(teacher, async (db) => {
      const action = await takeCard(db, code, clock());
      if (action?.do !== "link") return null;
      const linked = await db.query<any>(
        // The standing order was for the chat it was given in, not for a new one.
        "UPDATE app.classes SET group_chat = $2, auto_remind = FALSE WHERE id = $1 RETURNING title",
        [action.class_id, chat],
      );
      return linked.rows[0] ?? null;
    });
    if (!cls) return;
    try {
      await messenger.send(chat, T.hello);
    } catch (error) {
      return void (await tell(teacher, T.linkedMute(cls.title, (error as Error).message)));
    }
    await tell(teacher, T.linked(cls.title));
  };

  const onTap = async (message: Extract<Incoming, { kind: "tap" }>) => {
    await messenger.tapped(message.tap);
    const teacher = await teacherOf(pool, messenger.channel, message.person.id);
    if (!teacher || !message.private) return;
    if (message.data === NO) return void (await tell(teacher, T.cancelled));

    // Taken and done in one transaction: if it fails, the card can be tapped again
    // (from a new list). What leaves the database is done after, and only once.
    const { action, said } = await own(teacher, async (db) => {
      const action = await takeCard(db, message.data, clock());
      return { action, said: action ? await applyToRecords(db, teacher, action, clock()) : T.stale };
    });
    if (said !== null || !action) return void (await tell(teacher, said ?? T.stale));

    if (action.do === "post") {
      const { cls, current } = await own(teacher, async (db) => ({
        cls: (await classesOf(db)).find((entry) => entry.id === action.class_id),
        current: !action.deadline || (await stillDue(db, action.deadline, clock())),
      }));
      if (!cls) return void (await tell(teacher, T.stale));
      if (!current) return void (await tell(teacher, T.changed));
      return void (await tell(teacher, await postToClass(deps, cls, action.text, T.posted(cls.title))));
    }
    if (action.do === "ask") return toAssistant(teacher, action.prompt);
    if (action.do === "forget") {
      await forgetTeacher(pool, teacher.id);
      await messenger.send(teacher.chat, T.forgotten);
    }
  };

  const handle = async (message: Incoming): Promise<void> => {
    if (message.kind === "text") return onText(message);
    if (message.kind === "tap") return onTap(message);
    // Not a teacher's act but the messenger's word about a chat, whoever linked it.
    await asOwner(pool, (db) => db.query("UPDATE app.classes SET group_chat = $2 WHERE group_chat = $1", [message.from, message.to]));
  };

  return {
    /** Take a message; it is handled after this person's earlier ones. */
    receive: (message: Incoming): Promise<void> => {
      const key = message.kind === "moved" ? "moved" : message.person.id;
      const queue = queues.get(key) ?? { last: Promise.resolve(), waiting: 0 };
      if (queue.waiting >= WAITING) {
        if (message.kind !== "text" || !message.private) return Promise.resolve();
        return messenger.send(message.chat, T.busy).catch(() => undefined);
      }
      queue.waiting += 1;
      queues.set(key, queue);
      queue.last = queue.last
        .then(() => handle(message))
        .catch(async (error) => {
          // No words of the teacher's in the log: only what kind of thing went wrong.
          say(`a ${message.kind} failed: ${(error as Error).name}: ${(error as Error).message}`);
          if (message.kind !== "moved" && message.private) await messenger.send(message.chat, T.failed).catch(() => null);
        })
        .then(() => {
          queue.waiting -= 1;
          if (!queue.waiting) queues.delete(key);
        });
      return queue.last;
    },
    /** Everything received so far, handled. */
    settled: async () => {
      await Promise.all([...queues.values()].map((queue) => queue.last));
    },
  };
};
