/**
 * The professor's harness sending its courses here (BACKLOG E49, MYC-5; the
 * other end is `ainar my-course send`). One way: it puts a course here, asks
 * what is held of it, and takes it off. Nothing here ever calls the harness.
 *
 *     GET    /api/me               whose key this is
 *     GET    /api/courses/RUN      when it was sent, and each student's digest
 *     PUT    /api/courses/RUN      put this in place of what is there
 *     DELETE /api/courses/RUN      take it off
 *     PUT    /api/courses/RUN/assistant   {"daily": 10}: the assistant on, for so many
 *                                  questions a day each; {"daily": null}: off
 *
 * A harness sees and changes only the courses it sent. Another's reads as not
 * held, and is refused when written over.
 */

import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { MY_COURSE_VERSION } from "@ainar/core/src/my-course.ts";

import { MOST_A_DAY, type PageAssistant, dailyOf, setDaily, useOf } from "./page-assistant.ts";
import { setClassList } from "./sign-in.ts";
import type { SqlPool } from "./store.ts";

/** A class of a few hundred is well inside both. */
const MOST_SENT = 8 * 1024 * 1024;
const MOST_UNPACKED = 64 * 1024 * 1024;

const hashOf = (key: string): string => createHash("sha256").update(key).digest("hex");

/** A key for this harness, in place of the one it had. Its courses stay. */
export const newHarnessKey = async (pool: SqlPool, name: string): Promise<string> => {
  const key = `sp_${randomBytes(32).toString("base64url")}`;
  await pool.query(
    "INSERT INTO app.harnesses (name, key_hash) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET key_hash = EXCLUDED.key_hash",
    [name, hashOf(key)],
  );
  return key;
};

const bodyOf = async (req: IncomingMessage): Promise<any> => {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MOST_SENT) throw new Refused(413, "that is more than one course");
    parts.push(part);
  }
  try {
    const raw = Buffer.concat(parts);
    const text = req.headers["content-encoding"] === "gzip" ? await promisify(gunzip)(raw, { maxOutputLength: MOST_UNPACKED }) : raw;
    return JSON.parse(text.toString("utf-8"));
  } catch {
    throw new Refused(400, "the course could not be read");
  }
};

class Refused extends Error {
  status: number;
  constructor(status: number, why: string) {
    super(why);
    this.status = status;
  }
}

/** Each snapshot is of this student and this course, in the shape this server's page draws. */
const checked = (runId: string, body: any) => {
  if (body?.version !== MY_COURSE_VERSION) throw new Refused(409, `this server reads ${MY_COURSE_VERSION}, and was sent ${String(body?.version).slice(0, 40)}; update the older of the two`);
  for (const person of Array.isArray(body.people) ? body.people : []) {
    const said = person?.snapshot;
    if (said?.version !== MY_COURSE_VERSION || said.student_id !== person.student_id || said.course?.run_id !== runId || !/^[0-9a-f]{64}$/.test(person.digest)) {
      throw new Refused(400, "a snapshot is not of its student or not of this course; nothing was changed");
    }
  }
  return { run_id: runId, title: body.title, people: body.people };
};

const answerTo = async (pool: SqlPool, req: IncomingMessage, path: string, assistant: PageAssistant | null): Promise<{ status: number; body: object }> => {
  const key = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  const harness = key ? (await pool.query<any>("SELECT id, name FROM app.harnesses WHERE key_hash = $1", [hashOf(key)])).rows[0] : null;
  if (!harness) throw new Refused(401, "the key is not known here");
  if (path === "/api/me" && req.method === "GET") return { status: 200, body: { name: harness.name } };

  const [, runId, part] = /^\/api\/courses\/([A-Z0-9][A-Z0-9-]*)(\/assistant)?$/.exec(path) ?? [];
  if (!runId) throw new Refused(404, "there is no such address");
  if (part) {
    if (req.method !== "PUT") throw new Refused(405, "PUT");
    const daily = (await bodyOf(req))?.daily;
    if (daily !== null && !(Number.isInteger(daily) && daily >= 1 && daily <= MOST_A_DAY)) throw new Refused(400, `questions a day are 1 to ${MOST_A_DAY}, or null for off`);
    if (daily !== null && !assistant) throw new Refused(409, "this server has no assistant for students' pages");
    if (!(await setDaily(pool, runId, harness.id, daily))) return { status: 404, body: { held: false } };
    return { status: 200, body: { daily } };
  }
  if (req.method === "GET") {
    const { rows } = await pool.query<any>(
      `SELECT c.sent_at, p.student_id, p.digest FROM app.courses c LEFT JOIN app.course_people p ON p.run_id = c.run_id
        WHERE c.run_id = $1 AND c.harness_id = $2`,
      [runId, harness.id],
    );
    if (!rows.length) return { status: 404, body: { held: false } };
    const people = Object.fromEntries(rows.filter((row) => row.student_id).map((row) => [row.student_id, row.digest]));
    return {
      status: 200,
      body: {
        sent_at: new Date(rows[0].sent_at).toISOString(),
        people,
        assistant: assistant && { daily: await dailyOf(pool, runId), monthly: assistant.monthly, ...(await useOf(pool, runId, Date.now())) },
      },
    };
  }
  if (req.method === "PUT") {
    const list = checked(runId, await bodyOf(req));
    try {
      return { status: 200, body: { students: await setClassList(pool, list, harness.id) } };
    } catch (error: any) {
      // Its own refusals are sentences; the database's carry a code, and maybe a row.
      if (error?.code) throw error;
      throw new Refused(409, error.message);
    }
  }
  if (req.method === "DELETE") {
    const gone = await pool.query("DELETE FROM app.courses WHERE run_id = $1 AND harness_id = $2 RETURNING run_id", [runId, harness.id]);
    return gone.rows.length ? { status: 200, body: { gone: true } } : { status: 404, body: { held: false } };
  }
  throw new Refused(405, "GET, PUT or DELETE");
};

export const harnessApi = async (pool: SqlPool, req: IncomingMessage, res: ServerResponse, path: string, assistant: PageAssistant | null = null): Promise<void> => {
  const { status, body } = await answerTo(pool, req, path, assistant).catch((error) => {
    if (error instanceof Refused) return { status: error.status, body: { error: error.message } };
    throw error;
  });
  // A body refused unread must not be taken for the next request.
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...(status >= 400 && !req.complete ? { connection: "close" } : {}) });
  res.end(JSON.stringify(body));
};
