/**
 * The teachers' app (E48), from a terminal:
 *
 *     teacher-app init                          write the tables
 *     teacher-app invite [TOKENS] [NOTE]        a link for one new teacher
 *     teacher-app teachers                      who is in, and what they have left
 *     teacher-app grant TEACHER_ID TOKENS       give tokens
 *     teacher-app harness NAME                  a key for a professor's harness to send
 *                                               its courses with; again: a new key
 *     teacher-app class-list FILE.json          who may sign in to a course's page
 *     teacher-app run                           the bot, the schedule and, with
 *                                               TEACHER_APP_WEB_URL, the students' pages
 */

import { readFileSync } from "node:fs";

import { Pool } from "pg";

import { describeTarget } from "@ainar/core/src/db.ts";
import { botApi } from "@ainar/core/src/integrations/telegram-bot.ts";

import { PRICES, grant } from "../src/allowance.ts";
import { DEFAULT_MODEL, anthropicModel } from "../src/assistant.ts";
import { createBot } from "../src/bot.ts";
import { googleSignIn } from "../src/google.ts";
import { newHarnessKey } from "../src/harness.ts";
import { smtpMailer } from "../src/mail.ts";
import { openRouterModel } from "../src/openrouter.ts";
import { createPageAssistant } from "../src/page-assistant.ts";
import { startSchedule } from "../src/schedule.ts";
import { setClassList } from "../src/sign-in.ts";
import { newInvitation, readSetting, schemaSql, writeSetting } from "../src/store.ts";
import { incomingOf, readUpdates, telegramMessenger } from "../src/telegram.ts";
import { startWeb } from "../src/web.ts";

const MONTHLY = 500_000;
/** What the students' pages of one course may spend on the assistant in a month: at most $10. */
const PAGE_TOKENS = 2_500_000;
const OFFSET = "telegram:offset";

const say = (line: string) => console.error(`${new Date().toISOString()} ${line}`);

/**
 * Its own names, and no falling back to DATABASE_URL or the harness's bot: the
 * first is the professor's course mirror, and a bot has one reader.
 */
const need = (name: string): string => {
  const value = (process.env[name] ?? "").trim();
  if (!value) throw new Error(`${name} is not set; see teacher-app/README.md`);
  return value;
};

const whole = (text: string | undefined, otherwise?: number): number => {
  if (text === undefined && otherwise !== undefined) return otherwise;
  if (!/^\d+$/.test(text ?? "")) throw new Error(`a whole number of tokens is needed, not ${text ?? "nothing"}`);
  return Number(text);
};

const main = async ([command, ...args]: string[]) => {
  if (!["init", "invite", "teachers", "grant", "harness", "class-list", "run"].includes(command ?? "")) {
    console.log("teacher-app init | invite [TOKENS] [NOTE] | teachers | grant TEACHER_ID TOKENS | harness NAME | class-list FILE.json | run");
    process.exitCode = command ? 2 : 0;
    return;
  }
  const url = need("TEACHER_APP_DATABASE_URL");
  const pool = new Pool({ connectionString: url });
  pool.on("error", (error) => say(`database: ${error.message}`));
  try {
    if (command === "init") {
      await pool.query(schemaSql());
      console.log(`The tables are in ${describeTarget(url)}`);
    } else if (command === "invite") {
      const tokens = whole(args[0], MONTHLY);
      const me = await botApi(need("TEACHER_APP_BOT_TOKEN")).me();
      const code = await newInvitation(pool, tokens, args.slice(1).join(" ") || null);
      console.log(`https://t.me/${me.username}?start=${code}\nFor one teacher, ${tokens} tokens a month.`);
    } else if (command === "teachers") {
      const { rows } = await pool.query(
        `SELECT t.id, t.name, a.balance, a.monthly_tokens AS monthly, t.created_at::date::text AS since
           FROM app.teachers t JOIN app.accounts a ON a.teacher_id = t.id ORDER BY t.created_at`,
      );
      console.table(rows);
    } else if (command === "grant") {
      await grant(pool, args[0] ?? "", whole(args[1]));
      console.log("Given.");
    } else if (command === "harness") {
      const name = args.join(" ").trim();
      if (!name) throw new Error("harness NAME: whose it is, for you to tell them apart");
      console.log(`${await newHarnessKey(pool, name)}\nThe key for ${name}, shown once. An older key of theirs no longer works.`);
    } else if (command === "class-list") {
      if (!args[0]) throw new Error('class-list FILE.json: {"run_id", "title", "people": [{"student_id", "email"}]}');
      const list = JSON.parse(readFileSync(args[0], "utf-8"));
      console.log(`${await setClassList(pool, list)} may sign in to ${list.run_id}; whoever is not on the list no longer can.`);
    } else {
      await run(pool);
    }
  } finally {
    await pool.end();
  }
};

const run = async (pool: Pool) => {
  const modelId = (process.env.TEACHER_APP_MODEL ?? "").trim() || DEFAULT_MODEL;
  if (!PRICES[modelId]) throw new Error(`TEACHER_APP_MODEL is ${modelId}; the app has prices for ${Object.keys(PRICES).join(", ")}`);
  const model = modelId.includes("/") ? openRouterModel(need("OPENROUTER_API_KEY")) : anthropicModel();
  const api = botApi(need("TEACHER_APP_BOT_TOKEN"));
  const { username } = await api.me();
  const messenger = telegramMessenger(api, username);
  const smtp = (process.env.TEACHER_APP_SMTP_URL ?? "").trim();
  const mailer = smtp ? smtpMailer(smtp, need("TEACHER_APP_MAIL_FROM")) : null;
  const address = (process.env.TEACHER_APP_WEB_URL ?? "").trim();
  // Both or neither: nobody can sign in without Google.
  const google = address ? googleSignIn({ id: need("TEACHER_APP_GOOGLE_ID"), secret: need("TEACHER_APP_GOOGLE_SECRET") }) : null;
  // Telegram opens pages over https only.
  const page = address.startsWith("https://") ? new URL("/telegram", address).href : null;
  const bot = createBot({ pool, messenger, model, modelId, mailer, say, page });
  const assistant = createPageAssistant({ pool, model, modelId, say, monthly: whole((process.env.TEACHER_APP_PAGE_TOKENS ?? "").trim() || undefined, PAGE_TOKENS) });
  const web = google ? await startWeb({ pool, google, address, say, assistant, ...(page ? { botToken: need("TEACHER_APP_BOT_TOKEN"), botName: username } : {}) }, whole((process.env.TEACHER_APP_WEB_PORT ?? "").trim() || undefined, 3100)) : null;

  const stopping = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      say("stopping after what is in hand");
      stopping.abort();
    });
  }
  const stopSchedule = startSchedule({ pool, messenger, say });
  say(`@${username} is on, answering with ${modelId}; ${mailer ? "students may join by email" : "no email is set up"}${web ? `; students' pages at ${address}` : ""}`);
  await readUpdates({
    api,
    offsets: { read: async () => Number((await readSetting(pool, OFFSET)) ?? 0), write: (offset) => writeSetting(pool, OFFSET, String(offset)) },
    handle: (update) => {
      const incoming = incomingOf(update, username);
      if (incoming) void bot.receive(incoming);
    },
    say,
    signal: stopping.signal,
  });
  web?.close();
  web?.closeIdleConnections();
  await stopSchedule();
  await bot.settled();
  await assistant.settled();
  mailer?.close?.();
};

main(process.argv.slice(2)).catch((error) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
