/**
 * The live examiner (BACKLOG LVE): a speech-to-speech model that holds the
 * oral defence aloud, hearing the student and asking from the prepared
 * questions, the rubric and the code.
 *
 * ## What it may decide
 *
 * LIV-2's line, as for the hands-free desk: only what is asked next. It is
 * told the criteria so it can choose and phrase questions; it is told never
 * to grade, never to say whether an answer was right, and never to accuse.
 * Nothing it says is a mark. The grade is produced afterwards from the
 * recording, by the same path as every other defence (`defence evidence`,
 * `defence grade --from`), and the professor accepts it.
 *
 * ## Why a provider of its own
 *
 * Judgement otherwise runs on the session's model. This is the stated
 * exception, chosen by the professor 2026-12-05: a conversation spoken in real
 * time needs a model that hears and speaks, and the session's text model does
 * neither. It is a `live` connection in `connections.json`, like a
 * transcription provider, with its key on this machine.
 *
 * ## The key stays here
 *
 * The browser talks to Gemini directly (audio both ways, a few hundred
 * milliseconds matter), so it needs a credential. It gets an ephemeral token
 * the server mints (`POST /v1beta/auth_tokens`): one session, a minute to
 * start it, half an hour to use it, and the setup — the instruction, the
 * tools, the model — locked into the token, so the page cannot change what
 * the examiner was told.
 *
 * ## What counts
 *
 * The desk still records the whole defence locally as one take (DEF-7), and
 * that recording's transcript is what the grade cites. Gemini's own
 * transcripts are for the screen. The examiner's voice, heard back through the
 * speakers, is cut out of the student's words by the times the desk played it
 * (`labelSpeakers`' `assistant` ranges).
 */

import { type CodeFile, type Criterion, type Decision, type Question, checkQuestions } from "./defence.ts";
import { type Connection, explainMissing, findConnection, loadRegistry, tokenFor, usable } from "./connections/index.ts";

export const DEFAULT_LIVE_MODEL = "gemini-4-live";
export const GEMINI_BASE = "https://generativelanguage.googleapis.com";
/** What the browser sends and what Gemini speaks back: 16-bit PCM at these rates. */
export const INPUT_RATE = 16000;
export const OUTPUT_RATE = 24000;
/** A token's life once minted: a minute to connect, thirty to talk (Google's defaults). */
export const CONNECT_WITHIN_S = 60;
export const TALK_WITHIN_S = 1800;

export interface LiveConfig {
  provider: "gemini";
  model: string;
  baseUrl?: string | null;
  apiKey: string;
  pricePerMinute?: number | null;
}

/** The configured `live` connection, ready to mint with; throws a sentence when there is none or it cannot be used. */
export const liveConfigFromRegistry = (name?: string | null, registryFile?: string | null): { config: LiveConfig; connection: Connection } => {
  const registry = loadRegistry(registryFile);
  const connection = findConnection(registry, { name, type: "live" });
  if (!connection) throw new Error(explainMissing(registry, "live"));
  if (!usable(connection)) {
    throw new Error(
      `${connection.name} cannot be used: ` +
        connection.issues.filter((issue) => issue.severity === "error").map((issue) => issue.message).join("; "),
    );
  }
  return {
    connection,
    config: {
      provider: "gemini",
      model: connection.model || DEFAULT_LIVE_MODEL,
      baseUrl: connection.baseUrl,
      apiKey: tokenFor(connection),
      pricePerMinute: connection.pricePerMinute,
    },
  };
};

/**
 * The live connection as configured, usable or not, for the desk and the
 * consent statement: a student is told their voice goes to Google whenever
 * one is set up, even while its key is missing. Null when there is none.
 */
export const describeLive = (registryFile?: string | null): {
  name: string;
  provider: string;
  model: string;
  pricePerMinute: number | null;
  problem: string | null;
} | null => {
  const registry = loadRegistry(registryFile);
  const connection = findConnection(registry, { type: "live" });
  if (!connection) return null;
  let problem: string | null = null;
  try {
    liveConfigFromRegistry(connection.name, registryFile);
  } catch (error) {
    problem = (error as Error).message;
  }
  return {
    name: connection.name,
    provider: connection.provider ?? "?",
    model: connection.model || DEFAULT_LIVE_MODEL,
    pricePerMinute: connection.pricePerMinute,
    problem,
  };
};

/** How the provider is named to a student: the company, then the model. */
export const liveProviderName = (provider: string): string => (provider === "gemini" ? "Google (Gemini Live)" : provider);

// --------------------------------------------------------------------------
// What the examiner is told
// --------------------------------------------------------------------------

/**
 * The two things the examiner does besides talking, declared as tools so the
 * desk hears of them: a new question (to mark the recording and keep the
 * record), and the end. Neither returns anything it needs to wait for.
 */
export const EXAMINER_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "ask_question",
        description:
          "Call this as you start asking a new question, before or while you say it. Name the prepared question by its id when you ask one; for a question of your own (a follow-up), give its text instead.",
        parameters: {
          type: "OBJECT",
          properties: {
            question_id: { type: "STRING", description: "The prepared question's id, e.g. Q3, when it is one of them." },
            text: { type: "STRING", description: "The question as you ask it, when it is your own." },
            criterion_id: { type: "STRING", description: "The rubric criterion it gathers evidence for, if any." },
            why: { type: "STRING", description: "One sentence for the professor: why this question now." },
          },
          required: ["why"],
        },
      },
      {
        name: "end_defence",
        description:
          "Call this when every criterion has been asked about, or the time is up, and you have thanked the student. The professor ends the recording.",
        parameters: {
          type: "OBJECT",
          properties: { why: { type: "STRING", description: "One sentence for the professor." } },
          required: ["why"],
        },
      },
    ],
  },
];

const LANGUAGE_NAMES: Record<string, string> = { kk: "Kazakh", ru: "Russian", en: "English" };
const LOCALES: Record<string, string> = { kk: "kk-KZ", ru: "ru-RU", en: "en-US" };

/** The language to speak: the course's one language when it has one; with several, the student's. */
export const spokenLanguage = (languages: string[]): { name: string | null; locale: string | null } => {
  if (languages.length !== 1) return { name: null, locale: null };
  const code = languages[0]!.toLowerCase();
  return { name: LANGUAGE_NAMES[code] ?? code, locale: LOCALES[code] ?? null };
};

export const examinerInstruction = (context: {
  digest: string;
  questions: Question[];
  criteria: Criterion[];
  languages: string[];
  minutes: number;
}): string => {
  const language = spokenLanguage(context.languages);
  const prepared = context.questions.filter((question) => question.kind !== "whole");
  return [
    "You are the assistant holding a short oral defence of one student's homework, aloud, for their professor, who is in the room listening.",
    "The point of the defence is to find out whether the student understands the code they handed in, criterion by criterion of the rubric below.",
    "",
    "How you work:",
    "- One question at a time, short, plainly spoken. Wait for the whole answer; let the student think in silence.",
    "- Start with the prepared questions, in an order that suits the conversation. Each time you begin a new question, call ask_question.",
    "- Ask a follow-up of your own only when an answer left a gap that matters for a criterion: a claim not justified, a step skipped, something said that the code does not do. At most two follow-ups in a row on one question, then move on.",
    "- Never grade. Never say or hint whether an answer was right, good or wrong; acknowledge neutrally (\"Thank you.\", \"I see.\") and go on. Never give the answer away, even when asked; you may rephrase the question.",
    "- Never accuse the student of anything, including of not writing their code.",
    "- A text message that begins with [Professor] is from the professor, not the student, and the student does not hear it. Follow it at once. [Professor] Wait means stop talking until [Professor] Continue.",
    "- When every criterion has been asked about, or after about " + context.minutes + " minutes, thank the student, say the professor will finish, and call end_defence.",
    language.name
      ? `- Speak ${language.name}. If the student answers in another language, you may follow them.`
      : "- Speak the language the student speaks; greet them in the course's language.",
    "",
    "## Prepared questions",
    prepared.length
      ? prepared
          .map(
            (question) =>
              `${question.id}${question.criterion_id ? ` [${question.criterion_id}]` : ""}: ${question.text}` +
              (question.evidence.length ? ` (about ${question.evidence.map((cite) => `${cite.path}:${cite.lines}`).join(", ")})` : ""),
          )
          .join("\n")
      : "(none prepared: write your own from the code and the criteria, opening with one that lets the student walk you through their work)",
    "",
    "## Rubric criteria (for choosing questions, never for marking)",
    context.criteria.length
      ? context.criteria.map((c) => `- ${c.criterion_id}: ${c.title}${c.description ? ` — ${c.description}` : ""}`).join("\n")
      : "(no rubric on record)",
    "",
    "## The homework, as handed in",
    // The fork's URL names the student's GitHub account. The examiner needs
    // the code, not who they are, and the consent speaks of their voice only.
    context.digest
      .split("\n")
      .filter((line) => !/^Repository: /.test(line))
      .join("\n"),
  ].join("\n");
};

/**
 * The first message of the socket, also locked into the token. Compression
 * lifts the fifteen-minute limit on an audio session, and resumption carries
 * it across the ten-minute connection limit (`handle`, from the last
 * `sessionResumptionUpdate`). Both sides are transcribed for the screen.
 */
export const examinerSetup = (context: { model: string; instruction: string; languages: string[]; handle?: string | null }) => {
  const { locale } = spokenLanguage(context.languages);
  return {
    model: `models/${context.model}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      ...(locale ? { speechConfig: { languageCode: locale } } : {}),
    },
    systemInstruction: { parts: [{ text: context.instruction }] },
    tools: EXAMINER_TOOLS,
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: context.handle ? { handle: context.handle } : {},
  };
};

export interface LiveSession {
  /** The socket the browser opens, an ephemeral token in it; never the key. */
  url: string;
  /** The first message to send on it. */
  setup: ReturnType<typeof examinerSetup>;
  inputRate: number;
  outputRate: number;
  expiresInSeconds: number;
  /** `gemini/<model>`, for the record of what it asked. */
  by: string;
}

/** Mint one ephemeral token for one examiner session (or its resumption). */
export const mintLiveSession = async (
  config: LiveConfig,
  setup: ReturnType<typeof examinerSetup>,
  call: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<LiveSession> => {
  const base = (config.baseUrl || GEMINI_BASE).replace(/\/+$/, "");
  const response = await call(`${base}/v1beta/auth_tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now.getTime() + TALK_WITHIN_S * 1000).toISOString(),
      newSessionExpireTime: new Date(now.getTime() + CONNECT_WITHIN_S * 1000).toISOString(),
      bidiGenerateContentSetup: setup,
    }),
  });
  if (!response.ok) throw new Error(`Gemini answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const token = String(((await response.json()) as any)?.name ?? "");
  if (!token) throw new Error("Gemini gave no token");
  return {
    url:
      `${base.replace(/^http/, "ws")}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained` +
      `?access_token=${encodeURIComponent(token)}`,
    setup,
    inputRate: INPUT_RATE,
    outputRate: OUTPUT_RATE,
    expiresInSeconds: TALK_WITHIN_S,
    by: `${config.provider}/${config.model}`,
  };
};

// --------------------------------------------------------------------------
// What it did, checked and kept
// --------------------------------------------------------------------------

/**
 * One tool call from the examiner, as a decision for the session's record
 * (AGT-7) and, for a question of its own, the question to add. Checked
 * rather than trusted, as `decideNext` checks the hands-free choice: a
 * prepared id that is not there is kept as text if there is text, and
 * dropped with a note if not. The defence is already under way, so nothing
 * here refuses; it records what happened.
 */
export const examinerTurn = (
  name: string,
  args: any,
  context: {
    questions: Question[];
    criteria: Criterion[];
    files: CodeFile[];
    /** The question asked before this one, if any. */
    after: string | null;
    by: string;
    at: string;
    /**
     * The professor had it waiting: whatever it called, the student did not
     * hear it asked. Kept with a note, and no question is added or marked.
     */
    held?: boolean;
  },
): { decision: Decision; question: Question | null } => {
  const why = String(args?.why ?? "").trim();
  const base = { after: context.after, why, by: context.by, at: context.at };
  if (name === "end_defence") return { decision: { ...base, action: "done", question_id: null }, question: null };
  if (context.held) {
    const id = String(args?.question_id ?? "").trim();
    const prepared = context.questions.find((question) => question.id === id && question.kind !== "whole");
    const text = String(args?.text ?? "").trim();
    return {
      decision: {
        ...base,
        action: prepared ? "next" : "follow_up",
        question_id: null,
        notes: [
          `called ${name} while the professor had it wait; the student did not hear it` +
            (prepared ? ` (${prepared.id})` : text ? `: "${text}"` : ""),
        ],
      },
      question: null,
    };
  }
  if (name !== "ask_question") {
    return { decision: { ...base, action: "next", question_id: null, notes: [`the examiner called ${name || "nothing"}, which the desk does not know`] }, question: null };
  }
  const id = String(args?.question_id ?? "").trim();
  const prepared = context.questions.find((question) => question.id === id && question.kind !== "whole");
  if (prepared) return { decision: { ...base, action: "next", question_id: prepared.id }, question: prepared };
  const notes: string[] = id ? [`${id} is not a prepared question; kept as the examiner's own`] : [];
  const text = String(args?.text ?? "").trim();
  if (!text) {
    return { decision: { ...base, action: "next", question_id: null, notes: [...notes, "the examiner named no question and gave no text"] }, question: null };
  }
  const { questions, notes: checked } = checkQuestions(
    { questions: [{ text, criterion_id: args?.criterion_id ?? null, why, evidence: [], ...(context.after ? { follows: context.after } : {}) }] },
    context.criteria,
    context.files,
    context.questions,
  );
  const question = questions[0] ?? null;
  notes.push(...checked);
  return {
    decision: { ...base, action: "follow_up", question_id: question?.id ?? null, ...(notes.length ? { notes } : {}) },
    question,
  };
};
