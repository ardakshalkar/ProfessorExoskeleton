/**
 * The assistant's two pages on the students' site (page-assistant.ts): asking
 * it, and checking oneself on a topic. Forms and no script, like the rest. An
 * answer takes a while: the form waits for it some seconds, and after that the
 * page reloads itself until it is there.
 */

import type { MyCourse } from "@ainar/core/src/my-course.ts";

import {
  type Check, type PageAssistant, type Refusal, type Started, type Student, LONGEST, answerCheck, checksOf, eraseAll, topicsOf, turnsOf,
} from "./page-assistant.ts";
import type { SqlPool } from "./store.ts";
import { type WebLang, H } from "./web-texts.ts";

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** How long a form waits before it says that the answer is on its way. */
const WAIT = 20_000;
const RELOAD = 3;

export interface HelpDeps {
  pool: SqlPool;
  assistant: PageAssistant;
  who: Student;
  my: MyCourse;
  lang: WebLang;
  now: number;
  daily: number;
  /** Draws the page around it; `reload` in seconds. */
  answer: (status: number, path: string, title: string, body: string, reload?: number) => void;
  go: (path: string) => void;
}

const waited = async (started: Started): Promise<Refusal | null> => {
  if (typeof started === "string") return started;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([started.done, new Promise((go) => (timer = setTimeout(go, WAIT)))]);
  clearTimeout(timer);
  return null;
};

/** True when `rest`, the address after `/course/RUN`, is one of its pages. */
export const helpPage = async (deps: HelpDeps, rest: string, query: URLSearchParams, form: URLSearchParams | null): Promise<boolean> => {
  const { pool, assistant, who, my, lang, now, daily, answer, go } = deps;
  const w = H[lang];
  const base = `/course/${who.run_id}`;
  const back = `<p class="dim"><a href="${base}">← ${esc(my.course.title)}</a></p>`;
  const problem = (why: Refusal | null) => (why ? `<p class="bad" role="alert">${esc(w.refused[why](daily))}</p>` : "");

  // ------------------------------------------------------------------------- asking
  const askPage = async (status = 200, why: Refusal | null = null, typed = "") => {
    const turns = await turnsOf(pool, who);
    const waiting = turns.at(-1)?.state === "waiting";
    const said = turns
      .map(
        (turn, i) =>
          `<div class="turn"${i === turns.length - 1 ? ' id="last"' : ""}><p class="mine">${esc(turn.asked)}</p><p class="said">${esc(
            turn.state === "done" ? turn.answered : turn.state === "waiting" ? w.thinking : w.failed,
          )}</p></div>`,
      )
      .join("");
    answer(
      status, `${base}/ask`, w.ask,
      back + (said || `<p>${esc(w.hello)}</p><ul>${w.examples.map((entry) => `<li>${esc(entry)}</li>`).join("")}</ul>`) + problem(why) +
        (waiting
          ? `<p><a href="${base}/ask#last">${esc(w.reload)}</a></p>`
          : `<form method="post" action="${base}/ask"><label for="words">${esc(w.yours)}</label>` +
            `<textarea id="words" name="words" rows="3" maxlength="${LONGEST}" required${turns.length && !typed ? "" : " autofocus"}>${esc(typed)}</textarea><button>${esc(w.send)}</button></form>`) +
        `<p class="dim">${esc(w.note(daily))}</p>` +
        (turns.length && !waiting ? `<form method="post" action="${base}/ask/erase"><button class="quiet">${esc(w.erase)}</button></form>` : ""),
      waiting ? RELOAD : undefined,
    );
  };
  if (rest === "/ask") {
    if (!form) {
      const about = my.work.find((work) => work.assessment_id === query.get("about") && work.state === "graded");
      await askPage(200, null, about ? w.whyLost(about.title) : "");
      return true;
    }
    const typed = form.get("words") ?? "";
    const why = await waited(await assistant.ask(who, typed, now, w.unanswered));
    if (why) await askPage(why === "limit" || why === "spent" ? 429 : 400, why, typed);
    else go(`${base}/ask#last`);
    return true;
  }
  if (rest === "/ask/erase" && form) {
    await eraseAll(pool, who);
    go(`${base}/ask`);
    return true;
  }

  // ----------------------------------------------------------------- checking oneself
  const topics = topicsOf(my, now);
  const startForm = (checked: string) =>
    `<div class="sure"><p><b>${esc(w.howSure)}</b></p>${[1, 2, 3].map((n) => `<button name="sure" value="${n}">${esc(w.sure[n - 1])}</button>`).join("")}</div>${checked}`;
  const listPage = async (status = 200, why: Refusal | null = null) => {
    const done = (await checksOf(pool, who)).filter((check) => check.state === "done");
    const last = new Map<string, Check>();
    for (const check of done) if (!last.has(check.topic)) last.set(check.topic, check);
    const chosen = query.get("topic") ?? topics.filter((topic) => topic.week <= (my.current_week ?? 0)).at(-1)?.key ?? topics[0]?.key;
    answer(
      status, `${base}/check`, w.check,
      back + `<p>${esc(w.checkWhy)}</p>` + problem(why) +
        (topics.length
          ? `<form method="post" action="${base}/check"><fieldset><legend>${esc(w.topic)}</legend>` +
            topics
              .map((topic) => {
                const result = last.get(topic.title);
                return (
                  `<label class="pick"><input type="radio" name="topic" value="${esc(topic.key)}" required${topic.key === chosen ? " checked" : ""}><span>${topic.week}. ${esc(topic.title)}` +
                  `${result ? ` <small>${esc(w.lastTime(result.score!, result.questions!.length))}</small>` : ""}</span></label>`
                );
              })
              .join("") +
            `</fieldset>${startForm("")}</form>`
          : `<p>${esc(w.noTopics)}</p>`) +
        `<p class="dim">${esc(w.checkNote(daily))}</p>`,
    );
  };
  if (rest === "/check") {
    if (!form) {
      await listPage();
      return true;
    }
    const started = await assistant.check(who, form.get("topic") ?? "", Number(form.get("sure")), lang, now);
    const why = await waited(started);
    if (why) await listPage(why === "limit" || why === "spent" ? 429 : 400, why);
    else go(`${base}/check/${(started as { id: string }).id}`);
    return true;
  }
  const id = /^\/check\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(rest)?.[1];
  if (!id) return false;
  const path = `${base}/check/${id}`;
  if (form) {
    await answerCheck(pool, who, id, Array.from({ length: 10 }, (_, i) => (/^[0-3]$/.test(form.get(`q${i}`) ?? "") ? Number(form.get(`q${i}`)) : null)));
    go(path);
    return true;
  }
  const [check] = await checksOf(pool, who, id);
  if (!check) return false;
  const again = `<p><a href="${base}/check">${esc(w.another)}</a></p>`;
  if (check.state === "waiting") answer(200, path, check.topic, `<p>${esc(w.making)}</p><p><a href="${path}">${esc(w.reload)}</a></p>`, RELOAD);
  else if (check.state === "failed") answer(200, path, check.topic, `<p>${esc(w.notMade)}</p>${again}`);
  else if (check.state === "ready") {
    answer(
      200, path, check.topic,
      `<form method="post" action="${path}">${check.questions!
        .map(
          (question, i) =>
            `<fieldset><legend>${i + 1}. ${esc(question.question)}</legend>${question.options
              .map((option, n) => `<label class="pick"><input type="radio" name="q${i}" value="${n}"><span>${esc(option)}</span></label>`)
              .join("")}</fieldset>`,
        )
        .join("")}<button>${esc(w.done)}</button></form><p class="dim">${esc(w.blank)}</p>`,
    );
  } else {
    const questions = check.questions!;
    const share = check.score! / questions.length;
    const compared = check.sure === 3 && share < 0.7 ? w.lessThanThought : check.sure === 1 && share >= 0.7 ? w.moreThanThought : share >= 0.8 ? w.knows : w.review;
    answer(
      200, path, check.topic,
      back + `<p class="big">${check.score} / ${questions.length}</p><p>${esc(w.youSaid(w.sure[check.sure - 1]!))} ${esc(compared)}</p>` +
        questions
          .map((question, i) => {
            const given = check.answers?.[i] ?? null;
            const right = given === question.right;
            return (
              `<div class="turn"><p><b>${i + 1}. ${esc(question.question)}</b></p>` +
              `<p class="${right ? "good" : "bad"}">${right ? "✓" : "✗"} ${esc(given === null ? w.noAnswer : question.options[given])}</p>` +
              (right ? "" : `<p class="good">${esc(w.right)}: ${esc(question.options[question.right])}</p>`) +
              `<p class="dim">${esc(question.why)}</p></div>`
            );
          })
          .join("") +
        `<p class="dim">${esc(w.mayErr)}</p>${again}<p><a href="${base}/ask">${esc(w.ask)}</a></p>`,
    );
  }
  return true;
};
