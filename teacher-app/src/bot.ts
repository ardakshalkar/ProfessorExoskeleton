/**
 * The conversation: what a teacher's message or tap does.
 *
 * - Commands are rules and cost nothing. Any other text goes to the assistant.
 * - A teacher's words are handled here, a student's in students.ts. Someone who
 *   is both is a teacher until they open a class link, and again after /teacher.
 * - A group is only ever linked, by its teacher, with a code from their
 *   private chat. Nothing else said in a group is answered or read.
 * - One person's messages are handled in order, and nobody waits for anybody
 *   else's.
 */

import { accountOf, spentByStudents } from "./allowance.ts";
import { type Model, type Proposal, ask } from "./assistant.ts";
import { type Action, NO, applyToRecords, newCard, stillDue, takeCard, yesNo } from "./cards.ts";
import { drain, enqueue } from "./delivery.ts";
import { digestOf } from "./digest.ts";
import { type Mailer, domainIn } from "./mail.ts";
import { type LetIn, type Member, helperUse, letIn, membershipsOf, newClassCode, waitingOf } from "./members.ts";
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
  claim,
  classesOf,
  deadlinesOf,
  forgetTeacher,
  hasAudience,
  joinWith,
  markBlocked,
  newNonce,
  studentsOf,
  teacherById,
  teacherOf,
} from "./store.ts";
import { createPageLink, untie } from "./page-link.ts";
import { createStudents } from "./students.ts";
import { HELP, P, S, T } from "./texts.ts";
import { isTimezone, parseDeadline, read } from "./times.ts";

export interface BotDeps {
  pool: SqlPool;
  messenger: Messenger;
  model: Model;
  modelId: string;
  /** Null when this server cannot send email: then nobody joins by it. */
  mailer?: Mailer | null;
  /** The address that opens a student's own page from here (page-link.ts); null when it does not. */
  page?: string | null;
  say: (line: string) => void;
  now?: () => Date;
}

const WAITING = 5;
const HOUR = 3_600_000;
/** Below this part of the month's tokens, an answer says how little is left. */
const LOW = 0.1;

/** How long a message to students may still be sent when it could not be at once. */
const SEND_WITHIN = 6 * HOUR;
/** How long the teacher's next words are taken for the answer to a student. */
const REPLY_WITHIN = HOUR / 2;
/** Students come thirty at a time; the teacher hears of them this often at most. */
const ANNOUNCE_EVERY = HOUR / 6;
const LISTED = 20;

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

type Tells = Pick<BotDeps, "pool" | "messenger">;

/** Send what waits for this teacher's students, and tell the teacher what became of it. */
export const sendWaiting = (deps: Tells, teacher: Teacher, now: Date) => drain(deps, (to, text) => tellTeacher(deps, to, text), teacher, now);

/** Those who wait at the door, with buttons to let them in. Null when nobody does. */
const doorList = async (db: SqlClient, teacher: Teacher, now: Date): Promise<{ text: string; buttons: Button[][] } | null> => {
  const waiting = await waitingOf(db);
  if (!waiting.length) return null;
  const shown = waiting.slice(0, LISTED);
  const buttons: Button[][] = [];
  // Of what is on the screen only, and not of a name that is taken: that one needs a look.
  const plain = shown.filter((entry) => !entry.twice);
  if (plain.length > 1) buttons.push([{ text: T.acceptAll(plain.length), data: await newCard(db, teacher, { do: "accept", member_ids: plain.map((entry) => entry.id) }, now) }]);
  for (const entry of shown) {
    buttons.push([
      { text: T.accept(entry.name), data: await newCard(db, teacher, { do: "accept", member_ids: [entry.id] }, now) },
      { text: T.refuse, data: await newCard(db, teacher, { do: "refuse", member_id: entry.id }, now) },
    ]);
  }
  const more = waiting.length > shown.length ? [T.more(waiting.length - shown.length)] : [];
  return { text: [T.requests, ...shown.map(T.request), ...more].join("\n"), buttons };
};

/** Tell the teacher of students they have not heard of, all at once. */
export const announceStudents = async (deps: Tells, teacher: Teacher, now: Date): Promise<void> => {
  const key = `students:${Math.floor(now.getTime() / ANNOUNCE_EVERY)}`;
  const news = await asTeacher(deps.pool, teacher.id, async (db) => {
    const fresh = (
      await db.query<any>(
        `SELECT m.id, m.name, m.email, m.state, c.title AS class_title FROM app.members m JOIN app.classes c ON c.id = m.class_id
          WHERE NOT m.announced ORDER BY m.created_at`,
      )
    ).rows;
    if (!fresh.length || !(await claim(db, teacher.id, key))) return null;
    await db.query("UPDATE app.members SET announced = TRUE WHERE id = ANY($1)", [fresh.map((entry: any) => entry.id)]);
    const byMail = fresh.filter((entry: any) => entry.state === "joined" && entry.email);
    const door = fresh.some((entry: any) => entry.state === "waiting") ? await doorList(db, teacher, now) : null;
    return { ids: fresh.map((entry: any) => entry.id), byMail, door };
  });
  if (!news) return;
  try {
    if (news.byMail.length) await tellTeacher(deps, teacher, [T.cameByMail, ...news.byMail.map(T.byMail)].join("\n"));
    if (news.door) await tellTeacher(deps, teacher, news.door.text, news.door.buttons);
  } catch (error) {
    await asTeacher(deps.pool, teacher.id, async (db) => {
      await db.query("UPDATE app.members SET announced = FALSE WHERE id = ANY($1)", [news.ids]);
      await db.query("DELETE FROM app.told WHERE key = $1", [key]);
    });
    throw error;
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

  /** Word to a student outside of a message of the teacher's. One who left is not a failure. */
  const notify = (chat: string, text: string) => messenger.send(chat, text).catch((error) => say(`a word to a student failed: ${(error as Error).name}`));

  const pageLink = deps.page && deps.mailer ? createPageLink({ pool, messenger, mailer: deps.mailer, page: deps.page, say }) : null;

  const students = createStudents({
    pool,
    page: Boolean(pageLink),
    messenger,
    model: deps.model,
    modelId: deps.modelId,
    mailer: deps.mailer ?? null,
    say,
    now: clock,
    toTeacher: async (member: Member, question: string) => {
      const teacher = await teacherById(pool, member.teacher_id);
      if (!teacher) return false;
      // Two weeks: a question on Friday evening may be read after the holidays.
      const nonce = await own(teacher, (db) => newCard(db, teacher, { do: "reply", member_id: member.id, question }, clock(), 336 * HOUR));
      return tell(teacher, T.question(member.name, member.class_title, question), [[{ text: T.answer, data: nonce }]]);
    },
    arrived: async (teacherId: string) => {
      const teacher = await teacherById(pool, teacherId);
      // The student is in or waiting either way; the tick tells again.
      if (teacher) await announceStudents(deps, teacher, clock()).catch((error) => say(`news of a student failed: ${(error as Error).name}`));
    },
  });

  const showCode = async (teacher: Teacher, cls: ClassRow) => {
    const { yes, no } = await own(teacher, async (db) => ({
      yes: await newCard(db, teacher, { do: "open_code", class_id: cls.id, open: true }, clock()),
      no: await newCard(db, teacher, { do: "open_code", class_id: cls.id, open: false }, clock()),
    }));
    if (!cls.join_code) return tell(teacher, T.codeClosed(cls.title), [[{ text: T.openCode, data: yes }]]);
    const code = `${cls.join_code.slice(0, 4)}-${cls.join_code.slice(4)}`;
    const text = [T.code(cls.title, code, messenger.startLink(cls.join_code)), cls.email_domain && deps.mailer ? T.codeByMail(cls.email_domain) : ""];
    return tell(teacher, text.filter(Boolean).join("\n\n"), [[{ text: T.newCode, data: yes }, { text: T.closeCode, data: no }]]);
  };

  const showDoor = async (teacher: Teacher, otherwise?: string) => {
    const door = await own(teacher, (db) => doorList(db, teacher, clock()));
    if (door) await tell(teacher, door.text, door.buttons);
    else if (otherwise) await tell(teacher, otherwise);
  };

  /** The students of a class whose name begins so; one who is named in full is meant alone. */
  const named = async (teacher: Teacher, cls: ClassRow, name: string) => {
    const wanted = name.trim().replace(/\s+/g, " ").toLowerCase();
    const all = wanted ? (await own(teacher, (db) => studentsOf(db, cls.id))).filter((entry) => entry.name.toLowerCase().startsWith(wanted)) : [];
    const exact = all.filter((entry) => entry.name.toLowerCase() === wanted);
    const same = exact.filter((entry) => entry.name === name.trim().replace(/\s+/g, " "));
    return same.length ? same : exact.length ? exact : all;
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
      return tell(teacher, [`«${cls.title}»:`, ...students.map((student, at) => `${at + 1}. ${student.name}${student.member_id ? " ✓" : ""}`)].join("\n"));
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
      if (!hasAudience(cls)) return tell(teacher, T.nobody(cls.title));
      if (!text) return tell(teacher, T.postHow);
      if (text.length > 3500) return tell(teacher, T.tooLong);
      return show(teacher, T.postPlan(cls, text), { do: "post", class_id: cls.id, text }, T.send);
    },

    auto: async (teacher) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!hasAudience(cls) && !cls.auto_remind) return tell(teacher, T.nobody(cls.title));
      const on = !cls.auto_remind;
      return show(teacher, T.autoPlan(cls.title, on), { do: "auto_remind", class_id: cls.id, on });
    },

    code: async (teacher) => {
      let cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!cls.join_code) {
        const { id } = cls;
        await own(teacher, (db) => db.query("UPDATE app.classes SET join_code = $2 WHERE id = $1 AND join_code IS NULL", [id, newClassCode()]));
        cls = (await own(teacher, classesOf)).find((entry) => entry.id === id)!;
      }
      return showCode(teacher, cls);
    },

    requests: (teacher) => showDoor(teacher, T.noRequests),

    to: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      const parts = /^([^:\n]+):\s*([\s\S]+)$/.exec(rest);
      if (!parts) return tell(teacher, T.toHow);
      if (parts[2]!.length > 3000) return tell(teacher, T.tooLong);
      const found = (await named(teacher, cls, parts[1]!)).filter((entry) => entry.member_id);
      if (found.length !== 1) return tell(teacher, T.whichOne(found.slice(0, 10).map((entry) => entry.name)));
      const [student] = found;
      return show(teacher, T.writePlan(student!.name, parts[2]!), { do: "write", member_id: student!.member_id!, text: T.fromTeacher(parts[2]!) }, T.send);
    },

    remove: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!rest) return tell(teacher, T.removeHow);
      const found = await named(teacher, cls, rest);
      if (found.length !== 1) return tell(teacher, T.whichOne(found.slice(0, 10).map((entry) => entry.name)));
      return show(teacher, T.removePlan(found[0]!.name, cls.title), { do: "remove", student_id: found[0]!.id }, T.remove);
    },

    domain: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      const set = (domain: string | null) => own(teacher, (db) => db.query("UPDATE app.classes SET email_domain = $2 WHERE id = $1", [cls.id, domain]));
      if (rest === "off") {
        await set(null);
        return tell(teacher, T.domainOff(cls.title));
      }
      if (!deps.mailer) return tell(teacher, T.noMail);
      const domain = domainIn(rest);
      if (!domain) return tell(teacher, T.domainHow(cls.title, cls.email_domain));
      if (domain === "public") return tell(teacher, T.domainPublic);
      await set(domain);
      return tell(teacher, T.domainOn(cls.title, domain));
    },

    helper: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!rest) return tell(teacher, T.helperState(cls.title, cls.helper_limit, await helperUse(pool, cls.id), await spentByStudents(pool, teacher.id, clock())));
      if (rest === "off") {
        await own(teacher, (db) => db.query("UPDATE app.classes SET helper_limit = NULL WHERE id = $1", [cls.id]));
        return tell(teacher, T.helperOff(cls.title));
      }
      const limit = /^\d{1,3}$/.test(rest) ? Number(rest) : 0;
      if (limit < 1 || limit > 100) return tell(teacher, T.helperHow);
      return show(teacher, T.helperPlan(cls.title, limit), { do: "helper", class_id: cls.id, limit });
    },

    about: async (teacher, rest) => {
      const cls = await currentClass(teacher);
      if (!cls) return tell(teacher, T.noClass);
      if (!rest) return tell(teacher, T.about(cls.title, cls.about));
      if (rest.length > 3000) return tell(teacher, T.tooLong);
      const about = rest === "off" ? null : rest;
      await own(teacher, (db) => db.query("UPDATE app.classes SET about = $2 WHERE id = $1", [cls.id, about]));
      return tell(teacher, about ? T.aboutSet(cls.title) : T.aboutOff(cls.title));
    },

    cancel: (teacher) => tell(teacher, T.cancelled),
    teacher: (teacher) => tell(teacher, T.asTeacher),
    student: async (teacher) => {
      const all = await membershipsOf(pool, { channel: teacher.channel, person: teacher.person });
      if (!all.length) return tell(teacher, T.notStudent);
      await own(teacher, (db) => db.query("UPDATE app.teachers SET as_student = TRUE"));
      return tell(teacher, T.asStudent);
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
    else await messenger.send(chat, code ? T.wrongCode : pageLink ? `${T.invited}\n\n${P.invited}` : T.invited);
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
    const { person, chat, text } = message;
    if (pageLink && (await pageLink.text(person, chat, name, rest, text))) return;
    if (name === "start" && rest && (await students.begin(person, chat, rest))) {
      if (!teacher || teacher.as_student) return;
      await own(teacher, (db) => db.query("UPDATE app.teachers SET as_student = TRUE"));
      return void (await tell(teacher, T.asStudent));
    }
    if (!teacher) {
      // A class code was taken above: this one is an invitation, also for someone's student.
      if (name === "start" && rest) return join(person, chat, rest);
      // Theirs goes with everything else /forget erases, and alone when it is all there is.
      if (await students.text(person, chat, name, rest, text)) return;
      if (name === "forget" && (await untie(pool, { channel: messenger.channel, person: person.id }))) return void (await messenger.send(chat, P.untied));
      return join(person, chat, "");
    }
    if (teacher.as_student) {
      if (name !== "teacher" && (await students.text(person, chat, name, rest, text))) return;
      await own(teacher, (db) => db.query("UPDATE app.teachers SET as_student = FALSE"));
      if (name !== "teacher") await tell(teacher, T.asTeacher);
    }
    if (teacher.replying) {
      const { member_id, question, until } = teacher.replying;
      const answering = !name && new Date(until) > clock();
      if (answering && text.length > 3000) return void (await tell(teacher, T.tooLong)); // and they may shorten it
      await own(teacher, (db) => db.query("UPDATE app.teachers SET replying = NULL"));
      if (answering) {
        const student = await own(teacher, (db) => db.query<any>("SELECT name FROM app.members WHERE id = $1 AND state = 'joined'", [member_id]));
        if (!student.rows[0]) return void (await tell(teacher, T.stale));
        return show(teacher, T.writePlan(student.rows[0].name, text), { do: "write", member_id, text: T.answerTo(question, text) }, T.send);
      }
    }
    if (!name) return toAssistant(teacher, text);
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

  const later = (ms: number) => new Date(clock().getTime() + ms);

  /** Before a student's first question they are told who reads it. */
  const tellOfHelper = async (teacher: Teacher, classId: string) => {
    const joined = await own(teacher, (db) =>
      db.query<any>("SELECT m.chat, c.title FROM app.members m JOIN app.classes c ON c.id = m.class_id WHERE m.class_id = $1 AND m.state = 'joined'", [classId]),
    );
    for (const { chat, title } of joined.rows) await notify(chat, T.toStudent(title, S.helperOn));
  };

  const onTap = async (message: Extract<Incoming, { kind: "tap" }>) => {
    await messenger.tapped(message.tap);
    if (!message.private) return;
    if (message.data === NO) return void (await messenger.send(message.chat, T.cancelled));
    // A card's nonce has no colon; a student's button does.
    if (message.data.startsWith("page:")) return pageLink?.tap(message.person, message.chat, message.data);
    await pageLink?.leftOff(message.person);
    if (message.data.includes(":")) return students.tap(message.person, message.chat, message.data);
    const teacher = await teacherOf(pool, messenger.channel, message.person.id);
    if (!teacher) return;

    // Taken and done in one transaction: if it fails, the card can be tapped again
    // (from a new list). What leaves the database is done after, and only once.
    const after = await own(teacher, async (db) => {
      const action = await takeCard(db, message.data, clock());
      if (!action) return () => tell(teacher, T.stale);
      const said = await applyToRecords(db, teacher, action, clock());
      if (said === null) return act(db, teacher, action);
      return async () => {
        await tell(teacher, said);
        if (action.do === "helper") await tellOfHelper(teacher, action.class_id);
      };
    });
    await after();
  };

  /** The part of a card that reaches people: its records now, and what to do once they are kept. */
  const act = async (db: SqlClient, teacher: Teacher, action: Action): Promise<() => Promise<unknown>> => {
    const answer = (text: string) => () => tell(teacher, text);
    // Not the teacher's failure to repeat: what is waiting goes on with the next tick.
    const send = () =>
      sendWaiting(deps, teacher, clock()).catch((error) => say(`sending stopped, the schedule goes on with it: ${(error as Error).name}`));
    const joined = async (id: string) => (await db.query<any>("SELECT class_id, name FROM app.members WHERE id = $1 AND state = 'joined'", [id])).rows[0];
    const classNow = async (id: string) => (await classesOf(db)).find((entry) => entry.id === id);

    switch (action.do) {
      case "post": {
        const cls = await classNow(action.class_id);
        if (!cls) return answer(T.stale);
        if (action.deadline && !(await stillDue(db, action.deadline, clock()))) return answer(T.changed);
        if (!hasAudience(cls)) return answer(T.nobody(cls.title));
        await enqueue(db, teacher, cls, { id: newNonce(), text: action.text, done: T.posted(cls.title), until: later(SEND_WITHIN), deadline: action.deadline });
        return send;
      }
      case "write": {
        const student = await joined(action.member_id);
        const cls = student && (await classNow(student.class_id));
        if (!cls) return answer(T.stale);
        await enqueue(db, teacher, cls, { id: newNonce(), text: action.text, done: T.written(student.name), until: later(SEND_WITHIN), only: action.member_id });
        return send;
      }
      case "reply": {
        const student = await joined(action.member_id);
        if (!student) return answer(T.stale);
        const replying = { member_id: action.member_id, question: action.question, until: later(REPLY_WITHIN).toISOString() };
        await db.query("UPDATE app.teachers SET replying = $1, as_student = FALSE", [JSON.stringify(replying)]);
        return answer(T.answerNow(student.name));
      }
      case "open_code": {
        const cls = await classNow(action.class_id);
        return cls ? () => showCode(teacher, cls) : answer(T.stale);
      }
      case "accept": {
        const all: LetIn[] = await letIn(db, action.member_ids);
        return async () => {
          // The students first: they wait, and the teacher can look in /students.
          for (const entry of all) await notify(entry.chat, S.joined(entry.class_title, entry.helper));
          await tell(teacher, T.accepted(all.map((entry) => entry.name)));
          await showDoor(teacher);
        };
      }
      case "refuse": {
        const refused = await db.query<any>(
          `UPDATE app.members m SET state = 'refused', chosen_at = now() FROM app.classes c
            WHERE m.id = $1 AND m.state = 'waiting' AND c.id = m.class_id RETURNING m.name, m.chat, c.title`,
          [action.member_id],
        );
        const [entry] = refused.rows;
        if (!entry) return answer(T.stale);
        return async () => {
          await notify(entry.chat, S.refused(entry.title));
          await tell(teacher, T.refusedOne(entry.name));
          await showDoor(teacher);
        };
      }
      case "remove": {
        const found = await db.query<any>(
          `SELECT s.name, m.chat, c.title FROM app.students s JOIN app.classes c ON c.id = s.class_id
             LEFT JOIN app.members m ON m.student_id = s.id WHERE s.id = $1`,
          [action.student_id],
        );
        const [gone] = found.rows;
        if (!gone) return answer(T.stale);
        await db.query("DELETE FROM app.students WHERE id = $1", [action.student_id]);
        return async () => {
          if (gone.chat) await notify(gone.chat, S.removed(gone.title));
          await tell(teacher, T.removed(gone.name));
        };
      }
      case "ask":
        return () => toAssistant(teacher, action.prompt);
      case "forget":
        return async () => {
          await forgetTeacher(pool, teacher.id);
          await untie(pool, { channel: messenger.channel, person: teacher.person });
          await messenger.send(teacher.chat, T.forgotten);
        };
      default:
        return answer(T.stale);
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
