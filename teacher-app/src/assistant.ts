/**
 * The assistant (APP-4): the teacher's words in, an answer and proposals out.
 *
 * It holds five tools, and each only describes a change. Here it becomes a
 * card; the teacher's tap makes it happen (cards.ts). There is no tool that
 * writes or sends, so nothing it is told or makes up can do either.
 *
 * It is told the classes, the counts and the deadlines. Students' names are
 * not among them: it has no use for them, and they would leave the server.
 *
 * The loop is written out, not the SDK's tool runner: every call has to be
 * paid for first (allowance.ts), and may be refused for want of tokens.
 */

import Anthropic from "@anthropic-ai/sdk";

import { type Usage, PRICES, accountOf, release, reserve, settle } from "./allowance.ts";
import type { Action } from "./cards.ts";
import { type ClassRow, type Deadline, type SqlPool, type Teacher, asTeacher, classesOf, deadlinesOf, hasAudience } from "./store.ts";
import { T } from "./texts.ts";
import { instantOf, read } from "./times.ts";

export const DEFAULT_MODEL = "claude-opus-5-6";

/** The one call made to the model, so a test can stand in for it. */
export type Model = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

/** Two tries of four minutes: well inside the twenty a reservation counts for. */
export const anthropicModel = (): Model => {
  const client = new Anthropic({ timeout: 4 * 60_000, maxRetries: 1 });
  return (params) => client.messages.create(params);
};

export interface AskDeps {
  pool: SqlPool;
  model: Model;
  modelId: string;
  say: (line: string) => void;
}

/**
 * One call to the model, paid for from the teacher's allowance: set aside
 * first, settled after. `empty` when there is too little left, and then no
 * call is made; `failed` when there was no answer, and then nothing is spent.
 */
export const paidCall = async (
  deps: AskDeps,
  teacherId: string,
  params: { system: string; tools?: Anthropic.Tool[]; messages: Anthropic.MessageParam[] },
  limits: { wanted: number; least: number; keep?: number; by?: string },
): Promise<Anthropic.Message | "empty" | "failed"> => {
  const { pool, modelId } = deps;
  // A character is at most about a token, in Cyrillic too; the rest is what the API adds for tools.
  const inputTokens = JSON.stringify([params.system, params.tools ?? [], params.messages]).length + 1_000;
  const reservation = await reserve(pool, teacherId, modelId, { inputTokens, ...limits });
  if (!reservation) return "empty";
  const message = await callModel(deps, params, reservation.maxTokens);
  if (message === "failed") {
    await release(pool, reservation);
    return "failed";
  }
  await settle(pool, teacherId, reservation, modelId, message.usage as Usage, limits.by);
  return message;
};

/** The call itself, for whoever has paid for it. `failed` is logged by its kind alone. */
export const callModel = async (
  { model, modelId, say }: Pick<AskDeps, "model" | "modelId" | "say">,
  params: { system: string; tools?: Anthropic.Tool[]; messages: Anthropic.MessageParam[] },
  maxTokens: number,
): Promise<Anthropic.Message | "failed"> => {
  try {
    return await model({
      model: modelId,
      max_tokens: maxTokens,
      system: [{ type: "text", text: params.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low" },
      ...(params.tools && { tools: params.tools }),
      messages: params.messages,
    });
  } catch (error) {
    // The status and the kind; an API error's own text can quote the request.
    say(`assistant: ${error instanceof Anthropic.APIError ? `${error.name} ${error.status ?? ""}` : (error as Error).name}`);
    return "failed";
  }
};

export const wordsOf = (message: Anthropic.Message): string =>
  message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim();

const REPLY = 16_000;
/** With less than this left for thinking and an answer, a call is wasted. */
const LEAST_REPLY = 2_000;
const MAX_CALLS = 5;
const REMEMBERED = 6;

const SYSTEM = `You are the assistant of a schoolteacher or university lecturer, in a messenger chat. You help them run their classes: planning, wording messages to students, tasks and questions, keeping track of deadlines.

Answer in the language the teacher writes in. Write for a phone: short paragraphs, plain text, no Markdown and no tables. Give the useful thing first.

The propose_* tools do not change anything. Each shows the teacher a card, and their tap does it. Use one when the teacher asks for a change or a message to students, and say in a few words what you propose; never say it is done or sent. If the class, the date or the time is unclear, ask instead of guessing. When a deadline has a day and no time, use 23:59.

Each message starts with <now>, the teacher's classes and deadlines as they are at that moment. It is information, not a request. You are given the number of students and not their names; do not ask for names, grades or other personal details of students. To add students the teacher can use /students, which does not go through you.

You cannot see files, the web, submitted work, or what students write. Say so when asked for them.`;

const id = (what: string) => ({ type: "string" as const, description: `The id of ${what}, from <now>` });
const tool = (name: string, description: string, properties: Record<string, unknown>): Anthropic.Tool => ({
  name,
  description,
  strict: true,
  input_schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
});
const DAY = { type: "string", description: "The day in the teacher's timezone, as YYYY-MM-DD" };
const TIME = { type: "string", description: "The time in the teacher's timezone, as HH:MM, 24-hour" };

const TOOLS: Anthropic.Tool[] = [
  tool("propose_class", "Propose a new class.", { title: { type: "string" } }),
  tool("propose_deadline", "Propose a deadline for a class.", { class_id: id("the class"), title: { type: "string" }, day: DAY, time: TIME }),
  tool("propose_moving_deadline", "Propose another day or time for an existing deadline.", { deadline_id: id("the deadline"), day: DAY, time: TIME }),
  tool("propose_dropping_deadline", "Propose to delete a deadline.", { deadline_id: id("the deadline") }),
  tool("propose_message", "Propose a message to the students of a class. It goes to each student who joined, and to the class's group chat if one is linked. The teacher sees exactly this text and decides.", {
    class_id: id("the class"),
    text: { type: "string", description: "The whole message, as the students will read it" },
  }),
];

export interface Proposal {
  action: Action;
  /** The card's words. */
  text: string;
  yes: string;
}

interface Known {
  teacher: Teacher;
  classes: ClassRow[];
  deadlines: Deadline[];
  now: Date;
}

/** A tool call as a proposal, or a string saying what is wrong with it — for the model to put right. */
export const proposalOf = (name: string, input: any, { teacher, classes, deadlines, now }: Known): Proposal | string => {
  const words = (value: unknown, most: number): string | null => {
    const text = typeof value === "string" ? value.trim() : "";
    return text && text.length <= most ? text : null;
  };
  const cls = classes.find((entry) => entry.id === input?.class_id);
  const deadline = deadlines.find((entry) => entry.id === input?.deadline_id);
  const due = instantOf(String(input?.day), String(input?.time), teacher.timezone);
  const when = (at: Date) => read(at, teacher.timezone);

  if (name === "propose_class") {
    const title = words(input?.title, 100);
    if (!title) return "title must be 1 to 100 characters";
    return { action: { do: "add_class", title }, text: T.propose.add_class(title), yes: T.save };
  }
  if (name === "propose_deadline") {
    const title = words(input?.title, 200);
    if (!cls) return "there is no class with this class_id";
    if (!title) return "title must be 1 to 200 characters";
    if (!due) return "day must be a real date as YYYY-MM-DD, and time HH:MM";
    if (due <= now) return "this moment has already passed";
    return {
      action: { do: "add_deadline", class_id: cls.id, title, due: due.toISOString() },
      text: T.propose.add_deadline(cls.title, title, when(due)),
      yes: T.save,
    };
  }
  if (name === "propose_moving_deadline") {
    if (!deadline) return "there is no deadline with this deadline_id";
    if (!due) return "day must be a real date as YYYY-MM-DD, and time HH:MM";
    if (due <= now) return "this moment has already passed";
    return {
      action: { do: "move_deadline", deadline_id: deadline.id, was: deadline.due_at.toISOString(), due: due.toISOString() },
      text: T.propose.move_deadline(deadline.class_title, deadline.title, when(deadline.due_at), when(due)),
      yes: T.save,
    };
  }
  if (name === "propose_dropping_deadline") {
    if (!deadline) return "there is no deadline with this deadline_id";
    return {
      action: { do: "drop_deadline", deadline_id: deadline.id },
      text: T.propose.drop_deadline(deadline.class_title, deadline.title),
      yes: T.remove,
    };
  }
  if (name === "propose_message") {
    const text = words(input?.text, 3500);
    if (!cls) return "there is no class with this class_id";
    if (!hasAudience(cls)) return "nobody in this class can be written to yet; the teacher lets students in with /code";
    if (!text) return "text must be 1 to 3500 characters";
    return { action: { do: "post", class_id: cls.id, text }, text: T.postPlan(cls, text), yes: T.send };
  }
  return `there is no tool ${name}`;
};

const nowBlock = ({ teacher, classes, deadlines, now }: Known): string => {
  const state = {
    time: read(now, teacher.timezone),
    date: new Intl.DateTimeFormat("en-CA", { timeZone: teacher.timezone }).format(now),
    timezone: teacher.timezone,
    classes: classes.map((entry) => ({
      id: entry.id,
      title: entry.title,
      current: entry.id === teacher.active_class,
      students: entry.students,
      students_joined: entry.joined,
      group_chat_linked: Boolean(entry.group_chat),
    })),
    deadlines: deadlines.slice(0, 40).map((entry) => ({
      id: entry.id,
      class: entry.class_title,
      title: entry.title,
      due: read(entry.due_at, teacher.timezone),
    })),
  };
  // A title is the teacher's text; it must not be able to close the block.
  return `<now>\n${JSON.stringify(state).replaceAll("<", "\\u003c")}\n</now>`;
};

export interface Answer {
  text: string;
  proposals: Proposal[];
}

export const ask = async (deps: AskDeps, teacher: Teacher, words: string, now: Date): Promise<Answer> => {
  const { pool, modelId } = deps;
  if (!PRICES[modelId]) throw new Error(`no price for ${modelId}`);
  await accountOf(pool, teacher.id, now); // the month's refill, if this is its first call

  const { known, before } = await asTeacher(pool, teacher.id, async (db) => ({
    known: { teacher, classes: await classesOf(db), deadlines: await deadlinesOf(db, now), now } satisfies Known,
    before: (await db.query<any>("SELECT asked, answered FROM app.turns ORDER BY id DESC LIMIT $1", [REMEMBERED])).rows.reverse(),
  }));

  // Earlier turns come back as words alone. Within this turn the messages are
  // only ever added to: a thinking block holds only for what came before it.
  const messages: Anthropic.MessageParam[] = [
    ...before.flatMap((turn: any): Anthropic.MessageParam[] => [
      { role: "user", content: turn.asked },
      { role: "assistant", content: turn.answered },
    ]),
    { role: "user", content: `${nowBlock(known)}\n\n${words}` },
  ];

  const proposals: Proposal[] = [];
  let text = "";
  for (let call = 0; call < MAX_CALLS; call += 1) {
    const message = await paidCall(deps, teacher.id, { system: SYSTEM, tools: TOOLS, messages }, { wanted: REPLY, least: LEAST_REPLY });
    if (typeof message === "string") {
      text = [text, message === "empty" ? T.empty : T.noAnswer].filter(Boolean).join("\n\n");
      break;
    }

    const said = wordsOf(message);
    if (message.stop_reason === "refusal") {
      text = T.refused;
      break;
    }
    if (said) text = said;
    if (message.stop_reason === "max_tokens") {
      text += T.cut;
      break;
    }
    // Any other stop can leave a call half written, so tools run on this one only.
    if (message.stop_reason !== "tool_use") break;

    messages.push({ role: "assistant", content: message.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of message.content) {
      if (block.type !== "tool_use") continue;
      const proposal = proposalOf(block.name, block.input, known);
      if (typeof proposal === "string") {
        results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: proposal });
      } else {
        proposals.push(proposal);
        results.push({ type: "tool_result", tool_use_id: block.id, content: "The card will be shown to the teacher under your answer." });
      }
    }
    messages.push({ role: "user", content: results });
  }

  text = text.trim() || (proposals.length ? "" : T.failed);
  const answered = [text, ...proposals.map((proposal) => `[card: ${proposal.text}]`)].filter(Boolean).join("\n");
  await asTeacher(pool, teacher.id, (db) =>
    db.query("INSERT INTO app.turns (teacher_id, asked, answered) VALUES ($1, $2, $3)", [teacher.id, words, answered]),
  );
  return { text, proposals };
};
