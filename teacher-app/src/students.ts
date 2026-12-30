/**
 * The bot as a student sees it (APP-14 to APP-16): getting into a class, its
 * deadlines, a question to the teacher, and the assistant.
 *
 * A student's buttons name one of their own classes, and are checked against
 * who tapped, so they need no cards.
 */

import { type AskDeps } from "./assistant.ts";
import { type Mailer, addressIn } from "./mail.ts";
import {
  type Joining,
  type Member,
  type Who,
  checkMailCode,
  choose,
  classByCode,
  classCodeIn,
  enter,
  joiningOf,
  leave,
  membershipsOf,
  nameGiven,
  newMailCode,
  startJoining,
  stopJoining,
  unblock,
  useOne,
} from "./members.ts";
import { type Button, type Messenger, type Person } from "./messenger.ts";
import { asStudent } from "./store.ts";
import { S, STUDENT_HELP, T } from "./texts.ts";
import { localDay, read } from "./times.ts";
import { askTutor } from "./tutor.ts";

export interface StudentDeps extends AskDeps {
  messenger: Messenger;
  /** Null when this server cannot send email. */
  mailer: Mailer | null;
  /** A question for the teacher, brought to them with a button to answer. */
  toTeacher: (member: Member, question: string) => Promise<unknown>;
  /** Somebody waits at the door, or came in by email. */
  arrived: (teacherId: string) => Promise<unknown>;
  now: () => Date;
  /** This bot opens the students' own pages too (page-link.ts). */
  page: boolean;
}

const QUESTIONS_A_DAY = 10;
const WRONG_CODES_AN_HOUR = 10;
const HOUR = 3_600_000;

export const createStudents = (deps: StudentDeps) => {
  const { pool, messenger, now } = deps;
  const whoIs = (person: Person): Who => ({ channel: messenger.channel, person: person.id });
  const send = (chat: string, text: string, buttons?: Button[][]) => messenger.send(chat, text, buttons);

  // In memory: a restart forgives, and a code is one of hundreds of billions.
  const wrong = new Map<string, number[]>();
  const guessedTooMuch = (id: string): boolean => {
    const recent = (wrong.get(id) ?? []).filter((at) => at > now().getTime() - HOUR);
    if (recent.length) wrong.set(id, recent);
    else wrong.delete(id);
    return recent.length >= WRONG_CODES_AN_HOUR;
  };

  /**
   * Take a class code. False when the text is not one, so that it may be
   * something else; a code of no class is answered here.
   */
  const begin = async (person: Person, chat: string, text: string): Promise<boolean> => {
    const code = classCodeIn(text);
    if (!code) return false;
    const who = whoIs(person);
    if (guessedTooMuch(person.id)) {
      await send(chat, S.tooManyCodes);
      return true;
    }
    const cls = await classByCode(pool, code);
    if (!cls) {
      wrong.set(person.id, [...(wrong.get(person.id) ?? []), now().getTime()]);
      await send(chat, S.noSuchClass);
      return true;
    }
    const already = (await membershipsOf(pool, who)).find((entry) => entry.class_id === cls.id);
    if (already) {
      if (already.state === "joined") await choose(pool, who, already.id);
      await send(chat, { joined: S.already(cls.title), waiting: S.waiting(cls.title), refused: S.refused(cls.title) }[already.state]);
      return true;
    }
    await startJoining(pool, who, cls.id);
    await send(chat, S.hello(cls.title));
    return true;
  };

  const finish = async (who: Who, chat: string, joining: Joining, email: string | null) => {
    const came = await enter(pool, { ...who, chat }, joining, email);
    if (came === "taken") return send(chat, S.mailTaken);
    if (came === "full") return send(chat, S.full);
    await send(chat, came === "joined" ? S.joined(joining.class_title, joining.helper) : S.waiting(joining.class_title));
    await deps.arrived(joining.teacher_id);
  };

  const askForMail = (chat: string, domain: string) => send(chat, S.askMail(domain));

  /** The next answer of somebody on the way in. */
  const step = async (who: Who, chat: string, joining: Joining, name: string | undefined, text: string): Promise<unknown> => {
    const byMail = joining.email_domain && deps.mailer ? joining.email_domain : null;
    if (joining.step === "name") {
      const typed = text.trim().replace(/\s+/g, " ");
      if (name || typed.length < 2 || typed.length > 100) return send(chat, S.askName);
      await nameGiven(pool, who, typed);
      if (byMail) return askForMail(chat, byMail);
      return finish(who, chat, { ...joining, name: typed }, null);
    }
    if (name && name !== "skip" && !byMail) return send(chat, S.askSkip);
    if (name === "skip" || !byMail) return finish(who, chat, joining, null);
    if (joining.step === "code" && /^\d{6}$/.test(text.trim())) {
      // The teacher may have changed the domain since the letter went out.
      if (!addressIn(joining.email!, byMail)) return askForMail(chat, byMail);
      return (await checkMailCode(pool, who, text.trim())) ? finish(who, chat, joining, joining.email) : send(chat, S.wrongMailCode);
    }
    // Another address in place of the code is a mistyped one put right.
    const email = name ? null : addressIn(text, byMail);
    if (!email) return joining.step === "code" ? send(chat, S.askCode(joining.email!)) : askForMail(chat, byMail);
    const code = await newMailCode(pool, who, email);
    if (!code) return send(chat, S.enoughMails);
    try {
      await deps.mailer!.send(email, S.mailSubject, S.mail(code));
    } catch (error) {
      deps.say(`mail: ${(error as Error).name}`); // its text may name the address
      return send(chat, S.mailFailed);
    }
    return send(chat, S.askCode(email));
  };

  const classButtons = (all: Member[], prefix: string): Button[][] => all.map((entry) => [{ text: entry.class_title, data: `${prefix}:${entry.id}` }]);

  const commands: Record<string, (member: Member, rest: string, joined: Member[]) => Promise<unknown>> = {
    start: (member) => send(member.chat, S.already(member.class_title)),
    help: (member) => send(member.chat, STUDENT_HELP(member.class_title, member.helper_limit, deps.page)),

    deadlines: async (member) => {
      const rows = await asStudent(pool, member.id, async (db) =>
        (await db.query<any>("SELECT title, due_at FROM app.deadlines WHERE due_at > $1 ORDER BY due_at, title LIMIT 20", [now().toISOString()])).rows,
      );
      const lines = rows.map((entry: any) => `• ${entry.title} — ${read(new Date(entry.due_at), member.timezone, now())}`);
      return send(member.chat, lines.length ? [`«${member.class_title}»:`, ...lines].join("\n") : S.noDeadlines(member.class_title));
    },

    ask: async (member, question) => {
      if (!question) return send(member.chat, S.askHow);
      if (question.length > 1500) return send(member.chat, T.tooLong);
      if (!(await useOne(pool, member, "ask", localDay(now(), member.timezone), QUESTIONS_A_DAY))) return send(member.chat, S.enoughQuestions);
      return send(member.chat, (await deps.toTeacher(member, question)) ? S.asked(member.class_title) : S.notAsked);
    },

    classes: (member, _rest, joined) =>
      send(member.chat, [S.classes(member.class_title), ...joined.map((entry) => `• ${entry.class_title}`)].join("\n"), joined.length > 1 ? classButtons(joined, "choose") : undefined),

    leave: (member) => send(member.chat, S.leavePlan(member.class_title), [[{ text: S.leave, data: `leave:${member.id}` }, { text: T.no, data: "no" }]]),
    forget: (member) => send(member.chat, S.forgetPlan, [[{ text: T.remove, data: "leave:all" }, { text: T.no, data: "no" }]]),
  };

  /** What a person who is nobody's teacher here wrote. False when they are nobody's student either. */
  const text = async (person: Person, chat: string, name: string | undefined, rest: string, words: string): Promise<boolean> => {
    const who = whoIs(person);
    const joining = await joiningOf(pool, who);
    if (joining && name === "forget") await stopJoining(pool, who); // and go on below, for the classes they are in
    else if (joining) {
      if (name === "cancel") {
        await stopJoining(pool, who);
        await send(chat, S.stopped);
      } else await step(who, chat, joining, name, words);
      return true;
    }
    await unblock(pool, who);
    const all = await membershipsOf(pool, who);
    const joined = all.filter((entry) => entry.state === "joined");
    const member = joined[0];
    if (!member) {
      if (!name && (await begin(person, chat, words))) return true;
      if (name === "forget" && (all.length || joining)) {
        await leave(pool, who);
        await send(chat, S.forgotten);
        return true;
      }
      const [first] = all;
      if (!first) return false;
      await send(chat, first.state === "waiting" ? S.waiting(first.class_title) : S.refused(first.class_title));
      return true;
    }
    if (!name && (await begin(person, chat, words))) return true;
    if (name) {
      await (Object.hasOwn(commands, name) ? commands[name]!(member, rest, joined) : send(chat, T.unknown));
      return true;
    }
    if (member.helper_limit !== null) await messenger.typing(chat);
    const answer = await askTutor(deps, member, words, now());
    // With several classes, whose assistant answered is not obvious.
    await send(chat, joined.length > 1 ? T.toStudent(member.class_title, answer) : answer);
    return true;
  };

  const tap = async (person: Person, chat: string, data: string): Promise<void> => {
    const who = whoIs(person);
    const [what, id] = data.split(":") as [string, string];
    const mine = (await membershipsOf(pool, who)).find((entry) => entry.id === id);
    if (what === "leave" && id === "all") {
      await leave(pool, who);
      return void (await send(chat, S.forgotten));
    }
    if (!mine) return void (await send(chat, T.stale));
    if (what === "choose" && (await choose(pool, who, mine.id))) return void (await send(chat, T.chosen(mine.class_title)));
    if (what === "leave") {
      await leave(pool, who, mine.id);
      return void (await send(chat, S.left(mine.class_title)));
    }
    await send(chat, T.stale);
  };

  return { begin, text, tap };
};
