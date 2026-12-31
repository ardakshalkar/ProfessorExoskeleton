/**
 * An in-memory PostgreSQL (PGlite), a messenger that only remembers, and a
 * model that says what it is told. PGlite has one connection, so transactions
 * here run one after another: two at the same moment are not tested by it.
 * Its user is a superuser, which row-level security never binds — what is
 * tested is that `asTeacher` steps down to a role that it does.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { PGlite } from "@electric-sql/pglite";
import type Anthropic from "@anthropic-ai/sdk";

import { createBot } from "../src/bot.ts";
import { DEFAULT_MODEL, type Model } from "../src/assistant.ts";
import { googleSignIn } from "../src/google.ts";
import { type Button, type Incoming, type Messenger, Blocked } from "../src/messenger.ts";
import { type SqlPool, newInvitation, schemaSql, teacherOf } from "../src/store.ts";

export const openDatabase = async (): Promise<SqlPool & { close(): Promise<void> }> => {
  const db = new PGlite();
  await db.exec(schemaSql());
  await db.exec(schemaSql()); // `init` may be run again
  let line: Promise<unknown> = Promise.resolve();
  const turn = async () => {
    const before = line;
    let done!: () => void;
    line = new Promise<void>((resolve) => (done = resolve));
    await before;
    return done;
  };
  const query = async (text: string, values?: unknown[]) => ({ rows: (await db.query(text, values as any[])).rows as any[] });
  return {
    query: async (text: string, values?: unknown[]) => {
      const done = await turn();
      try {
        return await query(text, values);
      } finally {
        done();
      }
    },
    connect: async () => {
      const done = await turn();
      return { query, release: done } as any;
    },
    close: () => db.close(),
  } as any;
};

export interface Sent {
  chat: string;
  text: string;
  buttons?: Button[][];
}

export const fakeMessenger = () => {
  const sent: Sent[] = [];
  const failing = new Map<string, Error>();
  const messenger: Messenger = {
    channel: "test",
    send: async (chat, text, buttons) => {
      const error = failing.get(chat);
      if (error) throw error;
      sent.push({ chat, text, buttons });
    },
    typing: async () => {},
    tapped: async () => {},
    groupLink: async (code) => `https://example.test/${code}`,
    startLink: (code) => `https://example.test/${code}`,
  };
  return { messenger, sent, failing, Blocked };
};

export const reply = (content: any[], more: Partial<Anthropic.Message> = {}): Anthropic.Message =>
  ({
    content,
    stop_reason: content.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn",
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...more,
  }) as Anthropic.Message;

export const words = (text: string) => ({ type: "text", text });
export const call = (name: string, input: unknown, id = "call-1") => ({ type: "tool_use", id, name, input });

/** What Telegram hands a page opened from its button, signed with the bot's token. */
export const initData = (id: number, token: string, now: number, more: Record<string, string> = {}): string => {
  const fields: Record<string, string> = { query_id: "AAE", user: JSON.stringify({ id, first_name: "Аня & Co", language_code: "ru" }), auth_date: String(Math.floor(now / 1000)), signature: "ed25519-of-telegram", ...more };
  const text = Object.keys(fields).sort().map((key) => `${key}=${fields[key]}`).join("\n");
  const hash = createHmac("sha256", createHmac("sha256", "WebAppData").update(token).digest()).update(text).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
};

/** 22 December 2026, 10:00 in Almaty. */
export const MORNING = new Date("2026-12-22T05:00:00Z");

export const world = (pool: SqlPool, page: string | null = null) => {
  const fake = fakeMessenger();
  const asked: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const answers: (Anthropic.Message | Error)[] = [];
  const said: string[] = [];
  const model: Model = async (params) => {
    asked.push(structuredClone(params));
    const next = answers.shift();
    if (!next) throw new Error("the model was not expected to be called");
    if (next instanceof Error) throw next;
    return next;
  };
  const time = { now: MORNING };
  const say = (line: string) => void said.push(line);
  const mails: { to: string; text: string }[] = [];
  const mailer = { send: async (to: string, _subject: string, text: string) => void mails.push({ to, text }) };
  const bot = createBot({ pool, messenger: fake.messenger, mailer, model, modelId: DEFAULT_MODEL, say, now: () => time.now, page });
  const from = (person: string) => ({ id: person, name: person });
  const write = (person: string, text: string, group?: string) =>
    bot.receive({ kind: "text", person: from(person), chat: group ?? person, private: !group, text });
  const tap = (person: string, data: string) =>
    bot.receive({ kind: "tap", person: from(person), chat: person, private: true, data, tap: { id: "t", chat: person, message: "1" } } as Incoming);
  const lastTo = (chat: string) => fake.sent.filter((entry) => entry.chat === chat).at(-1)!;
  /** The nonce of the first button last shown to this chat. */
  const button = (chat: string) => fake.sent.filter((entry) => entry.chat === chat && entry.buttons?.length).at(-1)!.buttons![0]![0]!.data;
  const teacher = async (person: string, tokens = 500_000) => {
    await write(person, `/start ${await newInvitation(pool, tokens)}`);
    return (await teacherOf(pool, "test", person))!;
  };
  const link = async (person: string, group: string) => {
    await write(person, "/link");
    await write(person, `/start ${lastTo(person).text.split("/").at(-1)}`, group);
  };
  return { ...fake, pool, bot, asked, answers, said, time, say, write, tap, lastTo, button, teacher, link, mails };
};

export const empty = async (pool: SqlPool) => {
  await pool.query("DELETE FROM app.teachers");
  await pool.query("DELETE FROM app.invitations");
};

/**
 * A Google of our own, on this machine: a page to choose an account on, and
 * the address that turns its code into who it was. As the real one, it gives
 * a code once, and only to the client, address and browser it was for.
 */
export const fakeGoogle = async ({ accounts = [] as string[], now = Date.now, port = 0 } = {}) => {
  const client = { id: "client-of-ours", secret: "secret-of-ours" };
  const codes = new Map<string, Record<string, string>>();
  /** What the next answer says otherwise; `status` alone refuses it. */
  const next: { claims?: Record<string, unknown>; status?: number } = {};
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    if (req.method === "GET") {
      const asked = Object.fromEntries(url.searchParams);
      if (asked.as) {
        const code = randomBytes(12).toString("hex");
        codes.set(code, asked);
        return void res.writeHead(302, { location: `${asked.redirect_uri}?${new URLSearchParams({ state: asked.state!, code })}` }).end();
      }
      const link = (as: string) => `<p><a href="/?${new URLSearchParams({ ...asked, as }).toString().replaceAll("&", "&amp;")}">${as}</a></p>`;
      return void res.writeHead(200, { "content-type": "text/html" }).end(`<title>Invented Google</title><h1>Invented Google: choose an account</h1>${accounts.map(link).join("")}`);
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = Object.fromEntries(new URLSearchParams(body));
    const asked = codes.get(form.code!);
    codes.delete(form.code!);
    const status = next.status;
    const more = next.claims;
    delete next.status;
    delete next.claims;
    const fits =
      asked && form.client_id === client.id && form.client_secret === client.secret && form.redirect_uri === asked.redirect_uri &&
      form.grant_type === "authorization_code" && createHash("sha256").update(form.code_verifier!).digest("base64url") === asked.code_challenge;
    if (status || !fits) return void res.writeHead(status ?? 400, { "content-type": "application/json" }).end('{"error":"invalid_grant"}');
    const claims = { iss: "https://accounts.google.com", aud: client.id, exp: Math.floor(now() / 1000) + 3600, nonce: asked.nonce, email: asked.as, email_verified: true, ...more };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id_token: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s` }));
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return { signIn: googleSignIn({ ...client, auth: at, token: at }), next, close: () => (server.closeAllConnections(), server.close()) };
};
/** For a site that nobody signs in to by Google in a test. */
export const noGoogle = googleSignIn({ id: "none", secret: "none", auth: "http://127.0.0.1:9/", token: "http://127.0.0.1:9/" });
