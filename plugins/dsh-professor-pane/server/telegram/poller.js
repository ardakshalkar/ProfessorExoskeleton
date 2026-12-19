/**
 * The one loop that reads the bot's updates (TGC, E47).
 *
 * Telegram gives a bot's updates to one reader at a time — a second
 * `getUpdates` is answered 409 — so this is started once per harness, from
 * `index.js`, and never from `server/` code that reloads. Started while the
 * professor has paired an account and a Telegram connection has a token;
 * otherwise it waits and looks again, so pairing works without a restart.
 *
 * Which bot: a connection named `telegram-control` if there is one — a bot
 * of its own, which the students never see — else the course's Telegram
 * connection, the bot that posts to the channel. The control answers only
 * the paired account either way.
 */

import { CONTROL_BOT, findConnection, loadRegistry, tokenFor } from "@ainar/core/src/connections/index.ts";
import { workspaceRootFor } from "@ainar/core/src/workspace.ts";

import { runScans } from "../actions.js";
import { botApi } from "./api.js";
import { createControl } from "./control.js";
import { SHARED, offsetStore, ownerStore, pairing } from "./state.js";

/** The token of the bot to use, or null with why. */
export const controlToken = () => {
  try {
    const registry = loadRegistry();
    const connection =
      findConnection(registry, { name: CONTROL_BOT }) ?? findConnection(registry, { type: "telegram" });
    if (!connection) return { token: null, why: "no Telegram connection" };
    return { token: tokenFor(connection), name: connection.name };
  } catch (error) {
    return { token: null, why: String(error?.message ?? error).split("\n")[0] };
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

/**
 * Start reading. Returns the stop function and the control, whose
 * `onSessionEvent` the caller wires to dsh's session feed.
 *
 * @param deps.agents       () => live root agents
 * @param deps.placeOf      (sessionId) => workspace folder name or null
 * @param deps.userMessage  (text) => a dsh user message
 * @param deps.say          log line
 * @param deps.api          for tests: a bot api instead of the real one
 * @param deps.base         for tests: the state folder instead of ~/.ainar/telegram
 */
export const startTelegram = (deps) => {
  const say = deps.say ?? (() => {});
  // A card's command runs as a pane press does: runScans signs exactly that argv.
  // A plan is the same command without --confirm, which no guard holds.
  deps = {
    // The folder holding courses/ that the session's sidebar workspace stands in; never AINAR_WORKSPACE.
    rootOf: (sessionId) => {
      const workspace = deps.registry?.list().find((entry) => entry.sessionIds.includes(sessionId));
      return workspace ? workspaceRootFor(workspace.path) : null;
    },
    run: (argv, root, { press }) => runScans(argv, root, press ? 300_000 : 120_000),
    ...deps,
  };
  const owner = ownerStore(deps.base ?? null);
  const offsets = offsetStore(deps.base ?? null);
  let stopped = false;
  let control = null;
  let tokenNow = null;

  const status = (state, detail = null) => {
    SHARED.status = { state, detail, at: new Date().toISOString() };
  };

  /** The control for the current token, made again if the token changed. */
  const ensure = () => {
    if (deps.api) {
      control ??= createControl({ ...deps, api: deps.api, owner, pairing, say });
      return { api: deps.api, control };
    }
    const found = controlToken();
    if (!found.token) {
      tokenNow = null;
      control = null;
      return { why: found.why };
    }
    if (found.token !== tokenNow) {
      tokenNow = found.token;
      const api = botApi(found.token);
      control = createControl({ ...deps, api, owner, pairing, say });
      control.api = api;
      api.me().then(
        (me) => (SHARED.bot = me?.username ?? null),
        () => (SHARED.bot = null),
      );
    }
    return { api: control.api, control };
  };

  const loop = async () => {
    let backoff = 2_000;
    while (!stopped) {
      const ready = ensure();
      if (!ready.control) {
        status("off", ready.why);
        await sleep(30_000);
        continue;
      }
      // Without an owner or a pending pairing there is nobody to read for.
      if (!owner.read() && !SHARED.pairing) {
        status("waiting", "not linked to a Telegram account");
        await sleep(3_000);
        continue;
      }
      try {
        const updates = await ready.api.updates(offsets.read(), SHARED.pairing && !owner.read() ? 3 : 25);
        status("on", owner.read()?.name ?? "linking");
        backoff = 2_000;
        for (const update of updates ?? []) {
          if (stopped) break;
          offsets.write(update.update_id + 1);
          await ready.control.handleUpdate(update).catch((error) => say(`telegram: an update failed: ${ready.api.scrub(error?.message ?? error)}`));
        }
      } catch (error) {
        const why = String(error?.message ?? error);
        status("error", error?.status === 409 ? "another program reads this bot's updates" : why);
        await sleep(error?.status === 409 ? 30_000 : (error?.retryAfter ?? 0) * 1000 || backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
    status("off", "stopped");
  };

  loop();
  return {
    stop: () => {
      stopped = true;
    },
    onSessionEvent: (session, event) => {
      if (!control || !owner.read()) return;
      control.onSessionEvent(session, event).catch((error) => say(`telegram: ${String(error?.message ?? error)}`));
    },
    // The schedule's half (POL-9, server/scheduler.js): nothing, when no account is linked.
    notify: (text) => (control && owner.read() ? control.notify(text) : Promise.resolve()),
    offerCommand: (offer) => (control && owner.read() ? control.offerCommand(offer) : Promise.resolve()),
    offerPrompt: (offer) => (control && owner.read() ? control.offerPrompt(offer) : Promise.resolve()),
  };
};
