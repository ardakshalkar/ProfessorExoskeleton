/**
 * The students' side in a browser (BACKLOG E49, MYC-4 and MYC-6): sign in, the
 * student's own page of each course, sign out. The page is the core's
 * `myCoursePage`, the one the professor previews. `/api/` is not theirs: it is
 * where a professor's harness sends the courses (harness.ts).
 *
 * They sign in with Google (google.ts). Plain forms, and no script but on
 * `/telegram`, where the bot's button leads (MYC-4b, page-link.ts). Behind a proxy that does HTTPS: it listens on this
 * machine only, and `address` is the one students type.
 */

import { createHash } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";

import { MY_COURSE_VERSION } from "@ainar/core/src/my-course.ts";
import { myCoursePage } from "@ainar/core/src/my-course-page.ts";

import { harnessApi } from "./harness.ts";
import { type GoogleSignIn, newTrip } from "./google.ts";
import { enterFrom, openedBy, tieWord } from "./page-link.ts";
import { type PageAssistant, dailyOf } from "./page-assistant.ts";
import { SESSION_DAYS, enter, signOut, signedIn, snapshotOf } from "./sign-in.ts";
import type { SqlPool } from "./store.ts";
import { CHANNEL } from "./telegram.ts";
import { helpPage } from "./web-help.ts";
import { type WebLang, W } from "./web-texts.ts";

export interface WebDeps {
  pool: SqlPool;
  google: GoogleSignIn;
  /** Where students open it: `https://my.uni.kz`. Plain http only on this machine, to try it. */
  address: string;
  say: (line: string) => void;
  now?: () => number;
  /** The token of the bot whose button opens the page: it signs who did. Without it there is no `/telegram`. */
  botToken?: string;
  /** That bot's name, for the links that lead to it. */
  botName?: string;
  /** Answers on the pages of the courses whose professor turned it on. */
  assistant?: PageAssistant | null;
}

/** One of the two pages with a script: Telegram hands who opened it to a script and nowhere else. Our own part is allowed by its hash. */
export const HAND_OVER =
  "var d=window.Telegram&&Telegram.WebApp&&Telegram.WebApp.initData,f=document.forms[0];" +
  "if(d){f.elements.data.value=d;f.submit()}else{f.hidden=true;document.getElementById('how').hidden=false}";
/** The other: Google refuses to open inside Telegram's own window, so the link asks Telegram for the real browser. */
export const OUTSIDE =
  "var a=document.getElementById('out'),t=window.Telegram&&Telegram.WebApp;" +
  "a.addEventListener('click',function(e){if(t&&t.initData&&t.openLink){e.preventDefault();t.openLink(a.href)}})";
const scripted = (script: string): string =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src https://telegram.org/js/ 'sha256-${createHash("sha256").update(script).digest("base64")}'; form-action 'self'; frame-ancestors ${TELEGRAM_WEB}; base-uri 'none'`;
const scripts = (script: string): string => `<script src="https://telegram.org/js/telegram-web-app.js"></script><script>${script}</script>`;
const TELEGRAM_WEB = "https://web.telegram.org";

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSS = `:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--fg:#1c1e22;--dim:#62676f;--line:#c9cdd4;--key:#1f5fbf;--on:#fff;--bad:#a3261b;--good:#1b7a43}
@media(prefers-color-scheme:dark){:root{--bg:#141518;--card:#1e2024;--fg:#ecedf0;--dim:#a2a7b0;--line:#4a4e56;--key:#8ab4f8;--on:#10131a;--bad:#ff9b8f;--good:#7fd6a0}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;margin:0 auto;padding:10vh 16px 32px}.card{background:var(--card);border-radius:12px;padding:22px}
h1{font-size:22px;margin:0 0 10px}p{margin:0 0 14px}.dim{color:var(--dim);font-size:14px}.bad{color:var(--bad)}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);margin-bottom:14px}
button,a.button{display:block;text-align:center;text-decoration:none;width:100%;font:inherit;font-weight:600;padding:12px;border:0;border-radius:8px;background:var(--key);color:var(--on);cursor:pointer}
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

/** A form longer than `most` is not ours. */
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

export const webHandler = ({ pool, google, address, say, now = Date.now, botToken, botName, assistant = null }: WebDeps) => {
  const home = new URL(address);
  const secure = home.protocol === "https:";
  if (!secure && !["localhost", "127.0.0.1"].includes(home.hostname)) throw new Error("students sign in over https only");
  if (home.pathname !== "/" || home.search) throw new Error("the students' address is a host of its own, with no path");
  // `__Host-` makes the browser refuse one set by a neighbouring subdomain.
  const name = (cookie: string) => (secure ? `__Host-${cookie}` : cookie);
  const cookie = (which: string, value: string, seconds: number) =>
    `${name(which)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;

  const back = new URL("/sign-in/google/done", home).href;
  const bot = botToken && botName ? `https://t.me/${botName}` : null;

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
    const signInPage = (status = 200, problem = "") =>
      answer(
        status,
        page(lang, "/sign-in", w.signIn,
          `<p>${esc(w.why)}</p>${problem ? `<p class="bad" role="alert">${esc(problem)}</p>` : ""}<p><a class="button" href="/sign-in/google">${esc(w.google)}</a></p>` +
          (bot ? `<p class="dim"><a href="${bot}?start=page">${esc(w.orBot)}</a></p>` : "")),
      );

    /** Back from Google. Only the browser that left may come back: it still has what it left with. */
    const comeBack = async (said: URLSearchParams) => {
      const [state, nonce, verifier, then] = (cookies.get(name("google")) ?? "").split(".");
      set.push(cookie("google", "", 0));
      const code = said.get("code");
      if (!code || !state || !nonce || !verifier || said.get("state") !== state) return signInPage(400, w.stopped);
      let email: string | null;
      try {
        email = await google.address(code, { state, nonce, verifier }, back, now());
      } catch (error) {
        say(`sign-in: ${(error as Error).name}`);
        return signInPage(502, w.googleAway);
      }
      const made = email ? await enter(pool, email) : null;
      if (!made) {
        // It is their own address, as Google says, so telling them is telling nobody else.
        const again = then ? "/sign-in/google?tie" : "/sign-in/google";
        return answer(403, page(lang, "/sign-in", w.notListed, `<p>${esc(email ? w.notListedWhy(email) : w.notVerified)}</p><p><a class="button" href="${again}">${esc(w.another)}</a></p>`));
      }
      const old = cookies.get(name("me"));
      if (old) await signOut(pool, old);
      set.push(cookie("me", made, SESSION_DAYS * 24 * 60 * 60), ...(inTelegram ? [telegramCookie("", 0)] : []));
      return go(then && bot ? "/connect" : "/");
    };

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
          account: { email: who.email, ...(inTelegram ? {} : { signOut: "/sign-out", ...(bot ? { telegram: "/connect" } : {}) }), ...(several ? { courses: "/" } : {}) },
        }));
      }
      if (path === "/telegram" && botToken) {
        return answer(
          200,
          page(lang, path, w.myCourse,
            `<form method="post" action="/telegram"><input type="hidden" name="data"><p>${esc(w.opening)}</p></form><p id="how" hidden>${esc(w.fromBot)}</p>` +
            `<noscript><p>${esc(w.fromBot)}</p></noscript>${scripts(HAND_OVER)}`),
          { "content-security-policy": scripted(HAND_OVER) },
        );
      }
      if (path === "/sign-in") return signInPage();
      // A link and not a form: a browser would hold a form's way to Google against our own policy.
      if (path === "/sign-in/google") {
        const trip = newTrip();
        set.push(cookie("google", [trip.state, trip.nonce, trip.verifier, url.searchParams.has("tie") ? "tie" : ""].join("."), 10 * 60));
        return go(google.page(trip, back));
      }
      if (path === "/sign-in/google/done") return comeBack(url.searchParams);
      if (path === "/connect" && bot) {
        // In a browser of their own: what a messenger opened cannot tie another one.
        const me = cookies.get(name("me"));
        const who = me ? await signedIn(pool, me) : null;
        if (!who) return go("/sign-in/google?tie");
        return answer(200, page(lang, path, w.tie, `<p>${esc(w.tieWhy(who.email))}</p><p><a class="button" href="${bot}?start=${await tieWord(pool, who.email)}">${esc(w.tieGo)}</a></p><p class="dim"><a href="/sign-in/google?tie">${esc(w.another)}</a></p><p class="dim"><a href="/">${esc(w.tieBack)}</a></p>`));
      }
      return notFound();
    }

    if (req.method !== "POST" || !(helpRun || ["/sign-out", ...(botToken ? ["/telegram"] : [])].includes(path))) return answer(405, "", { allow: "GET, HEAD" });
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
        ? answer(
            403,
            page(lang, path, w.notTied,
              `<p>${esc(w.tieFirst)}</p><p><a class="button" id="out" target="_blank" href="${new URL("/connect", home).href}">${esc(w.google)}</a></p><p class="dim">${esc(w.tieElse(`${home.host}/connect`))}</p>${scripts(OUTSIDE)}`),
            { "content-security-policy": scripted(OUTSIDE) },
          )
        : answer(403, page(lang, path, w.again12, `<p>${esc(w.reopen)}</p>`));
    }
    if (session) await signOut(pool, session);
    set.push(cookie("me", "", 0), ...(inTelegram ? [telegramCookie("", 0)] : []));
    return go("/sign-in");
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
