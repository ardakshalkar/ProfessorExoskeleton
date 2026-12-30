/**
 * The students' side in a browser (BACKLOG E49, MYC-4 and MYC-6): sign in, the
 * student's own page of each course, sign out. The page is the core's
 * `myCoursePage`, the one the professor previews. `/api/` is not theirs: it is
 * where a professor's harness sends the courses (harness.ts).
 *
 * Plain forms, and no script but on `/telegram`, where the bot's button leads
 * (MYC-4b, page-link.ts). Behind a proxy that does HTTPS: it listens on this
 * machine only, and `address` is the one students type.
 */

import { createHash } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";

import { MY_COURSE_VERSION } from "@ainar/core/src/my-course.ts";
import { myCoursePage } from "@ainar/core/src/my-course-page.ts";

import { harnessApi } from "./harness.ts";
import type { Mailer } from "./mail.ts";
import { enterFrom, openedBy } from "./page-link.ts";
import { type PageAssistant, dailyOf } from "./page-assistant.ts";
import { SESSION_DAYS, askForCode, signOut, signedIn, snapshotOf, useCode } from "./sign-in.ts";
import type { SqlPool } from "./store.ts";
import { CHANNEL } from "./telegram.ts";
import { helpPage } from "./web-help.ts";
import { type WebLang, W } from "./web-texts.ts";

export interface WebDeps {
  pool: SqlPool;
  mailer: Mailer;
  /** Where students open it: `https://my.uni.kz`. Plain http only on this machine, to try it. */
  address: string;
  say: (line: string) => void;
  now?: () => number;
  /** The token of the bot whose button opens the page: it signs who did. Without it there is no `/telegram`. */
  botToken?: string;
  /** Answers on the pages of the courses whose professor turned it on. */
  assistant?: PageAssistant | null;
}

/** The one page with a script: Telegram hands who opened it to a script and nowhere else. Our own part is allowed by its hash. */
export const HAND_OVER =
  "var d=window.Telegram&&Telegram.WebApp&&Telegram.WebApp.initData,f=document.forms[0];" +
  "if(d){f.elements.data.value=d;f.submit()}else{f.hidden=true;document.getElementById('how').hidden=false}";
const HAND_OVER_HASH = createHash("sha256").update(HAND_OVER).digest("base64");
const TELEGRAM_WEB = "https://web.telegram.org";

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSS = `:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--fg:#1c1e22;--dim:#62676f;--line:#c9cdd4;--key:#1f5fbf;--on:#fff;--bad:#a3261b;--good:#1b7a43}
@media(prefers-color-scheme:dark){:root{--bg:#141518;--card:#1e2024;--fg:#ecedf0;--dim:#a2a7b0;--line:#4a4e56;--key:#8ab4f8;--on:#10131a;--bad:#ff9b8f;--good:#7fd6a0}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;margin:0 auto;padding:10vh 16px 32px}.card{background:var(--card);border-radius:12px;padding:22px}
h1{font-size:22px;margin:0 0 10px}p{margin:0 0 14px}.dim{color:var(--dim);font-size:14px}.bad{color:var(--bad)}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);margin-bottom:14px}
input[name=code]{font-size:24px;letter-spacing:.3em}
button{width:100%;font:inherit;font-weight:600;padding:12px;border:0;border-radius:8px;background:var(--key);color:var(--on);cursor:pointer}
a{color:var(--key)}:focus-visible{outline:2px solid var(--key);outline-offset:2px}nav{text-align:right;margin-bottom:10px;font-size:14px}ul{padding-left:20px}
form+.dim{margin-top:14px}main.wide{max-width:680px;padding-top:24px}textarea{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);margin-bottom:10px;resize:vertical}
.turn{border-top:1px solid var(--line);padding:12px 0 2px}.mine{font-weight:600}.mine,.said{white-space:pre-wrap;overflow-wrap:anywhere}.good{color:var(--good)}.big{font-size:38px;font-weight:700;margin:0}
button.quiet{background:none;color:var(--dim);border:1px solid var(--line);font-weight:400;font-size:14px;padding:8px}
fieldset{border:0;padding:0;margin:0 0 18px;min-width:0}legend{font-weight:600;padding:0;margin-bottom:6px;overflow-wrap:anywhere}
.pick{display:flex;gap:10px;align-items:flex-start;font-weight:400;margin:0;padding:9px 0;border-top:1px solid var(--line);cursor:pointer}.pick input{width:auto;flex:none;margin:5px 0 0}.pick span{min-width:0;overflow-wrap:anywhere}.pick small{color:var(--dim)}
.sure{display:flex;flex-wrap:wrap;gap:8px}.sure p{flex:1 0 100%;margin:0}.sure button{flex:1 1 90px;width:auto}`;

const page = (lang: WebLang, path: string, title: string, body: string, more: { wide?: boolean; reload?: number } = {}): string =>
  `<!doctype html>\n<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<meta name="robots" content="noindex">${more.reload ? `<meta http-equiv="refresh" content="${more.reload}">` : ""}<title>${esc(title)}</title><style>${CSS}</style></head><body><main${more.wide ? ' class="wide"' : ""}>` +
  `<nav><a href="${path}?lang=${lang === "ru" ? "en" : "ru"}">${esc(W[lang].other)}</a></nav><div class="card"><h1>${esc(title)}</h1>${body}</div></main></body></html>`;

/** A form this short (`most`) is an address or six digits; anything longer is not ours. */
const formOf = async (req: IncomingMessage, most = 2_000): Promise<URLSearchParams | null> => {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > most) return null;
  }
  return new URLSearchParams(text);
};

const cookiesOf = (req: IncomingMessage): Map<string, string> =>
  new Map((req.headers.cookie ?? "").split(";").map((part) => part.trim().split("=", 2) as [string, string]));

export const webHandler = ({ pool, mailer, address, say, now = Date.now, botToken, assistant = null }: WebDeps) => {
  const home = new URL(address);
  const secure = home.protocol === "https:";
  if (!secure && !["localhost", "127.0.0.1"].includes(home.hostname)) throw new Error("students sign in over https only");
  if (home.pathname !== "/" || home.search) throw new Error("the students' address is a host of its own, with no path");
  // `__Host-` makes the browser refuse one set by a neighbouring subdomain.
  const name = (cookie: string) => (secure ? `__Host-${cookie}` : cookie);
  const cookie = (which: string, value: string, seconds: number) =>
    `${name(which)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;

  // Telegram on the web shows the page in a frame, where only such a cookie comes
  // back. Another site cannot use it: a POST must come from our own pages, and a
  // frame of any site but Telegram's is refused.
  const framed = secure ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  const telegramCookie = (value: string, seconds: number) => `${name("tg")}=${value}; Path=/; HttpOnly; ${framed}; Max-Age=${seconds}`;

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", home);
    // The professor's harness, by its key and never by a cookie.
    if (url.pathname.startsWith("/api/")) return harnessApi(pool, req, res, url.pathname, assistant);
    const cookies = cookiesOf(req);
    const asked = url.searchParams.get("lang") ?? cookies.get("lang") ?? "";
    const lang: WebLang = asked === "ru" || asked === "en" ? asked : /^(ru|kk)\b/i.test(req.headers["accept-language"] ?? "") ? "ru" : "en";
    const w = W[lang];
    const path = url.pathname;
    // At most one of the two: each way in ends the other.
    const inTelegram = cookies.get(name("tg"));
    const session = inTelegram ?? cookies.get(name("me"));
    const forTelegram = Boolean(botToken) && (path === "/telegram" || Boolean(inTelegram));
    const set: string[] = url.searchParams.has("lang") ? [`lang=${lang}; Path=/; ${inTelegram ? framed : "SameSite=Lax"}; Max-Age=31536000`] : [];

    const answer = (status: number, body: string, more: Record<string, string> = {}) => {
      res.writeHead(status, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors ${forTelegram ? TELEGRAM_WEB : "'none'"}; base-uri 'none'`,
        "x-content-type-options": "nosniff",
        // Not `no-referrer`: with it a browser sends `Origin: null` on our own forms.
        "referrer-policy": "same-origin",
        ...(secure ? { "strict-transport-security": "max-age=31536000" } : {}),
        ...(set.length ? { "set-cookie": set as any } : {}),
        ...more,
      });
      res.end(body);
    };
    const go = (path: string) => answer(303, "", { location: path });
    const emailPage = (status = 200, problem = "") =>
      answer(
        status,
        page(lang, "/sign-in", w.signIn,
          `<p>${esc(w.why)}</p>${problem ? `<p class="bad" role="alert">${esc(problem)}</p>` : ""}<form method="post" action="/sign-in"><label for="email">${esc(w.email)}</label>` +
          `<input id="email" name="email" type="email" autocomplete="email" required autofocus maxlength="254"><button>${esc(w.send)}</button></form>`),
      );
    const codePage = (status = 200, problem = "") =>
      answer(
        status,
        page(lang, "/sign-in/code", w.enterCode,
          `<p>${esc(w.sent)}</p>${problem ? `<p class="bad" role="alert">${esc(problem)}</p>` : ""}<form method="post" action="/sign-in/code"><label for="code">${esc(w.code)}</label>` +
          `<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" required autofocus maxlength="12"><button>${esc(w.enter)}</button></form>` +
          `<p class="dim" style="margin-top:14px">${esc(w.noLetter)} <a href="/sign-in">${esc(w.again)}</a></p>`),
      );

    /** The assistant's pages of a course of theirs, while it is on (web-help.ts). */
    const help = async (runId: string, rest: string, form: URLSearchParams | null) => {
      const who = session ? await signedIn(pool, session) : null;
      if (!who) return go("/");
      const my = who.courses.some((course) => course.run_id === runId) ? await snapshotOf(pool, who.email, runId) : null;
      const daily = my && my !== "none" && my.version === MY_COURSE_VERSION ? await dailyOf(pool, runId) : null;
      if (!daily || !assistant) return notFound();
      const known = await helpPage(
        {
          pool, assistant, who: { email: who.email, run_id: runId }, my: my as Exclude<typeof my, "none" | null>, lang, now: now(), daily, go,
          answer: (status, at, title, body, reload) => answer(status, page(lang, at, title, body, { wide: true, reload })),
        },
        rest, url.searchParams, form,
      );
      if (!known) return notFound();
    };
    const [, helpRun, helpRest] = /^\/course\/([A-Z0-9][A-Z0-9-]*)(\/(?:ask|check)(?:\/[a-z0-9-]+)?)$/.exec(path) ?? [];

    const notFound = () => answer(404, page(lang, "/", w.notFound, `<p><a href="/">${esc(w.myCourse)}</a></p>`));

    const browser = cookies.get(name("sign-in"));

    if (req.method === "GET" || req.method === "HEAD") {
      if (helpRun) return help(helpRun, helpRest!, null);
      const wanted = /^\/course\/([A-Z0-9][A-Z0-9-]*)$/.exec(path)?.[1];
      if (path === "/" || wanted) {
        const who = session ? await signedIn(pool, session) : null;
        if (!who && inTelegram) {
          set.push(telegramCookie("", 0));
          return answer(401, page(lang, "/", w.again12, `<p>${esc(w.reopen)}</p>`));
        }
        if (!who) return go("/sign-in");
        // From Telegram it is untied in the chat; signing out would last until the next press.
        const leave = `<p class="dim">${esc(w.youAre(who.email))}</p>` + (inTelegram ? "" : `<form method="post" action="/sign-out"><button>${esc(w.signOut)}</button></form>`);
        const several = who.courses.length > 1;
        if (!wanted && several) {
          return answer(200, page(lang, path, w.myCourses,
            `<ul>${who.courses.map((course) => `<li><a href="/course/${esc(course.run_id)}">${esc(course.title)}</a> <span class="dim">${esc(course.run_id)}</span></li>`).join("")}</ul>${leave}`));
        }
        const course = wanted ? who.courses.find((entry) => entry.run_id === wanted) : who.courses[0];
        const my = course ? await snapshotOf(pool, who.email, course.run_id) : null;
        if (!course || !my) return notFound();
        // One sent in a shape this server no longer draws waits for the next send.
        if (my === "none" || my.version !== MY_COURSE_VERSION) {
          return answer(200, page(lang, path, course.title, `<p>${esc(w.soon)}</p>${several ? `<p><a href="/">${esc(w.myCourses)}</a></p>` : ""}${leave}`));
        }
        return answer(200, myCoursePage(my, {
          lang,
          now: now(),
          ...(assistant && (await dailyOf(pool, course.run_id)) ? { help: { ask: `/course/${course.run_id}/ask`, check: `/course/${course.run_id}/check` } } : {}),
          switchTo: `${path}?lang=${lang === "ru" ? "en" : "ru"}`,
          account: { email: who.email, ...(inTelegram ? {} : { signOut: "/sign-out" }), ...(several ? { courses: "/" } : {}) },
        }));
      }
      if (path === "/telegram" && botToken) {
        return answer(
          200,
          page(lang, path, w.myCourse,
            `<form method="post" action="/telegram"><input type="hidden" name="data"><p>${esc(w.opening)}</p></form><p id="how" hidden>${esc(w.fromBot)}</p>` +
            `<noscript><p>${esc(w.fromBot)}</p></noscript><script src="https://telegram.org/js/telegram-web-app.js"></script><script>${HAND_OVER}</script>`),
          { "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src https://telegram.org/js/ 'sha256-${HAND_OVER_HASH}'; form-action 'self'; frame-ancestors ${TELEGRAM_WEB}; base-uri 'none'` },
        );
      }
      if (path === "/sign-in") return emailPage();
      if (path === "/sign-in/code") return browser ? codePage() : go("/sign-in");
      return notFound();
    }

    if (req.method !== "POST" || !(helpRun || ["/sign-in", "/sign-in/code", "/sign-out", ...(botToken ? ["/telegram"] : [])].includes(path))) return answer(405, "", { allow: "GET, HEAD" });
    // Only our own forms: another site could otherwise sign a student in as somebody else.
    if (req.headers.origin !== home.origin) return answer(403, page(lang, "/", w.notFound, `<p><a href="/">${esc(w.myCourse)}</a></p>`));
    const form = await formOf(req, path === "/telegram" ? 16_000 : helpRun ? 24_000 : undefined);
    if (!form) return answer(413, "", { connection: "close" });

    if (helpRun) return help(helpRun, helpRest!, form);
    if (path === "/telegram") {
      const person = openedBy(form.get("data") ?? "", botToken!, now());
      const made = person ? await enterFrom(pool, { channel: CHANNEL, person }) : null;
      // Whoever Telegram showed here before, it is not them now.
      set.push(telegramCookie(made ?? "", made ? 12 * 60 * 60 : 0));
      if (made) set.push(cookie("me", "", 0));
      if (made) return go("/");
      return person
        ? answer(403, page(lang, path, w.notTied, `<p>${esc(w.tieFirst)}</p>`))
        : answer(403, page(lang, path, w.again12, `<p>${esc(w.reopen)}</p>`));
    }
    if (path === "/sign-out") {
      if (session) await signOut(pool, session);
      set.push(cookie("me", "", 0), ...(inTelegram ? [telegramCookie("", 0)] : []));
      return go("/sign-in");
    }
    if (path === "/sign-in") {
      const { browser: made, letter } = await askForCode(pool, form.get("email") ?? "");
      // Not waited for: how long the answer takes would say who is on the list.
      if (letter) {
        mailer
          .send(letter.to, w.subject, w.letter(letter.code, home.host))
          // The code alone: a mail server's words often carry the address.
          .catch((error) => say(`sign-in letter not sent: ${error?.code ?? error?.name ?? "error"}`));
      }
      set.push(cookie("sign-in", made, 60 * 60));
      return go("/sign-in/code");
    }
    const made = browser ? await useCode(pool, browser, form.get("code") ?? "") : null;
    if (!made) return codePage(400, w.wrong);
    if (session) await signOut(pool, session);
    set.push(cookie("me", made, SESSION_DAYS * 24 * 60 * 60), cookie("sign-in", "", 0), ...(inTelegram ? [telegramCookie("", 0)] : []));
    return go("/");
  };

  return (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch((error) => {
      say(`web: ${error?.code ?? ""} ${error?.name ?? "error"} at ${(req.url ?? "").split("?")[0]}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end("Something went wrong. Please try again.");
    });
  };
};

/** Listening on this machine; the proxy in front does HTTPS. */
export const startWeb = (deps: WebDeps, port: number): Promise<Server> => {
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, webHandler(deps));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
};
