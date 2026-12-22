// The Grade view alone, in a browser (E28, EVA-7).
//
//   node --experimental-strip-types plugins/dsh-professor-pane/test/grade-page.mjs   # then open http://localhost:3098
//
// A throwaway copy of the sample workspace with one quiz added to it: 24
// papers, question 1 suggested by a grader, question 2 by its answer groups.
// The routes are the real ones, and a press spawns the real CLI on the copy,
// so the spot check, the gate and the marks are the ones the harness has.
// Submissions, decisions, drafts and roster are scratch folders.

import http from "node:http";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ainarHome } from "@ainar/core/src/press.ts";

mkdirSync(ainarHome(), { recursive: true });
const scratch = mkdtempSync(join(ainarHome(), "test-grade-page-")); // the ledger is honoured only under ~/.ainar
const root = mkdtempSync(join(tmpdir(), "grade-page-"));
const files = mkdtempSync(join(tmpdir(), "grade-page-files-"));
process.env.AINAR_DECISIONS_DIR = join(scratch, "decisions");
process.env.AINAR_DRAFTS_DIR = join(scratch, "drafts");
process.env.AINAR_SUBMISSIONS_DIR = join(files, "submissions");
process.env.AINAR_ROSTER_DIR = join(files, "roster");
delete process.env.AINAR_DATABASE_WORKSPACE;
const clean = () => {
  for (const folder of [scratch, root, files]) rmSync(folder, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", clean);
process.on("SIGTERM", clean);

const { writeGroups } = await import("@ainar/core/src/grade-board.ts");
const { scanPlace } = await import("@ainar/core/src/scans.ts");
const { Workspace } = await import("@ainar/core/src/workspace.ts");
const { sendJson } = await import("../server/http.js");
const { routes: grade } = await import("../server/routes/grade.js");
const { routes: jobs } = await import("../server/routes/jobs.js");
const { storeFor } = await import("../server/workspace.js");

const PORT = Number(process.env.PORT ?? 3098);
const RUN = "CSS-4008-2026-FALL";
const QUIZ = "ASSESSMENT-SPOT";
const client = new URL("../lib/client.js", import.meta.url);
cpSync(fileURLToPath(new URL("../../../workspace", import.meta.url)), root, { recursive: true });

const students = Array.from({ length: 24 }, (_, n) => `STUDENT-SPOT${String(n).padStart(2, "0")}`);
const criterion = (n) => ({
  criterion_id: `CRIT-SPOT-0${n}`,
  rubric_id: "RUBRIC-SPOT",
  title: `Question ${n}`,
  maximum_score: 2,
  levels: [
    { score: 2, description: "The cause and its effect" },
    { score: 1, description: "One of the two" },
    { score: 0, description: "Neither" },
  ],
});
const PROMPTS = ["Why does a test set need to stay unseen?", "What does a high training score alone tell you?"];
const store = storeFor(root);
store.write("CSS-4008", {
  assessments: [
    { assessment_id: QUIZ, course_version_id: RUN, title: "Spot quiz", type: "quiz", weight: 0, maximum_score: 4, rubric_id: "RUBRIC-SPOT", rubric: { rubric_id: "RUBRIC-SPOT", title: "Spot quiz", criteria: [criterion(1), criterion(2)] } },
  ],
  items: PROMPTS.map((prompt, n) => ({ item_id: `ITEM-SPOT-0${n + 1}`, assessment_id: QUIZ, type: "short_answer", prompt, number: n + 1, maximum_score: 2, criterion_id: `CRIT-SPOT-0${n + 1}` })),
  submissions: students.map((student) => ({ submission_id: `SUB-${student.slice(8)}-SPOT`, assessment_id: QUIZ, student_id: student, submitted_at: "2026-12-01T10:00:00+05:00", status: "submitted" })),
  item_responses: students.flatMap((student, n) =>
    [1, 2].map((q) => ({ response_id: `RESP-${student.slice(8)}-${q}`, submission_id: `SUB-${student.slice(8)}-SPOT`, item_id: `ITEM-SPOT-0${q}`, student_id: student, raw_response: `Answer ${n + 1} to question ${q}, as the student wrote it.` })),
  ),
  evaluations: students.map((student, n) => ({
    evaluation_id: `EVAL-${student.slice(8)}-SPOT-01`,
    submission_id: `SUB-${student.slice(8)}-SPOT`,
    criterion_id: "CRIT-SPOT-01",
    status: "suggested",
    ai_suggestion: { score: n % 3, confidence: 0.8, comment: `reads as level ${n % 3}`, evidence: [{ source_ref: `private://submissions/${RUN}/${QUIZ}/${student}/scan.pdf` }], provenance: { produced_by: "/grade-batch", input_refs: ["ITEM-SPOT-01"], created_at: "2026-12-02T10:00:00+05:00" } },
  })),
});
const place = scanPlace(process.env.AINAR_SUBMISSIONS_DIR, RUN, QUIZ);
mkdirSync(place.base, { recursive: true });
writeGroups(place, {
  assessment_id: QUIZ,
  items: [
    {
      item_id: "ITEM-SPOT-02",
      groups: [
        { label: "it may be memorising", score: 2, students: students.slice(0, 10) },
        { label: "it learned something", score: 1, students: students.slice(10, 18) },
        { label: "the model is good", score: 0, students: students.slice(18) },
      ],
    },
  ],
});
const workspace = new Workspace(store, "session");

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Grade view</title>
<script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<style>body{font:13px system-ui;margin:24px}</style></head><body><div id="root"></div>
<script>window.__ModuleLoader__ = { load: ({ factory }) => { window.__client = factory((name) => (name === "react" ? React : ReactDOM)); } };</script>
<script src="/client.js"></script>
<script>
ReactDOM.createRoot(document.getElementById("root")).render(
  React.createElement(window.__client.GradeBoard, { runId: "${RUN}", assessmentId: "${QUIZ}", title: "Spot quiz", sessionId: "", revision: 0, names: false, ask: () => {}, onWrite: () => {}, onClose: () => {} }));
</script></body></html>`;

const all = [...jobs, ...grade];
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }), res.end(PAGE);
    if (url.pathname === "/client.js") return res.writeHead(200, { "content-type": "text/javascript" }), res.end(readFileSync(client));
    const path = url.pathname.replace(/^\/professor-pane/, "");
    const route = all.find((entry) => (entry.paths ?? []).includes(path) || (entry.prefixes ?? []).some((prefix) => path.startsWith(prefix)));
    if (!route) return res.writeHead(404), res.end();
    try {
      await route.handle({ req, res, url, path, runId: url.searchParams.get("run") ?? "", view: null, workspace, root, fail: (text) => sendJson(res, 200, { error: text }) });
    } catch (error) {
      sendJson(res, 200, { error: String(error?.stack ?? error) });
    }
  })
  .listen(PORT, () => console.log(`The Grade view on http://localhost:${PORT} (a copy at ${root})`));
