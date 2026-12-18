/**
 * Routes: the professor's Telegram (TGC, E47). Not per workspace: the bot
 * answers one person on this computer, whichever course a session is in.
 *
 *   GET  /api/telegram           linked to whom, and whether the bot is being read
 *   POST /api/telegram/link      a one-time code and the t.me link that carries it
 *   POST /api/telegram/unlink    forget the account; the bot goes quiet
 *
 * Both presses are the pane's own (`notFromThePane`): linking an account is
 * handing it the professor's word, so it is never something another page, a
 * shown document or a request without this start's token can do.
 */

import { sendJson } from "../http.js";
import { notFromThePane } from "../jobs.js";
import { SHARED, newPairingCode, ownerStore } from "../telegram/state.js";

const describe = () => {
  const owner = ownerStore().read();
  return {
    linked: owner ? { name: owner.name, username: owner.username ?? null, since: owner.paired_at ?? null } : null,
    bot: SHARED.bot ?? null,
    status: SHARED.status,
    pending: SHARED.pairing && SHARED.pairing.expires > Date.now() ? { expires: new Date(SHARED.pairing.expires).toISOString() } : null,
  };
};

export const routes = [
  {
    early: true,
    paths: ["/api/telegram", "/api/telegram/link", "/api/telegram/unlink"],
    handle({ req, res, path }) {
      if (path === "/api/telegram") return sendJson(res, 200, describe());
      if (req.method !== "POST") return sendJson(res, 200, { error: "This is a POST." });
      const why = notFromThePane(req);
      if (why) return sendJson(res, 200, { error: why, token: true });
      if (path === "/api/telegram/unlink") {
        ownerStore().clear();
        SHARED.pairing = null;
        return sendJson(res, 200, describe());
      }
      if (ownerStore().read()) return sendJson(res, 200, { error: "Already linked. Unlink first to link another account." });
      const { code, expires } = newPairingCode();
      const bot = SHARED.bot;
      return sendJson(res, 200, {
        ...describe(),
        code,
        expires: new Date(expires).toISOString(),
        link: bot ? `https://t.me/${bot}?start=${code}` : null,
      });
    },
  },
];
