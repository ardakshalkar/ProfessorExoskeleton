/**
 * Routes: publish. Moved out of index.js's handler as they were; see
 * server/router.js for the table they join and what `c` carries.
 */

import { runPublish, runScans } from "../actions.js";
import { readBody, sendJson } from "../http.js";
import { notFromThePane } from "../jobs.js";
import { loadedRun } from "../workspace.js";

export const routes = [
  // `/api/homework/publish` was here and is gone. It spawned
  // `ainar homework publish`, which `/api/publish` with `target: homework`
  // now does — plus the promotion of the brief, which is the half that used
  // to send the professor to a terminal. Two publishing routes in one web
  // server, one of them narrower, is how a button ends up doing less than
  // the button beside it for reasons nobody can see. `git log -S` has it.
  {
    paths: ["/api/publish"],
    handle(c) {
      const { req, res, runId, root } = c;
      // POST only, for `/api/publish`'s reason and one of its own: with
      // `confirm` this both writes to `courses/` and puts something in front of
      // students, and neither is a thing a prefetch should be able to start.
      if (req.method !== "POST") {
        return sendJson(res, 405, { error: "publish is POST only" });
      }
      if (!runId) return sendJson(res, 200, { error: "No run chosen." });
      return readBody(req)
        .then((raw) => {
          let body;
          try {
            body = JSON.parse(raw || "{}");
          } catch {
            return sendJson(res, 200, { error: "The request body is not JSON." });
          }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return sendJson(res, 200, { error: "The request body must be an object." });
          }
          return runPublish(res, root, runId, String(body.target ?? ""), body);
        })
        .catch((error) => sendJson(res, 200, { error: String(error?.message ?? error) }));
    },
  },
  // MYC-5: every student's own page to the students' site, the course off it,
  // or the assistant on those pages on or off (MYC-8). Its own route and not a target of the one above, because marks leave
  // this machine: only the pane's own page may press it, as for Canvas. The
  // send carries the code of the plan that was read, and the CLI refuses it
  // when the course has changed since.
  {
    paths: ["/api/my-course/send"],
    handle(c) {
      const { req, res, runId, workspace, root } = c;
      if (req.method !== "POST") return sendJson(res, 405, { error: "This is a POST." });
      const why = notFromThePane(req);
      if (why) return sendJson(res, 200, { error: why, token: true });
      if (!runId) return sendJson(res, 200, { error: "No run chosen." });
      return readBody(req)
        .then((raw) => {
          const body = JSON.parse(raw || "{}") ?? {};
          loadedRun(workspace, runId); // the run has to be this workspace's
          const confirm = body.confirm === true;
          const act = ["withdraw", "assistant"].includes(body.act) ? body.act : "send";
          const args = ["my-course", act, runId];
          if (confirm) args.push("--confirm");
          if (act === "assistant") {
            const daily = Number(body.daily);
            if (body.daily !== null && !(Number.isInteger(daily) && daily >= 1 && daily <= 50)) throw new Error("Questions a day are 1 to 50.");
            args.push(...(body.daily === null ? ["--off"] : ["--daily", String(daily)]));
          }
          if (confirm && act === "send") {
            if (!/^[0-9a-f]{16}$/.test(String(body.plan ?? ""))) throw new Error("Check what would be sent first.");
            args.push("--plan", body.plan);
          }
          return runScans(args, root);
        })
        .then((result) => sendJson(res, 200, { ...result, plan: /This plan is ([0-9a-f]{16})\./.exec(result.output ?? "")?.[1] ?? null }))
        .catch((error) => sendJson(res, 200, { error: String(error?.message ?? error) }));
    },
  },
  {
    paths: ["/api/approve"],
    handle(c) {
      const { res } = c;
      // Removed on 2026-09-29, with `ainar approve`. Answered rather than
      // left to fall through, so an older client says why its button is gone.
      return sendJson(res, 410, {
        error:
          "Approval is no longer a command. Drafts live in the course marked " +
          "`approval: draft`; accept one by changing that word in its record.",
      });
    },
  },
];
