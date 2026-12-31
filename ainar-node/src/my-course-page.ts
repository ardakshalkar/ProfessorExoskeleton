/**
 * A student's page, drawn from their snapshot (BACKLOG E49, MYC-2 and MYC-6).
 *
 * It is handed a `MyCourse` and nothing else, so what a student may see is
 * decided in `my-course.ts` and this file can only arrange it. The professor's
 * preview and the student's own page are this same document.
 *
 * No script: the four parts are one document, and the address (`#work`) picks
 * the one on screen. It works in a sandboxed frame, with JavaScript off, and
 * under a policy that allows none. Made for a phone first.
 */

import { type MyBlock, type MyCourse, type MyMeeting, type MyWork, myCourseAt } from "./my-course.ts";

export type Lang = "en" | "ru";

const WORDS = {
  en: {
    locale: "en-GB",
    home: "Home", work: "My work", marks: "My marks", course: "Course",
    preview: "Preview: this is what the student sees. Nothing has been sent.",
    week: (n: number, of: number) => `Week ${n} of ${of}`,
    before: (day: string) => `The course starts on ${day}.`,
    after: "The course has ended.",
    soFar: "Your marks so far",
    noMarks: "No marks yet.",
    covers: (share: string) => `Counts the ${share} of the course graded so far. It is not a final grade.`,
    final: "All of the course is graded.",
    earned: (score: string, points: string) => `${score} of ${points} points earned so far`,
    next: "Coming up", nothingNext: "Nothing is due.",
    missing: "Missed or not handed in",
    missingNote: "If one of these is wrong, tell your professor.",
    thisWeek: "This week", noTopic: "The topic is not published yet.",
    due: (when: string) => `due ${when}`, on: (when: string) => when, noDate: "no date yet",
    ofCourse: (share: string) => `${share} of the course`,
    late: "handed in late",
    states: {
      to_do: "To do", not_submitted: "Not handed in", not_recorded: "Not recorded yet", submitted: "Handed in",
      being_graded: "Being graded", graded: "Graded", not_counted: "Not counted",
    },
    upcoming: "Coming up", nothingRecorded: "Nothing recorded",
    curve: (raw: string, max: string) => `${raw} of ${max} before the class curve`,
    about: "What it asks for", parts: "Marks by part",
    feedback: "Feedback", nextStep: "Next step", why: "Ask why",
    telegram: "Open this page from Telegram",
    help: "Study help", helpNote: "Ask about your marks and deadlines, or about a topic.",
    ask: "Ask the assistant", check: "Check yourself",
    other: "Other work", notGraded: "nothing graded yet",
    minutes: (n: number) => `${n} min`, prepare: "Before class",
    asOf: (when: string) => `As of ${when}`,
    courses: "My courses", signOut: "Sign out",
    switchTo: "Русский",
  },
  ru: {
    locale: "ru-RU",
    home: "Главная", work: "Мои работы", marks: "Мои оценки", course: "Курс",
    preview: "Предпросмотр: так это видит студент. Ничего не отправлено.",
    week: (n: number, of: number) => `Неделя ${n} из ${of}`,
    before: (day: string) => `Курс начинается ${day}.`,
    after: "Курс завершён.",
    soFar: "Ваш результат на сегодня",
    noMarks: "Оценок пока нет.",
    covers: (share: string) => `Учтена уже оценённая часть курса: ${share}. Это не итоговая оценка.`,
    final: "Весь курс оценён.",
    earned: (score: string, points: string) => `набрано ${score} из ${points} баллов`,
    next: "Ближайшее", nothingNext: "Ничего сдавать не нужно.",
    missing: "Пропущено или не сдано",
    missingNote: "Если здесь ошибка, сообщите преподавателю.",
    thisWeek: "На этой неделе", noTopic: "Тема пока не опубликована.",
    due: (when: string) => `срок: ${when}`, on: (when: string) => when, noDate: "дата не назначена",
    ofCourse: (share: string) => `${share} курса`,
    late: "сдано с опозданием",
    states: {
      to_do: "Нужно сделать", not_submitted: "Не сдано", not_recorded: "Пока не внесено", submitted: "Сдано",
      being_graded: "Проверяется", graded: "Оценено", not_counted: "Не учитывается",
    },
    upcoming: "Предстоит", nothingRecorded: "Нет записи",
    curve: (raw: string, max: string) => `${raw} из ${max} до пересчёта по группе`,
    about: "Что нужно сделать", parts: "Баллы по частям",
    feedback: "Отзыв", nextStep: "Что делать дальше", why: "Спросить, почему",
    telegram: "Открывать эту страницу из Telegram",
    help: "Помощь в учёбе", helpNote: "Спросите об оценках, сроках или о теме курса.",
    ask: "Спросить ассистента", check: "Проверить себя",
    other: "Другие работы", notGraded: "пока ничего не оценено",
    minutes: (n: number) => `${n} мин`, prepare: "До занятия",
    asOf: (when: string) => `По состоянию на ${when}`,
    courses: "Мои курсы", signOut: "Выйти",
    switchTo: "English",
  },
} as const;
type Words = (typeof WORDS)[Lang];

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What one language needs to say a number, a share or a moment. */
const speaker = (course: MyCourse["course"], lang: Lang) => {
  const w: Words = WORDS[lang];
  const zone = course.timezone;
  const say = (options: Intl.DateTimeFormatOptions, timeZone = zone) => new Intl.DateTimeFormat(w.locale, { ...options, timeZone });
  const moment = say({ weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const plain = say({ day: "numeric", month: "short" }, "UTC");
  const number = new Intl.NumberFormat(w.locale, { maximumFractionDigits: 2 });
  const share = new Intl.NumberFormat(w.locale, { style: "percent", maximumFractionDigits: 1 });
  return {
    w,
    at: (stamp: string) => moment.format(new Date(stamp)),
    /** A date with no time in it: already local, so no zone is applied. */
    day: (day: string) => plain.format(new Date(`${day}T00:00:00Z`)),
    n: (value: number) => number.format(value),
    share: (value: number) => share.format(value),
    stateOf: (work: MyWork): string =>
      work.state === "to_do" && work.in_class ? w.upcoming
      : work.state === "not_submitted" && work.in_class !== false ? w.nothingRecorded
      : w.states[work.state],
  };
};
type Speaker = ReturnType<typeof speaker>;

const when = (work: MyWork, s: Speaker): string =>
  !work.due_at ? s.w.noDate : work.in_class ? s.w.on(s.at(work.due_at)) : s.w.due(s.at(work.due_at));

const mark = (work: MyWork, s: Speaker): string =>
  work.score === null ? "" : `${s.n(work.score)} / ${s.n(work.maximum)}`;

const link = (title: string, url: string | null): string =>
  url && /^https?:\/\//i.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title)}</a>` : esc(title);

const row = (work: MyWork, s: Speaker): string =>
  `<li><div><b>${esc(work.title)}</b><small>${esc(when(work, s))}${work.weight ? ` · ${esc(s.w.ofCourse(s.share(work.weight)))}` : ""}</small></div>` +
  `<span class="tag ${work.state}">${esc(mark(work, s) || s.stateOf(work))}</span></li>`;

const meetingLine = (meeting: MyMeeting, s: Speaker): string =>
  `<li><div><b>${esc(meeting.title)}</b><small>` +
  esc([meeting.scheduled_at ? s.at(meeting.scheduled_at) : s.w.noDate, meeting.duration_minutes ? s.w.minutes(meeting.duration_minutes) : "", meeting.location ?? ""].filter(Boolean).join(" · ")) +
  "</small>" +
  (meeting.preparation ? `<small>${esc(s.w.prepare)}: ${esc(meeting.preparation)}</small>` : "") +
  (meeting.materials.length ? `<small>${meeting.materials.map((entry) => link(entry.title, entry.url)).join(" · ")}</small>` : "") +
  "</div></li>";

const weekBody = (week: MyCourse["weeks"][number], s: Speaker): string =>
  (week.topics.length
    ? week.topics.map((topic) => `<p><b>${esc(topic.title)}</b>${topic.description ? `<br>${esc(topic.description)}` : ""}</p>`).join("")
    : `<p class="dim">${esc(s.w.noTopic)}</p>`) +
  (week.meetings.length ? `<ul>${week.meetings.map((meeting) => meetingLine(meeting, s)).join("")}</ul>` : "");

const homePart = (my: MyCourse, s: Speaker, now: number, help?: PageOptions["help"]): string => {
  const byId = new Map(my.work.map((work) => [work.assessment_id, work]));
  const list = (ids: string[]): string => `<ul>${ids.map((id) => row(byId.get(id)!, s)).join("")}</ul>`;
  const week = my.weeks.find((entry) => entry.week === my.current_week);
  const { marks } = my;
  const started = now >= Date.parse(`${my.course.start_date}T00:00:00Z`);
  return (
    `<div class="card total"><h2>${esc(s.w.soFar)}</h2>` +
    (marks.percent_so_far === null
      ? `<p>${esc(s.w.noMarks)}</p>`
      : `<p class="big">${esc(s.share(marks.percent_so_far / 100))}</p><p class="dim">${esc(marks.complete ? s.w.final : s.w.covers(s.share(marks.weight_graded)))}</p>`) +
    `<p class="dim">${esc(s.w.asOf(s.at(my.made_at)))}</p></div>` +
    (help
      ? `<div class="card"><h2>${esc(s.w.help)}</h2><p class="dim">${esc(s.w.helpNote)}</p><p class="two"><a class="go" href="${esc(help.ask)}">${esc(s.w.ask)}</a><a class="go" href="${esc(help.check)}">${esc(s.w.check)}</a></p></div>`
      : "") +
    `<div class="card"><h2>${esc(s.w.next)}</h2>${my.next.length ? list(my.next.slice(0, 4)) : `<p class="dim">${esc(s.w.nothingNext)}</p>`}</div>` +
    (my.missing.length ? `<div class="card"><h2>${esc(s.w.missing)}</h2>${list(my.missing)}<p class="dim">${esc(s.w.missingNote)}</p></div>` : "") +
    `<div class="card"><h2>${esc(s.w.thisWeek)}</h2>` +
    (week ? weekBody(week, s) : `<p class="dim">${esc(started ? s.w.after : s.w.before(s.day(my.course.start_date)))}</p>`) +
    "</div>"
  );
};

const workPart = (my: MyCourse, s: Speaker): string =>
  my.work
    .map(
      (work) =>
        `<div class="card work"><ul>${row(work, s)}</ul>` +
        (work.state === "graded" || work.late
          ? `<p class="dim">${esc([work.state === "graded" ? s.w.states.graded : "", work.late ? s.w.late : ""].filter(Boolean).join(" · "))}</p>`
          : "") +
        (work.description ? `<details><summary>${esc(s.w.about)}</summary><p class="pre">${esc(work.description)}</p></details>` : "") +
        "</div>",
    )
    .join("");

const marksPart = (my: MyCourse, s: Speaker, help?: PageOptions["help"]): string => {
  const { blocks } = my.marks;
  const known = new Set(blocks.map((block) => block.id));
  const line = (work: MyWork): string =>
    `<li><div><b>${esc(work.title)}</b>${work.weight ? `<small>${esc(s.w.ofCourse(s.share(work.weight)))}</small>` : ""}` +
    (work.before_curve !== null ? `<small>${esc(s.w.curve(s.n(work.before_curve), s.n(work.maximum)))}</small>` : "") +
    (work.parts.length > 1
      ? `<details><summary>${esc(s.w.parts)}</summary><ul class="parts">${work.parts
          .map((part) => `<li><div>${esc(part.title)}</div><span>${esc(s.n(part.score))} / ${esc(s.n(part.maximum))}</span></li>`)
          .join("")}</ul></details>`
      : "") +
    (work.feedback
      ? `<details><summary>${esc(s.w.feedback)}</summary>${work.feedback.points
          .map((point) => `<p class="pre"><b>${esc(point.part)}</b>${point.location ? ` (${esc(point.location)})` : ""}: ${esc(point.text)}</p>`)
          .join("")}<p class="pre"><b>${esc(s.w.nextStep)}:</b> ${esc(work.feedback.next_step)}</p></details>`
      : "") +
    (help && work.state === "graded" && work.score !== null && work.score < work.maximum
      ? `<small><a href="${esc(help.ask)}?about=${encodeURIComponent(work.assessment_id)}">${esc(s.w.why)}</a></small>`
      : "") +
    `</div><span class="tag ${work.state}">${esc(mark(work, s) || s.stateOf(work))}</span></li>`;
  const block = (entry: MyBlock): string => {
    const inside = my.work.filter((work) => work.block === entry.id);
    const percent = entry.percent_so_far;
    return (
      `<div class="card${entry.parent ? " inner" : ""}"><h2>${esc(entry.title)} <span class="dim">${esc(s.w.ofCourse(s.share(entry.weight)))}</span></h2>` +
      (percent === null
        ? `<p class="dim">${esc(s.w.notGraded)}</p>`
        : `<p><b>${esc(s.share(percent / 100))}</b>${
            entry.score !== null && entry.points !== null ? ` <span class="dim">${esc(s.w.earned(s.n(entry.score), s.n(entry.points)))}</span>` : ""
          }</p><div class="bar"><i style="width:${Math.max(0, Math.min(100, percent))}%"></i></div>`) +
      (inside.length ? `<ul>${inside.map(line).join("")}</ul>` : "") +
      "</div>"
    );
  };
  const rest = my.work.filter((work) => !work.block || !known.has(work.block));
  return (
    blocks.map(block).join("") +
    (rest.length ? `<div class="card">${blocks.length ? `<h2>${esc(s.w.other)}</h2>` : ""}<ul>${rest.map(line).join("")}</ul></div>` : "")
  );
};

const coursePart = (my: MyCourse, s: Speaker): string =>
  my.weeks
    .map(
      (week) =>
        `<details class="card"${week.week === my.current_week ? " open" : ""}><summary><b>${week.week}.</b> ` +
        `${esc(week.topics.map((topic) => topic.title).join("; ") || s.w.noTopic)} <span class="dim">${esc(s.day(week.starts_on))} – ${esc(s.day(week.ends_on))}</span></summary>` +
        `${weekBody(week, s)}</details>`,
    )
    .join("");

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--fg:#1c1e22;--dim:#62676f;--line:#e2e4e8;--key:#1f5fbf;--good:#1b7a43;--goodbg:#e4f4ea;--warn:#9a4b00;--warnbg:#fdeedc;--calm:#eceef2}
@media(prefers-color-scheme:dark){:root{--bg:#141518;--card:#1e2024;--fg:#ecedf0;--dim:#a2a7b0;--line:#33363c;--key:#8ab4f8;--good:#7fd6a0;--goodbg:#1b3626;--warn:#f3b679;--warnbg:#3d2a16;--calm:#2b2e34}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
.note{background:var(--warnbg);color:var(--warn);padding:8px 16px;font-size:14px;text-align:center}
header,main,footer{max-width:680px;margin:0 auto;padding:0 16px}
header{padding-top:18px;display:flex;justify-content:space-between;gap:12px}
h1{font-size:21px;margin:0}h2{font-size:16px;margin:0 0 8px}
.dim,small,footer{color:var(--dim);font-weight:400}small{display:block;font-size:14px;overflow-wrap:anywhere}
nav{position:sticky;top:0;z-index:1;background:var(--bg);border-bottom:1px solid var(--line);margin:12px 0}
nav div{max-width:680px;margin:0 auto;display:flex;padding:0 8px}
nav a{flex:1;text-align:center;padding:12px 4px;color:var(--dim);text-decoration:none;font-size:15px;border-bottom:3px solid transparent}
a{color:var(--key)}a:focus-visible,summary:focus-visible{outline:2px solid var(--key);outline-offset:2px}
section{display:none;scroll-margin-top:200px}section:target,body:not(:has(section:target)) #home{display:block}
body:has(#home:target) nav a[href="#home"],body:not(:has(section:target)) nav a[href="#home"],body:has(#work:target) nav a[href="#work"],body:has(#marks:target) nav a[href="#marks"],body:has(#course:target) nav a[href="#course"]{color:var(--key);border-color:var(--key);font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:0 0 12px}
.card.inner{margin-left:16px}.card p{margin:0 0 6px}.card p:last-child{margin-bottom:0}
.two{display:flex;flex-wrap:wrap;gap:8px}.go{flex:1 1 140px;text-align:center;padding:10px;border:1px solid var(--key);border-radius:8px;text-decoration:none}
.big{font-size:38px;font-weight:700;line-height:1.1}
ul{list-style:none;margin:0;padding:0}li{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:9px 0;border-top:1px solid var(--line)}
ul>li:first-child{border-top:0}li>div{min-width:0}li b{font-weight:600;overflow-wrap:anywhere}.work ul>li{padding-top:0}
.tag{flex:none;background:var(--calm);border-radius:8px;padding:3px 9px;font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
.tag.graded{background:var(--goodbg);color:var(--good);font-weight:600}.tag.not_submitted{background:var(--warnbg);color:var(--warn)}
.bar{height:6px;border-radius:3px;background:var(--calm);overflow:hidden;margin:6px 0 8px}.bar i{display:block;height:100%;background:var(--key)}
summary{cursor:pointer;padding:4px 0}details.card>summary{padding:0}details[open].card>summary{margin-bottom:10px}
li details{font-size:14px;color:var(--dim)}.parts li{padding:5px 0}.parts span{white-space:nowrap}
.pre{white-space:pre-wrap;overflow-wrap:anywhere}footer{font-size:13px;padding-bottom:28px}
footer form{margin-top:10px;overflow-wrap:anywhere}footer button{font:inherit;padding:8px 14px;margin-left:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg);cursor:pointer}
`;

export interface PageOptions {
  lang?: Lang;
  /** The professor's banner on it. */
  preview?: boolean;
  /** The address of the same page in the other language. */
  switchTo?: string;
  /** When it is being read; when it was made, if not given. */
  now?: number;
  /** On the students' site: who is signed in, where the sign-out form goes if there is one, and the list of courses when there are several. */
  account?: { email: string; signOut?: string; courses?: string; /** Where a browser ties their Telegram to this page. */ telegram?: string };
  /** On the students' site, when the professor turned the assistant on: where to ask it, and where to check oneself. */
  help?: { ask: string; check: string };
}

/** The whole document. */
export const myCoursePage = (made: MyCourse, options: PageOptions = {}): string => {
  const now = options.now ?? Date.parse(made.made_at);
  const my = myCourseAt(made, now);
  const { account } = options;
  const lang = options.lang ?? "en";
  const s = speaker(my.course, lang);
  const { w } = s;
  const parts: [string, string, string][] = [
    ["home", w.home, homePart(my, s, now, options.help)],
    ["work", w.work, workPart(my, s)],
    ["marks", w.marks, marksPart(my, s, options.help)],
    ["course", w.course, coursePart(my, s)],
  ];
  return (
    `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex"><meta name="referrer" content="same-origin"><title>${esc(my.course.title)}</title><style>${CSS}</style></head><body>` +
    (options.preview ? `<div class="note" role="note">${esc(w.preview)} ${esc(my.student_id)}</div>` : "") +
    `<header><div><h1>${esc(my.course.title)}</h1><span class="dim">${esc(
      [my.course.term, my.current_week ? w.week(my.current_week, my.weeks.length) : ""].filter(Boolean).join(" · "),
    )}</span>${account?.courses ? `<br><a href="${esc(account.courses)}">${esc(w.courses)}</a>` : ""}</div>${options.switchTo ? `<a href="${esc(options.switchTo)}">${esc(w.switchTo)}</a>` : ""}</header>` +
    `<nav><div>${parts.map(([id, name]) => `<a href="#${id}">${esc(name)}</a>`).join("")}</div></nav>` +
    `<main>${parts.map(([id, name, body]) => `<section id="${id}" aria-label="${esc(name)}">${body}</section>`).join("")}</main>` +
    `<footer>${esc([my.course.instructors.join(", "), w.asOf(s.at(my.made_at))].filter(Boolean).join(" · "))}` +
    (account?.telegram ? `<p><a href="${esc(account.telegram)}">${esc(w.telegram)}</a></p>` : "") +
    (account?.signOut
      ? `<form method="post" action="${esc(account.signOut)}">${esc(account.email)} <button>${esc(w.signOut)}</button></form>`
      : account ? `<p>${esc(account.email)}</p>` : "") +
    "</footer></body></html>"
  );
};

/** The same, for a terminal: enough to read a student's standing without a browser. */
export const myCourseText = (my: MyCourse, lang: Lang = "en"): string => {
  const s = speaker(my.course, lang);
  const { marks } = my;
  return [
    `${my.student_id} · ${my.course.title}${my.current_week ? ` · ${s.w.week(my.current_week, my.weeks.length)}` : ""}`,
    `  ${s.w.soFar}: ${marks.percent_so_far === null ? s.w.noMarks : `${s.share(marks.percent_so_far / 100)}. ${marks.complete ? s.w.final : s.w.covers(s.share(marks.weight_graded))}`}`,
    ...my.work.map((work) => `  ${(mark(work, s) || s.stateOf(work)).padEnd(18)} ${work.title} (${when(work, s)})`),
  ].join("\n");
};
