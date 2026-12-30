/**
 * Sending every student's snapshot to the students' site, and taking a course
 * off it (BACKLOG E49, MYC-5). The site is `teacher-app` (src/web.ts there).
 *
 * One way: this machine sends, the site holds, and nothing on the site can
 * reach back. A send replaces the whole course there, class list included, so
 * a corrected mark leaves no old one behind and a student who left the class
 * is out.
 *
 * WHAT WAS READ IS WHAT IS SENT. A plan has a code made from everything it
 * would send. The send must name that code, and is refused when the course has
 * changed since: marks are not sent on the strength of an older reading.
 *
 * WHAT GOES: for each student a pseudonym, the address they sign in with, and
 * the snapshot of my-course.ts, which says what is left out of it. No names.
 */

import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import type { CourseBundle } from "./bundle.ts";
import { type Connection, tokenFor } from "./connections/index.ts";
import { type Response, type Transport, FetchTransport } from "./lms/http.ts";
import { type MyCourse, MY_COURSE_VERSION, myCourses } from "./my-course.ts";
import type { Person } from "./roster.ts";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

export interface SentPerson {
  student_id: string;
  email: string;
  /** Of the address and the snapshot without the time it was made: what tells changed from unchanged. */
  digest: string;
  snapshot: MyCourse;
}

export interface CoursePackage {
  run_id: string;
  title: string;
  people: SentPerson[];
  /** Active students with no address: nobody could sign in as them, so nothing of theirs goes. */
  without_email: string[];
}

export interface SendPlan extends CoursePackage {
  site: string;
  /** What a send must name. */
  code: string;
  /** When this course was last sent, or null when the site does not have it. */
  sent_at: string | null;
  fresh: string[];
  changed: string[];
  same: string[];
  /** On the site now and not in this plan: they come off. */
  leaving: string[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const coursePackage = (
  bundle: CourseBundle,
  runId: string,
  people: Readonly<Record<string, Person>>,
  now = Date.now(),
): CoursePackage => {
  const sent: SentPerson[] = [];
  const without: string[] = [];
  const owner = new Map<string, string>();
  const snapshots = myCourses(bundle, runId, { now });
  if (!snapshots.length) throw new Error(`${runId} has no active students, so there is nothing to send`);
  for (const snapshot of snapshots) {
    const id = snapshot.student_id;
    const email = String(people[id]?.email ?? "").trim().toLowerCase();
    if (!EMAIL.test(email)) {
      without.push(id);
      continue;
    }
    // One address is one person: with two, each would open the other's marks.
    if (owner.has(email)) throw new Error(`${owner.get(email)} and ${id} have the same email address in the roster; correct it first`);
    owner.set(email, id);
    const { made_at: _, ...said } = snapshot;
    sent.push({ student_id: id, email, digest: sha256(JSON.stringify([email, said])), snapshot });
  }
  if (!sent.length) throw new Error(`no student of ${runId} has an email address in the roster, so nobody could sign in`);
  return { run_id: runId, title: snapshots[0]!.course.title, people: sent, without_email: without };
};

const ask = async (connection: Connection, transport: Transport, method: string, runId: string, body: unknown = null, part = ""): Promise<Response> => {
  const response = await transport.request(method, `${connection.baseUrl!.replace(/\/+$/, "")}/api/courses/${encodeURIComponent(runId)}${part}`, {
    headers: {
      Authorization: `Bearer ${tokenFor(connection)}`,
      Accept: "application/json",
      ...(body === null ? {} : { "Content-Type": "application/json", "Content-Encoding": "gzip" }),
    },
    body: body === null ? null : gzipSync(JSON.stringify(body)),
  });
  if ((response.status >= 200 && response.status < 300) || response.status === 404) return response;
  if (response.status === 401) throw new Error(`the students' site refused the key in ${connection.tokenEnv}`);
  let why = "";
  try {
    why = String(JSON.parse(response.body).error ?? "");
  } catch {
    // A proxy's own error page says nothing worth repeating.
  }
  throw new Error(`the students' site answered ${response.status}${why ? `: ${why}` : ""}`);
};

/** The assistant on the students' pages of a course, as the site has it. */
export interface PageAssistantState {
  /** Questions a day for each student; null while it is off. */
  daily: number | null;
  /** What the course may spend in a month and has spent, in the site's tokens. */
  monthly: number;
  tokens: number;
  /** Questions and checks in the last week, and by how many students. Never by whom, or what. */
  week: number;
  students: number;
}

interface Held {
  sent_at: string | null;
  people: Record<string, string | null>;
  assistant?: PageAssistantState | null;
}

/** What the site has of this course now, or null. A 404 that is not the site's own is an address that is wrong. */
const heldBy = async (connection: Connection, transport: Transport, runId: string): Promise<Held | null> => {
  const response = await ask(connection, transport, "GET", runId);
  let answer: any = null;
  try {
    answer = JSON.parse(response.body);
  } catch {
    // Handled below.
  }
  if (response.status === 404 && answer?.held === false) return null;
  if (response.status === 404 || !answer?.people) throw new Error(`${connection.baseUrl} is not the students' site, or is an older one`);
  return answer;
};

const codeOf = (site: string, course: CoursePackage): string =>
  sha256(JSON.stringify([MY_COURSE_VERSION, site, course.run_id, course.title, course.people.map((person) => [person.student_id, person.digest]), course.without_email])).slice(0, 16);

export const planSend = async (course: CoursePackage, connection: Connection, transport: Transport = new FetchTransport()): Promise<SendPlan> => {
  const held = await heldBy(connection, transport, course.run_id);
  const before = held?.people ?? {};
  const has = (id: string) => Object.hasOwn(before, id);
  const now = new Set(course.people.map((person) => person.student_id));
  const ids = (test: (person: SentPerson) => boolean) => course.people.filter(test).map((person) => person.student_id);
  return {
    ...course,
    site: connection.baseUrl!,
    code: codeOf(connection.baseUrl!, course),
    sent_at: held?.sent_at ?? null,
    fresh: ids((person) => !has(person.student_id)),
    changed: ids((person) => has(person.student_id) && before[person.student_id] !== person.digest),
    same: ids((person) => has(person.student_id) && before[person.student_id] === person.digest),
    leaving: Object.keys(before).filter((id) => !now.has(id)).sort(),
  };
};

/** Send it, if it is still what the plan with this code said. */
export const sendCourse = async (
  course: CoursePackage,
  code: string,
  connection: Connection,
  transport: Transport = new FetchTransport(60_000),
): Promise<number> => {
  if (codeOf(connection.baseUrl!, course) !== code) {
    throw new Error("not sent: the course has changed since that plan was made. Read the plan again");
  }
  const response = await ask(connection, transport, "PUT", course.run_id, {
    version: MY_COURSE_VERSION,
    title: course.title,
    people: course.people,
  });
  if (response.status === 404) throw new Error(`${connection.baseUrl} is not the students' site, or is an older one`);
  return course.people.length;
};

/** How many students' pages of this course are on the site; null when it has none of it. */
export const heldPages = async (connection: Connection, runId: string, transport: Transport = new FetchTransport()): Promise<number | null> => {
  const held = await heldBy(connection, transport, runId);
  return held && Object.keys(held.people).length;
};

/** The assistant's state for this course. Throws when the site does not have the course, or has no assistant. */
export const pageAssistant = async (connection: Connection, runId: string, transport: Transport = new FetchTransport()): Promise<PageAssistantState> => {
  const held = await heldBy(connection, transport, runId);
  if (!held) throw new Error(`${connection.baseUrl} does not have ${runId} yet; send the students' pages first`);
  if (!held.assistant) throw new Error(`${connection.baseUrl} has no assistant for students' pages, or is an older one`);
  return held.assistant;
};

/** Turn it on with this many questions a day for each student, or off with null. */
export const setPageAssistant = async (connection: Connection, runId: string, daily: number | null, transport: Transport = new FetchTransport()): Promise<void> => {
  const response = await ask(connection, transport, "PUT", runId, { daily }, "/assistant");
  if (response.status === 404) throw new Error(`${connection.baseUrl} does not have ${runId} yet; send the students' pages first`);
};

export const assistantText = (runId: string, site: string, state: PageAssistantState, wanted: number | null | undefined): string =>
  [
    `The assistant on the students' pages of ${runId} (${site}): ${state.daily === null ? "off" : `on, up to ${state.daily} questions and checks a day for each student`}.`,
    `In the last week: ${count(state.week, "question")} from ${count(state.students, "student")}. This month: ${Math.round((100 * state.tokens) / state.monthly)}% of what the site lets a course spend.`,
    ...(wanted === undefined ? [] : [
      "",
      ...(wanted === null
        ? ["It would be turned off for every student at once. What they asked stays on the site for 30 days, their checks while they are in the class, unless they erase them."]
        : [
            `It would be on, up to ${wanted} questions and checks a day for each student.`,
            "What this lets out: when a student asks, their question, accepted marks, accepted feedback, deadlines and the course plan go from the site to the AI model it uses. Not their name, address or pseudonym, and nothing of other students.",
            "It explains marks from the accepted feedback only, does not do graded work, and changes nothing. You see how much it is used, not what is asked. A self-check gives no mark.",
          ]),
      "",
      "Nothing has been changed.",
    ]),
  ].join("\n");

/** Take the course off the site: its class list and every snapshot. */
export const withdrawCourse = async (connection: Connection, runId: string, transport: Transport = new FetchTransport()): Promise<number | null> => {
  const pages = await heldPages(connection, runId, transport);
  if (pages !== null) await ask(connection, transport, "DELETE", runId);
  return pages;
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const named = (label: string, ids: string[]): string[] =>
  ids.length ? [`${label}: ${ids.slice(0, 20).join(", ")}${ids.length > 20 ? `, and ${ids.length - 20} more` : ""}`] : [];

export const planText = (plan: SendPlan): string => {
  const marks = plan.people.reduce((sum, person) => sum + person.snapshot.work.filter((entry) => entry.state === "graded").length, 0);
  return [
    `${plan.title} (${plan.run_id}) → ${plan.site}`,
    plan.sent_at ? `Last sent ${plan.sent_at}.` : "The site does not have this course yet.",
    "",
    `${count(plan.people.length, "student")}: ${plan.fresh.length} new, ${plan.changed.length} changed, ${plan.same.length} as before.`,
    `What leaves this computer: for each, a pseudonym, their email address, the course plan, where their work stands, accepted marks (${marks} in all) and the feedback you accepted for them.`,
    "Not in it: names, marks still to be decided, your comments, integrity cases.",
    ...named("No email address in the roster, so no page for", plan.without_email),
    ...named("No longer in the class, so their page comes off", plan.leaving),
    "",
    `Nothing has been sent. This plan is ${plan.code}.`,
  ].join("\n");
};
