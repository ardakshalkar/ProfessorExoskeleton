import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConnection } from "../src/connections/index.ts";
import { consentStatement, replay, type Question } from "../src/defence.ts";
import {
  describeLive,
  examinerInstruction,
  examinerSetup,
  examinerTurn,
  liveConfigFromRegistry,
  mintLiveSession,
} from "../src/live.ts";
import { type Segment, type Transcript, labelSpeakers, studentWords } from "../src/transcribe.ts";

const questions: Question[] = [
  { id: "Q0", kind: "whole", text: "The whole defence", criterion_id: null, why: "", evidence: [], approval: "draft" },
  { id: "Q1", kind: "opening", text: "Walk me through your notebook.", criterion_id: "CRIT-1", why: "", evidence: [{ path: "hw.py", lines: "1-4" }], approval: "draft" },
  { id: "Q2", kind: "probe", text: "Why split at row 80?", criterion_id: "CRIT-2", why: "", evidence: [], approval: "draft" },
];
const criteria = [
  { criterion_id: "CRIT-1", title: "Explains the pipeline" },
  { criterion_id: "CRIT-2", title: "Justifies the split", description: "time order" },
];

test("a live connection needs the gemini provider, and its key comes from AINAR_LIVE_TOKEN by default", () => {
  const good = readConnection("gemini", { type: "live", provider: "gemini", model: "gemini-4-live" });
  assert.deepEqual(good.issues, []);
  assert.equal(good.tokenEnv, "AINAR_LIVE_TOKEN");
  const bad = readConnection("x", { type: "live", provider: "openai" });
  assert.equal(bad.issues[0]!.code, "bad_provider");
});

test("described without its key it is still named, so the student hears where their voice goes", () => {
  const file = join(mkdtempSync(join(tmpdir(), "reg-")), "connections.json");
  writeFileSync(file, JSON.stringify({ connections: { gemini: { type: "live", provider: "gemini", tokenEnv: "AINAR_TEST_NEVER_SET" } } }));
  const described = describeLive(file)!;
  assert.equal(described.model, "gemini-4-live", "the default model when none is named");
  assert.match(described.problem!, /no credential/);
  assert.throws(() => liveConfigFromRegistry(null, file), /no credential/);
  assert.equal(describeLive(join(tmpdir(), "no-such-registry.json")), null);
  const statement = consentStatement({ name: "scribe", provider: "elevenlabs", model: "scribe_v2", local: false }, described);
  assert.match(statement, /streamed live to Google \(Gemini Live\) \(gemini, gemini-4-live\)/);
  assert.match(statement, /It does not mark you/);
  assert.doesNotMatch(consentStatement(null), /Gemini/, "no examiner set up, none mentioned");
});

test("the examiner is told the questions and criteria, never to grade, and the course's language", () => {
  const text = examinerInstruction({ digest: "# HW1 digest", questions, criteria, languages: ["kk"], minutes: 15 });
  assert.match(text, /Q1 \[CRIT-1\]: Walk me through your notebook\. \(about hw\.py:1-4\)/);
  assert.doesNotMatch(text, /Q0/, "the whole-defence holder is not a question to ask");
  assert.match(text, /CRIT-2: Justifies the split — time order/);
  assert.match(text, /Never grade/);
  assert.match(text, /Speak Kazakh/);
  assert.match(text, /\[Professor\]/);
  const setup = examinerSetup({ model: "gemini-4-live", instruction: text, languages: ["kk"], handle: "h1" });
  assert.equal(setup.model, "models/gemini-4-live");
  assert.deepEqual(setup.generationConfig, { responseModalities: ["AUDIO"], speechConfig: { languageCode: "kk-KZ" } });
  assert.deepEqual(setup.sessionResumption, { handle: "h1" });
  assert.deepEqual(setup.contextWindowCompression, { slidingWindow: {} });
  assert.equal(examinerSetup({ model: "m", instruction: "", languages: ["kk", "ru"] }).generationConfig.speechConfig, undefined);
});

test("the key is sent to Google only; the browser gets a socket URL with a one-use token", async () => {
  const asked: { url: string; init: any }[] = [];
  const call = (async (url: string, init: any) => {
    asked.push({ url, init });
    return new Response(JSON.stringify({ name: "auth_tokens/abc" }), { status: 200 });
  }) as typeof fetch;
  const setup = examinerSetup({ model: "gemini-4-live", instruction: "i", languages: [] });
  const session = await mintLiveSession({ provider: "gemini", model: "gemini-4-live", apiKey: "AIza-secret" }, setup, call, new Date("2026-12-05T10:00:00Z"));
  assert.equal(asked[0]!.url, "https://generativelanguage.googleapis.com/v1beta/auth_tokens");
  assert.equal(asked[0]!.init.headers["x-goog-api-key"], "AIza-secret");
  const body = JSON.parse(asked[0]!.init.body);
  assert.equal(body.uses, 1);
  assert.equal(body.newSessionExpireTime, "2026-12-05T10:01:00.000Z");
  assert.equal(body.expireTime, "2026-12-05T10:30:00.000Z");
  assert.deepEqual(body.bidiGenerateContentSetup, setup, "the instruction is locked into the token");
  assert.match(session.url, /^wss:\/\/generativelanguage\.googleapis\.com\/ws\/.*BidiGenerateContentConstrained\?access_token=auth_tokens%2Fabc$/);
  assert.doesNotMatch(session.url, /AIza/);
  assert.equal(session.by, "gemini/gemini-4-live");
  const refused = (async () => new Response("bad key", { status: 403 })) as typeof fetch;
  await assert.rejects(mintLiveSession({ provider: "gemini", model: "m", apiKey: "k" }, setup, refused), /Gemini answered 403/);
});

test("the examiner's tool calls become decisions: a prepared question, its own follow-up, the end", () => {
  const context = { questions, criteria, files: [], after: "Q1", by: "gemini/gemini-4-live", at: "t" };
  const prepared = examinerTurn("ask_question", { question_id: "Q2", why: "split not yet covered" }, context);
  assert.deepEqual(prepared.decision, { after: "Q1", why: "split not yet covered", by: "gemini/gemini-4-live", at: "t", action: "next", question_id: "Q2" });
  assert.equal(prepared.question!.id, "Q2");

  const own = examinerTurn("ask_question", { text: "Which column holds the time?", criterion_id: "CRIT-2", why: "the answer skipped it" }, context);
  assert.equal(own.decision.action, "follow_up");
  assert.equal(own.question!.id, "Q4", "numbered after every question there, Q0 included, as checkQuestions numbers");
  assert.equal(own.question!.kind, "follow_up");
  assert.equal(own.question!.follows, "Q1");

  const wrongId = examinerTurn("ask_question", { question_id: "Q9", text: "And the tests?", criterion_id: "CRIT-404", why: "w" }, context);
  assert.equal(wrongId.question!.criterion_id, null);
  assert.match(wrongId.decision.notes!.join(" "), /Q9 is not a prepared question.*CRIT-404 is not in the rubric/);

  assert.equal(examinerTurn("ask_question", { why: "?" }, context).question, null);
  assert.equal(examinerTurn("end_defence", { why: "all covered" }, context).decision.action, "done");

  // While the professor has it waiting, nothing it asks was heard: kept with a note, nothing added.
  const unheard = examinerTurn("ask_question", { text: "And the tests?", why: "w" }, { ...context, held: true });
  assert.equal(unheard.question, null);
  assert.equal(unheard.decision.question_id, null);
  assert.match(unheard.decision.notes![0]!, /while the professor had it wait; the student did not hear it: "And the tests\?"/);
});

test("the examiner gets the code but not the fork's URL, which names the student's account", () => {
  const text = examinerInstruction({ digest: "# HW1\nRepository: https://github.com/jane-doe-99/hw1\nCommit: abc", questions, criteria, languages: [], minutes: 15 });
  assert.doesNotMatch(text, /jane-doe-99/);
  assert.match(text, /Commit: abc/);
});

test("the replay says what the professor told the examiner, in order with what it did", () => {
  const session = {
    submission_id: "S", assessment_id: "A", student_id: "ST", answers: [],
    decisions: [
      { after: null, action: "next" as const, question_id: "Q1", why: "the opening", by: "gemini/gemini-4-live", at: "2026-12-05T10:00:01Z" },
      { after: "Q1", action: "next" as const, question_id: null, why: "", by: "gemini/gemini-4-live", at: "2026-12-05T10:00:09Z", notes: ["the examiner named no question"] },
    ],
    steering: [
      { at: "2026-12-05T10:00:05Z", take_seconds: 4.2, action: "tell" as const, text: "ask about the metric" },
      { at: "2026-12-05T10:00:03Z", take_seconds: 2, action: "wait" as const },
    ],
  };
  const lines = replay(session, questions).map((entry) => entry.text);
  assert.match(lines[0]!, /chose Q1/);
  assert.match(lines[1]!, /made the assistant wait \(2\.0s into the take\)/);
  assert.match(lines[2]!, /told the assistant \(4\.2s into the take\), unheard by the student: "ask about the metric"/);
  assert.match(lines[3]!, /made no usable choice/);
});

const transcript = (segments: Segment[], timed = true): Transcript => ({
  text: segments.map((s) => s.text).join(" "), language: "en", seconds: 60, segments, timed,
  provider: "elevenlabs", model: "scribe_v2", at: "t", cost_usd: null,
});

test("the examiner's voice, where the desk played it, is the assistant's and never the student's", () => {
  // The assistant spoke most, and nothing was marked with P: without the
  // played ranges this whole defence would be unclear, or worse, the
  // assistant taken for the student.
  const dialogue = [
    { start: 0, end: 14, text: "Hello. Please walk me through your notebook, step by step, from loading to evaluation.", speaker_id: "speaker_0" },
    { start: 15, end: 25, text: "It loads the sales data and trains a model.", speaker_id: "speaker_1" },
    { start: 26, end: 40, text: "Thank you. Why did you split the rows at eighty percent, rather than at random?", speaker_id: "speaker_0" },
    { start: 41, end: 48, text: "Because the rows are ordered by date.", speaker_id: "speaker_1" },
  ];
  const played: [number, number][] = [[0, 14.3], [25.8, 40.2]];
  const out = labelSpeakers(transcript(dialogue), [], { wholeDefence: true, assistant: played });
  assert.deepEqual(out.segments.map((s) => s.speaker), ["assistant", "student", "assistant", "student"]);
  assert.equal(out.speakers!.unclear, false);
  assert.deepEqual(studentWords(out)!.map((s) => s.start), [15, 41]);

  // No separated voices (Whisper): the played stretches alone say which words are not the student's.
  const plain = labelSpeakers(transcript(dialogue.map(({ speaker_id, ...rest }) => rest)), [], { wholeDefence: true, assistant: played });
  assert.deepEqual(plain.segments.map((s) => s.speaker), ["assistant", "student", "assistant", "student"]);
  assert.equal(plain.speakers!.method, "marked");

  // And no timestamps at all: nothing can be cut out, so nothing is cited.
  assert.equal(labelSpeakers(transcript([{ start: 0, end: 60, text: "everything" }], false), [], { assistant: played }).speakers!.unclear, true);
});
