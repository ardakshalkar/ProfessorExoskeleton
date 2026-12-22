/**
 * Routes: grade. Moved out of index.js's handler as they were; see
 * server/router.js for the table they join and what `c` carries.
 */

import { runById } from "@ainar/core/src/bundle.ts";
import { casesOf, decideCase, openCase } from "@ainar/core/src/integrity.ts";
import { decidedAt } from "@ainar/core/src/records-write.ts";
import { refuseInsideRepo } from "@ainar/core/src/roster.ts";
import { submissionsDir } from "@ainar/core/src/scans.ts";
import { runScans } from "../actions.js";
import { answerPage, gradeDocument, groupsStamp } from "../grade.js";
import { readBody, send, sendJson } from "../http.js";
import { notFromThePane } from "../jobs.js";
import { loadedRun, rosterDir } from "../workspace.js";

export const routes = [
  /**
   * Grading a written exam, question by question — see server/grade.js. One
   * read, one picture, four writes.
   *
   * The writes spawn `ainar grade …`, as Scans spawns `ainar scans …`. One of
   * them, `decide`, writes a professor_decision: this is the pane's one
   * route that records a grade, and it does so only because the professor
   * pressed — a card, a group's Accept, or Accept all, which the CLI keeps
   * beside the decision as `decided_via`. A decision it replaces is kept in
   * the evaluation's history. Nothing here pushes a grade anywhere.
   */
  {
    paths: ["/api/grade"],
    prefixes: ["/api/grade/"],
    handle(c) {
      const { req, res, url, path, runId, view, workspace, root } = c;
      const assessmentId = url.searchParams.get("assessment") ?? "";
      if (!/^[A-Z0-9][A-Z0-9-]*$/.test(assessmentId)) {
        return sendJson(res, 200, { error: assessmentId ? `${assessmentId} is not an assessment id.` : "No assessment given." });
      }
      let submissions;
      try {
        submissions = submissionsDir(null);
        refuseInsideRepo(submissions, root);
      } catch (error) {
        return sendJson(res, 200, { error: String(error?.message ?? error) });
      }
      if (path === "/api/grade") {
        try {
          return sendJson(
            res,
            200,
            gradeDocument({
              loaded: loadedRun(workspace, runId),
              runId,
              submissions,
              rosterDirectory: rosterDir(),
              assessmentId,
              names: url.searchParams.get("names") === "1",
            }),
          );
        } catch (error) {
          return sendJson(res, 200, { error: String(error?.message ?? error) });
        }
      }
      // When the grouping last changed. groups.yaml is private, so the course's
      // revision poll never sees the assistant rewrite it; the Grade view asks
      // this instead, and reloads when it moves.
      if (path === "/api/grade/stamp") {
        try {
          return sendJson(res, 200, { groups: groupsStamp({ submissions, runId, assessmentId }) });
        } catch (error) {
          return sendJson(res, 200, { error: String(error?.message ?? error) });
        }
      }
      if (path === "/api/grade/page") {
        try {
          const png = answerPage({
            submissions,
            runId,
            assessmentId,
            student: url.searchParams.get("student") ?? "",
            page: url.searchParams.get("page") ?? "1",
            names: url.searchParams.get("names") === "1",
          });
          return send(res, 200, "image/png", png);
        } catch (error) {
          return send(res, 404, "text/plain; charset=utf-8", String(error?.message ?? error));
        }
      }
      // The professor's curve on the totals, or taking it off: `ainar curve`.
      if (path === "/api/grade/curve") {
        if (req.method !== "POST") return sendJson(res, 200, { error: "This is a POST." });
        const why = notFromThePane(req);
        if (why) return sendJson(res, 200, { error: why, token: true });
        loadedRun(workspace, runId);
        return readBody(req, 64 * 1024)
          .then((text) => {
            const body = text ? JSON.parse(text) : {};
            const args = ["curve", runId, "--assessment", assessmentId];
            if (body.clear === true) {
              args.push("--clear");
            } else {
              const anchor = Number(body.anchor);
              const exponent = Number(body.exponent);
              if (!Number.isFinite(anchor) || anchor <= 0 || anchor > 100000) throw new Error("The anchor is a raw total above 0.");
              if (!Number.isFinite(exponent) || exponent <= 0 || exponent > 1) throw new Error("The exponent is above 0 and at most 1.");
              args.push("--anchor", String(anchor), "--exponent", String(exponent));
              const exclude = (Array.isArray(body.exclude) ? body.exclude : []).map(String);
              if (exclude.some((id) => !/^STUDENT-[A-Z0-9][A-Z0-9-]*$/.test(id))) throw new Error("Not a pseudonym.");
              if (exclude.length) args.push("--exclude", exclude.join(","));
              const note = String(body.note ?? "").trim().slice(0, 500);
              if (note) args.push("--note", note);
            }
            return runScans(args, root, 120000).then((result) => sendJson(res, 200, result));
          })
          .catch((error) => sendJson(res, 200, { error: String(error?.message ?? error) }));
      }
      // An academic-integrity case on a student's work: src/integrity.ts, the
      // same functions `ainar integrity` runs. Opened from the hand-in, decided
      // in the exam window's Integrity tab; the professor's press each time.
      // Written here, in the harness's process, over the course it already
      // has loaded: spawning the CLI re-read the whole course for one record,
      // seconds a press on a real one. Nothing here reaches a student.
      if (path === "/api/grade/integrity") {
        if (req.method !== "POST") return sendJson(res, 200, { error: "This is a POST." });
        const why = notFromThePane(req);
        if (why) return sendJson(res, 200, { ok: false, error: why, token: true });
        return readBody(req, 64 * 1024)
          .then((text) => {
            const body = text ? JSON.parse(text) : {};
            const note = String(body.note ?? "").trim().slice(0, 2000);
            const { bundle } = loadedRun(workspace, runId);
            const run = runById(bundle).get(runId) ?? {};
            const by = run.instructors?.[0] ?? "";
            const at = decidedAt(run.timezone);
            if (body.action === "open") {
              if (!/^STUDENT-[A-Z0-9][A-Z0-9-]*$/.test(String(body.student))) throw new Error("Not a pseudonym.");
              const opened = openCase({ root, store: workspace.store, bundle, runId, studentId: String(body.student), assessmentIds: [assessmentId], note: note || null, by, at });
              return sendJson(res, 200, { ok: true, output: `${opened.caseId} opened: the mark is held until it is decided` });
            }
            if (body.action === "decide") {
              if (!/^INTEGRITY-[A-Z0-9][A-Z0-9-]*$/.test(String(body.case))) throw new Error("Not a case id.");
              if (!["open", "cleared", "upheld"].includes(body.state)) throw new Error("A case is open, cleared or upheld.");
              if (body.state === "upheld" && !["no_penalty", "adjusted", "zero", "voided"].includes(body.outcome)) {
                throw new Error("Say what it does to the mark.");
              }
              // A note given with the decision is added under the one the case
              // was opened with, not over it: what was seen stays on record.
              const before = casesOf(bundle, runId).find((entry) => entry.case_id === body.case)?.note ?? "";
              const decided = decideCase({
                root,
                store: workspace.store,
                bundle,
                runId,
                caseId: String(body.case),
                state: body.state,
                outcome: body.state === "upheld" ? body.outcome : null,
                ...(note ? { note: (before ? before + "\n" : "") + "Decision: " + note } : {}),
                by,
                at,
              });
              return sendJson(res, 200, { ok: true, output: `${body.case}: ${decided.record.state}` });
            }
            throw new Error("Open a case, or decide one.");
          })
          .catch((error) => sendJson(res, 200, { ok: false, error: String(error?.message ?? error) }));
      }
      const WRITES = ["/api/grade/decide", "/api/grade/spot-check", "/api/grade/move", "/api/grade/choose", "/api/grade/accept-rubric", "/api/grade/points-only"];
      if (WRITES.includes(path)) {
        if (req.method !== "POST") return sendJson(res, 200, { error: "This is a POST." });
        // GRD-3: a mark is the professor's press on the pane's own page, never a POST from elsewhere on this machine.
        const why = notFromThePane(req);
        if (why) return sendJson(res, 200, { error: why, token: true });
        loadedRun(workspace, runId); // the run has to be this workspace's
        // Accept all sends a mark per suggested answer — thousands on a long
        // exam — so the body may be larger than a card's press.
        return readBody(req, 8 * 1024 * 1024)
          .then((text) => {
            const body = text ? JSON.parse(text) : {};
            const sub = path.slice("/api/grade/".length);
            const args = ["grade", sub, runId, "--assessment", assessmentId];
            let input = null;
            const itemId = (value) => {
              if (!/^ITEM-[A-Z0-9][A-Z0-9-]*$/.test(String(value))) throw new Error("Not a question id.");
              return String(value);
            };
            const pseudonym = (value) => {
              if (!/^STUDENT-[A-Z0-9]+$/.test(String(value))) throw new Error("Not a pseudonym.");
              return String(value);
            };
            const score = (value) => {
              const number = Number(value);
              if (!Number.isFinite(number) || number < 0 || number > 1000) throw new Error("Not a score.");
              return number;
            };
            if (sub === "decide") {
              const list = Array.isArray(body.decisions) ? body.decisions : [];
              if (!list.length) throw new Error("No marks given.");
              if (list.length > 50000) throw new Error(`${list.length} marks in one press is more than this route takes (50,000).`);
              const decisions = list.map((entry) => ({
                student: pseudonym(entry.student),
                item: itemId(entry.item),
                score: score(entry.score),
                ...(entry.comment ? { comment: String(entry.comment).slice(0, 2000) } : {}),
              }));
              const via = ["one", "group", "all", "sample"].includes(body.via) ? body.via : "one";
              // On stdin, not the command line: Windows caps that at 32,767
              // characters, which a few hundred marks pass.
              args.push("--decisions", "-", "--via", via);
              input = JSON.stringify(decisions);
            } else if (sub === "spot-check") {
              // Draw the answers to mark before Accept all, or go on without them (EVA-7).
              if (body.skip === true) args.push("--skip");
            } else if (sub === "choose") {
              if (!/^[A-Za-z0-9][\w-]{0,30}$/.test(String(body.proposal ?? ""))) throw new Error("Not a proposal id.");
              args.push("--proposal", String(body.proposal));
              if (Array.isArray(body.items) && body.items.length) args.push("--item", body.items.map(itemId).join(","));
              else if (body.item) args.push("--item", itemId(body.item));
              if (body.keepMarks === true) args.push("--keep-marks");
              if (body.accept === true) args.push("--accept");
            } else if (sub === "move") {
              args.push("--item", itemId(body.item));
              if (body.student) {
                args.push("--student", pseudonym(body.student));
                if (body.to === null || body.to === undefined) args.push("--ungroup");
                else args.push("--to", String(Math.trunc(score(body.to)) + 1));
              } else {
                args.push("--group", String(Math.trunc(score(body.group)) + 1));
                if (body.score === null || body.score === undefined) args.push("--unscored");
                else args.push("--score", String(score(body.score)));
              }
            }
            return runScans(args, root, 300000, input).then((result) => sendJson(res, 200, result));
          })
          .catch((error) => sendJson(res, 200, { error: String(error?.message ?? error) }));
      }
      return sendJson(res, 200, { error: `no route ${path}` });
    },
  },
];
