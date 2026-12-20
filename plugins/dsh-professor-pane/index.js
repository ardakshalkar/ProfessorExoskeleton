/**
 * The host half of the professor's visualization pane.
 *
 * It registers one prefix route and nothing else. Everything the pane draws
 * comes back through `/professor-pane/...`, and nearly everything behind that
 * route is a read: `callTool` from `dsh-ainar-course-model`, which is read-only
 * by construction, plus the preference and record files, read with
 * `readFileSync`.
 *
 * Four exceptions, and each one's own header argues for itself:
 *
 * * `/api/publish` spawns `ainar publish`. It publishes what the professor has
 *   accepted and names every record still marked `approval: draft` as left
 *   out; it accepts nothing on anybody's behalf. See `runPublish`.
 * * `/api/preferences` writes a preference layer. A preference is how the
 *   professor wants the skills to behave, not a claim about a student, so there
 *   is nothing in it for `approve` to gate.
 * * `/api/canvas/selection` writes `extensions.lms.canvas_sections` on the run
 *   record — which Canvas section feeds which subgroup. A fact about the
 *   professor's own LMS that no skill drafts and no agent can propose, and
 *   therefore one with no drafted half for `approve` to promote.
 * * `/api/canvas/catalogue` is the only outbound request in this plugin: two
 *   read-only Canvas endpoints, POST so that no link, prefetch or refresh can
 *   spend the professor's token.
 *
 * What is still true, and is the line worth keeping: **nothing here can accept
 * a draft, and nothing here can push a grade.** Accepting a record is changing
 * `approval: draft` in the file it lives in — or, for a grade, recording the
 * decision beside the AI suggestion — and the professor does that, not a route.
 *
 * Why HTTP rather than a service the browser half calls: four of the views this
 * pane switches between are already written. `dsh-ainar-course-model` ships
 * four widget documents — `course-outline`, `class-progress`, `gradebook`,
 * `action-inbox` — assembled from `widget-assets/`, and DSH renders none of
 * them. They are, in that plugin's own words, "inert, not broken".
 *
 * Not because DSH cannot render a tool's own view. It can: `dsh-client-ui-tool`
 * exposes a `tool.call.toolview` slot where the package owning a tool registers
 * a view for it by wire name. What DSH has no place for is the *metadata* —
 * `presentationMeta` is the MCP-app contract, and the render intents a tool may
 * return are a closed set (`generic`, `terminal`, `diff`, `search`, `read`,
 * `web`), none of which carries a document.
 *
 * So the native route exists and is the wrong shape for what we have. It wants
 * a component in the client runtime; we have four hundred lines of view code
 * already written against a plain HTML document, which the MCP hosts still
 * read. Serving each one as a document at a URL and pointing an iframe at it
 * keeps that copy the only one — the alternative is a second, in React, that a
 * professor would eventually see disagree with itself.
 *
 * This file is the plugin: `inject`, and `apply`, which registers the route and
 * holds dsh's services for it. The route table is `server/router.js`; the routes
 * are `server/routes/<area>.js`; what each assembles lives in `server/`, one
 * module per concern; the processes the write routes spawn are in
 * `server/actions.js`.
 *
 * RELOADING THE SERVER WITHOUT RESTARTING DSH
 * -------------------------------------------
 * dsh imports this file once. Node caches every module it imports by URL, so an
 * edit under `server/` used to need the whole harness restarted. Instead the
 * router is imported by URL with a generation number on it —
 * `server/router.js?pane-gen=3` — and a resolve hook (`module.registerHooks`)
 * hands that number down to everything it imports, ours and `@ainar/core`'s
 * TypeScript alike, but nothing under `node_modules`. A new number is therefore a
 * fresh copy of the whole graph. A watch on `server/` and on the core's `src/`
 * bumps the number on a save and imports the new graph at once, and the first
 * page's reads are made ahead in it (server/prewarm.js), as they are at start.
 *
 * What a reload costs: the module-level caches under `server/` start empty
 * (they are caches — stores, revision hashes, a pending Google sign-in), and
 * each generation stays in memory, which is a development tool's price. If the
 * new graph does not load — a syntax error mid-edit — the old one keeps
 * answering and the error is logged; the next save tries again.
 * `PROFESSOR_PANE_RELOAD=0` turns all of it off and imports the router once.
 */

import { statSync, watch } from "node:fs";
import * as nodeModule from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The prefix is fixed for the life of the process, whatever generation of
// routes answers under it.
import { BASE } from "./server/http.js";
// Generation 0, imported as everything was before reloading existed, so the
// first request is answered synchronously like every other.
import * as firstRouter from "./server/router.js";
import { createScheduler, TICK_MS } from "./server/scheduler.js";
import { startTelegram } from "./server/telegram/poller.js";
import { createWords, rootFromRegistry } from "./server/words.js";
import { workspaceRootFor } from "@ainar/core/src/workspace.ts";
import { runOwn, runScans } from "./server/actions.js";
import { noteCommit } from "./server/assistant.js";
import { aroundOwn, createCourseGit, trackTurns, turnRunningIn } from "./server/course-git.js";

export const name = "professor-pane";

/**
 * The route registry, and the workspace registry.
 *
 * `workspaceRegistry` is how a request naming a session turns into a directory
 * on disk WITHOUT a path ever crossing from the browser: the pane sends the
 * session id it already has, and this side asks dsh which workspace accounts
 * for it. A `workspace=<path>` parameter would have been fewer lines and a
 * standing invitation to read any directory on the machine by crafting one
 * request — the routes here open YAML and print it, so the parameter would be
 * the read primitive. A session id resolves only to a folder the professor
 * registered in the sidebar, and to nothing else.
 */
export const inject = ["webServer", "workspaceRegistry"];

const ROUTER = new URL("./server/router.js", import.meta.url);
const GEN = "pane-gen";
const RELOAD = process.env.PROFESSOR_PANE_RELOAD !== "0" && typeof nodeModule.registerHooks === "function";

/** Once per process: carry `?pane-gen=N` from a parent module to what it imports. */
let hooked = false;
const hookGenerations = () => {
  if (hooked) return;
  hooked = true;
  nodeModule.registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      const parent = context.parentURL;
      if (!parent || !parent.includes(`${GEN}=`)) return resolved;
      if (!resolved.url.startsWith("file:") || resolved.url.includes("/node_modules/")) return resolved;
      const generation = new URL(parent).searchParams.get(GEN);
      const url = new URL(resolved.url);
      url.searchParams.set(GEN, generation);
      return { ...resolved, url: url.href };
    },
  });
};

/**
 * The router, as the current generation of files makes it. Without reloading,
 * generation 0 for the life of the process.
 *
 * `now()` is the router when it is up to date, so a request is handled
 * synchronously — a route attaches its body listeners in the same turn, as it
 * always has. Only the first request after a save waits, for `latest()`; a
 * real request stream holds its body until a listener is attached.
 */
const routerSource = (logger, onLoad = () => {}) => {
  // To dsh's log and to the terminal the harness runs in, where whoever saved
  // the file is looking: dsh's logger does not print there.
  const say = (level, text) => {
    logger?.[level]?.(text);
    (level === "info" ? console.log : console.warn)(text);
  };
  let generation = 0;
  let wanted = 0;
  let current = firstRouter;
  let loading = null;

  const now = () => (wanted === generation ? current : null);

  const latest = () => {
    if (wanted === generation) return Promise.resolve(current);
    if (loading) return loading;
    const next = wanted;
    loading = import(`${ROUTER.href}?${GEN}=${next}`).then(
      (router) => {
        generation = next;
        current = router;
        loading = null;
        say("info", `professor-pane: server reloaded (generation ${next})`);
        onLoad(router);
        return router;
      },
      (error) => {
        // Mid-edit: keep answering with what loaded last; the next save retries.
        generation = next;
        loading = null;
        say("warn", `professor-pane: reload failed, still serving the last good server: ${error?.stack ?? error}`);
        return current;
      },
    );
    return loading;
  };

  /** Watch our server code and the core's source; a save asks for a new generation. */
  const watchSources = () => {
    if (!RELOAD) return () => {};
    hookGenerations();
    const roots = [
      fileURLToPath(new URL("./server/", import.meta.url)),
      fileURLToPath(new URL("./shared/", import.meta.url)),
    ];
    try {
      roots.push(dirname(fileURLToPath(import.meta.resolve("@ainar/core/src/profile.ts"))));
    } catch {
      // The core resolves wherever the routes do; without it there is nothing to watch.
    }
    let timer = null;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        wanted += 1;
        // Loaded now rather than by the next request, so its caches can be
        // warmed before the pane asks (`onLoad`).
        latest();
      }, 150);
      timer.unref?.();
    };
    // On Windows a recursive watch also fires when a file is only read and
    // NTFS records the access time (once an hour per file, where last-access
    // updates are on). Every `ainar` a sync spawns reads the core's sources, so
    // a Sync all preview used to reload the server and lose itself before its
    // Send ("There is no preview to send from", 2026-10-25). A reload is for a
    // file whose content time moved, or that appeared or went.
    const started = Date.now();
    const seen = new Map(); // path -> mtimeMs, null once gone
    const mtimeOf = (path) => {
      try {
        return statSync(path).mtimeMs;
      } catch {
        return null;
      }
    };
    const changed = (path) => {
      const now = mtimeOf(path);
      const before = seen.has(path) ? seen.get(path) : undefined;
      seen.set(path, now);
      // First event for a file: compare with when the watch began.
      if (before === undefined) return now === null || now > started;
      return now !== before;
    };
    const watchers = [];
    for (const root of roots) {
      try {
        const watcher = watch(root, { recursive: true }, (_event, file) => {
          if (file && /\.(m?js|ts)$/.test(String(file)) && changed(join(root, String(file)))) bump();
        });
        watcher.unref?.();
        watchers.push(watcher);
      } catch (error) {
        say("warn", `professor-pane: cannot watch ${root}: ${error?.message ?? error}`);
      }
    }
    return () => {
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
    };
  };

  return { now, latest, watchSources };
};

/**
 * Cordis waits for `webServer` before calling this, so the route is live from
 * the moment the fiber activates and the disposer the registry returns is what
 * makes an unload actually unload.
 */
export function apply(ctx) {
  /**
   * The credential seam, if this composition has one.
   *
   * A holder rather than a direct `ctx.credentials`, because reading a service
   * that is not in `inject` throws — and putting `credentials` in `inject`
   * would make the WHOLE pane fail to activate wherever no provider is
   * mounted. Losing the outline, the inbox and the class list because nobody
   * can type a Canvas token is the wrong trade, so the dependency is a nested
   * fiber: it fills the holder while a provider is live and empties it when
   * one goes away, and the routes check.
   *
   * This cordis has no `inject: { optional }` form — every key in the object
   * shape is required — which is why the nested fiber is the idiom here rather
   * than a declaration.
   */
  const credentials = { service: null };
  ctx.inject(["credentials"], (scoped) => {
    credentials.service = scoped.credentials;
    scoped.on("dispose", () => {
      credentials.service = null;
    });
  });

  /*
   * The session's own model, for the hands-free desk (AGT-2): `llm` to call
   * it, `sessions` to read which provider and model a session is talking to,
   * and `agentDefaultModel` for a session that has not made a request yet.
   * Optional by the same nested-fiber idiom as `credentials`, one each, so a
   * composition without one loses only the choosing — the desk then falls
   * back to the next prepared question — never the pane.
   */
  const harness = { llm: null, sessions: null, defaults: null };
  for (const [key, service] of [["llm", "llm"], ["sessions", "sessions"], ["defaults", "agentDefaultModel"]]) {
    ctx.inject([service], (scoped) => {
      harness[key] = scoped[service];
      scoped.on("dispose", () => {
        harness[key] = null;
      });
    });
  }

  const services = { registry: ctx.workspaceRegistry, credentials, harness };

  /*
   * Both read the session feed, and both need `agents` to tell a root
   * session from a subagent's, by the same nested-fiber idiom, so a
   * composition without one keeps the pane and loses only these.
   *
   * The professor's word from chat (POL-5, server/words.js): a message of
   * theirs that orders something by name becomes a grant for that turn.
   * `harnessMade` is the messages this harness puts into a session itself,
   * which are `kind: "user"` to the model and are not the professor's word.
   *
   * The professor's chat over Telegram (TGC, E47). One reader of the bot's
   * updates per process, so it lives here, not in `server/`, which reloads:
   * an edit to server/telegram/*.js or server/words.js takes a harness
   * restart. `PROFESSOR_PANE_TELEGRAM=0` turns Telegram off.
   */
  ctx.inject(["agents"], (scoped) => {
    const harnessMade = new Set();
    const isRoot = (sessionId) => scoped.agents.roots().some((agent) => agent.id === sessionId);
    const words = createWords({
      rootOf: rootFromRegistry(ctx.workspaceRegistry),
      isRoot,
      skip: harnessMade,
      say: (line) => scoped.logger?.info?.(line),
    });
    scoped.on("session/event", (session, event) => words.onSessionEvent(session, event));

    /*
     * The course's git (POL-11, server/course-git.js): each turn's changes under
     * courses/ are one commit of the assistant's, a line in What I did with
     * Undo; the professor's presses are committed apart, as theirs.
     * `PROFESSOR_PANE_GIT=0` turns it off.
     */
    if (process.env.PROFESSOR_PANE_GIT !== "0") {
      const titleOf = (sessionId) => {
        const events = scoped.agents.roots().find((agent) => agent.id === sessionId)?.session?.events ?? [];
        for (let at = events.length - 1; at >= 0; at -= 1) if (events[at]?.type === "session/title") return events[at].data?.title ?? null;
        return null;
      };
      const courseGit = createCourseGit({
        rootOf: rootFromRegistry(ctx.workspaceRegistry),
        titleOf,
        onCommit: (made) => noteCommit(made),
        say: (line) => scoped.logger?.info?.(line),
      });
      scoped.on("session/event", (session, event) => courseGit.onSessionEvent(session, event));
      const flush = setInterval(() => courseGit.tick(), 60_000);
      flush.unref?.();
      scoped.on("dispose", () => clearInterval(flush));
    } else {
      // Turns still counted, so the schedule's roster sync (POL-12) waits for one.
      const track = trackTurns(rootFromRegistry(ctx.workspaceRegistry));
      scoped.on("session/event", (session, event) => track(session, event));
    }

    let telegram = null;
    /*
     * The course's dates, acted on while the harness runs (POL-9,
     * server/scheduler.js): reminders under a standing order sent, the rest
     * proposed. Started after Telegram, which it tells; it works without it.
     * `PROFESSOR_PANE_SCHEDULE=0` turns it off.
     */
    const schedule = () => {
      if (process.env.PROFESSOR_PANE_SCHEDULE === "0") return;
      const roots = () => {
        const found = new Set();
        try {
          for (const workspace of ctx.workspaceRegistry.list()) {
            const root = workspaceRootFor(workspace.path);
            if (root) found.add(root);
          }
        } catch {
          // A registry that cannot list yet: the next tick asks again.
        }
        return [...found];
      };
      // POL-12: the class list from Canvas, on its own account (runOwn), committed as the assistant's (aroundOwn).
      const scheduler = createScheduler({
        roots,
        run: (argv, root) => runScans(argv, root),
        runOwn: (argv, root) => runOwn(argv, root),
        aroundOwn,
        busy: (root) => turnRunningIn(root),
        telegram,
        say: (line) => scoped.logger?.info?.(line),
      });
      // The first tick after the sidebar has listed its workspaces.
      const first = setTimeout(() => scheduler.tick(), 30_000);
      const timer = setInterval(() => scheduler.tick(), TICK_MS);
      first.unref?.();
      timer.unref?.();
      scoped.on("dispose", () => {
        clearTimeout(first);
        clearInterval(timer);
      });
    };

    if (process.env.PROFESSOR_PANE_TELEGRAM === "0") return schedule();
    let made = null;
    import("@deepseek-ai/dsh-llm").then(
      (llm) => (made = llm),
      (error) => console.error(`professor-pane: Telegram cannot send to a session: ${error?.message ?? error}`),
    );
    const maker = () => {
      if (!made) throw new Error("the session's message maker has not loaded");
      return made;
    };
    const placeOf = (sessionId) => {
      for (const workspace of ctx.workspaceRegistry.list()) {
        if (workspace.sessionIds.includes(sessionId)) return basename(workspace.path);
      }
      return null;
    };
    telegram = startTelegram({
      registry: ctx.workspaceRegistry,
      agents: () => scoped.agents.roots().filter((agent) => placeOf(agent.id) !== null),
      placeOf,
      // The professor's text from Telegram: a user message, but not the word.
      userMessage: (text) => {
        const message = maker().createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } });
        harnessMade.add(message.id);
        return message;
      },
      // What the harness itself tells a session (a card's outcome): a notice, never the professor's.
      noticeMessage: (text) =>
        maker().createUserMessage({
          content: [{ type: "text", text }],
          source: { kind: "plugin", plugin: "professor-pane", form: "notice", summary: text.split("\n")[0].slice(0, 120) },
        }),
      say: (line) => scoped.logger?.info?.(line),
    });
    scoped.on("session/event", (session, event) => telegram.onSessionEvent(session, event));
    scoped.on("dispose", () => telegram.stop());
    schedule();
  });

  /*
   * The first page's reads, made as soon as a generation of the routes is
   * live, so the course is parsed and Today computed before the pane asks
   * (server/prewarm.js). At start the sidebar may not have listed its
   * workspaces yet, so an empty pass tries again a few times.
   * `PROFESSOR_PANE_PREWARM=0` turns it off.
   */
  const PREWARM = process.env.PROFESSOR_PANE_PREWARM !== "0";
  let warmTimer = null;
  const warm = (router, tries = 5) => {
    if (!PREWARM || typeof router.prewarm !== "function") return;
    clearTimeout(warmTimer);
    router.prewarm({ registry: ctx.workspaceRegistry }).then((done) => {
      if (done.roots === 0 && tries > 1) {
        warmTimer = setTimeout(() => warm(router, tries - 1), 2000);
        warmTimer.unref?.();
        return;
      }
      const text = `professor-pane: warmed ${done.roots} workspace(s) in ${done.ms} ms` + (done.failed ? `, ${done.failed} step(s) failed` : "");
      ctx.logger?.info?.(text);
      console.log(text);
    });
  };
  const source = routerSource(ctx.logger, warm);

  ctx.effect(source.watchSources, "professor-pane: reload the server on a save");
  ctx.effect(() => {
    warmTimer = setTimeout(() => warm(firstRouter), 500);
    warmTimer.unref?.();
    return () => clearTimeout(warmTimer);
  }, "professor-pane: warm the first page's reads");
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "prefix",
        path: BASE,
        handler: (req, res) => {
          const router = source.now();
          if (router) return router.handle(req, res, services);
          return source.latest().then((next) => next.handle(req, res, services));
        },
      }),
    "professor-pane: the /professor-pane route",
  );
}
