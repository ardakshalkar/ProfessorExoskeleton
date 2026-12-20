/**
 * Today's assistant half: proposals from the course's dates (POL-9), "What I
 * did" with Undo (POL-7), standing orders (POL-6). See server/assistant.js.
 *
 * Every write is a press from the pane's own page (`notFromThePane`): a
 * standing order is given only here (decided 2026-12-19), and an Undo or a
 * reminder sent from here runs signed as the professor's press.
 */

import {
  assistantDocument,
  dismissProposal,
  giveReminderOrder,
  revokeStandingOrder,
  sendReminder,
  undoDid,
  acceptChange,
  rejectChange,
  rosterDrop,
  rosterKeep,
  rosterLink,
} from "../assistant.js";
import { readBody, sendJson } from "../http.js";
import { notFromThePane } from "../jobs.js";

/** A POST from the pane's page, its JSON body handed to `act`. */
const pressed = (what, act) => (c) => {
  const { req, res, runId } = c;
  if (req.method !== "POST") return sendJson(res, 405, { error: `${what} is POST only` });
  const why = notFromThePane(req);
  if (why) return sendJson(res, 200, { error: why, token: true });
  if (!runId) return sendJson(res, 200, { error: "No run chosen." });
  return readBody(req)
    .then(async (raw) => {
      let body;
      try {
        body = JSON.parse(raw || "{}") ?? {};
      } catch {
        return sendJson(res, 200, { error: "The request body is not JSON." });
      }
      return sendJson(res, 200, await act(c, body));
    })
    .catch((error) => sendJson(res, 200, { error: String(error?.message ?? error) }));
};

export const routes = [
  {
    paths: ["/api/today/assistant"],
    handle(c) {
      const { res, runId, workspace } = c;
      if (!runId) return sendJson(res, 200, { error: "No run chosen." });
      try {
        const names = new URL(c.req.url, "http://pane").searchParams.get("names") === "1";
        return sendJson(res, 200, assistantDocument(workspace, runId, Date.now(), { names }));
      } catch (error) {
        return sendJson(res, 200, { error: String(error?.message ?? error) });
      }
    },
  },
  { paths: ["/api/today/send-reminder"], handle: pressed("sending a reminder", (c, body) => sendReminder(c.workspace, c.root, c.runId, String(body.key || ""))) },
  { paths: ["/api/today/dismiss"], handle: pressed("dismissing a proposal", (c, body) => dismissProposal(c.runId, String(body.key || ""))) },
  { paths: ["/api/orders/give"], handle: pressed("a standing order", (c, body) => giveReminderOrder(c.runId, c.workspace, body)) },
  { paths: ["/api/orders/revoke"], handle: pressed("revoking an order", (c, body) => revokeStandingOrder(c.runId, String(body.id || ""))) },
  // POL-8: a proposed change to an accepted record. Accepting is the professor's word (policy `proposal.accept`).
  { paths: ["/api/changes/accept"], handle: pressed("accepting a change", (c, body) => acceptChange(c.workspace, c.root, c.runId, body)) },
  { paths: ["/api/changes/reject"], handle: pressed("rejecting a change", (c, body) => rejectChange(c.workspace, c.root, c.runId, body)) },
  // POL-12: the class list. Linking a held match and dropping a student are the professor's word.
  { paths: ["/api/roster/link"], handle: pressed("linking a student", (c, body) => rosterLink(c.root, c.runId, body)) },
  { paths: ["/api/roster/drop"], handle: pressed("dropping a student", (c, body) => rosterDrop(c.root, c.runId, body)) },
  { paths: ["/api/roster/keep"], handle: pressed("keeping a student", (c, body) => rosterKeep(c.workspace, c.runId, body)) },
  { paths: ["/api/did/undo"], handle: pressed("an undo", (c, body) => undoDid(c.root, c.runId, String(body.id || ""))) },
];
