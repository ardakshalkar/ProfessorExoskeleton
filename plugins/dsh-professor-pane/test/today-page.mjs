// Today's assistant bands alone, in a browser (POL-6, 7, 8, 9, 12).
//
//   node --experimental-strip-types plugins/dsh-professor-pane/test/today-page.mjs   # then open http://localhost:3096
//
// A throwaway copy of the sample workspace, with two changes proposed to it,
// answered by the real server functions (server/assistant.js). Accept and
// Reject write the copy only. Nothing reaches Telegram, a session or a course
// of the professor's; no scheduler runs.

import http from "node:http";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ainarHome } from "@ainar/core/src/press.ts";
import { proposeChange } from "@ainar/core/src/record-proposals.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";

// The page's own "What I did" and class-list state, not the professor's (~/.ainar/triggers, did).
mkdirSync(ainarHome(), { recursive: true });
const scratch = mkdtempSync(join(ainarHome(), "test-today-page-"));
process.env.AINAR_TRIGGERS_DIR = join(scratch, "triggers");
process.env.AINAR_DID_DIR = join(scratch, "did");
process.on("SIGINT", () => (rmSync(scratch, { recursive: true, force: true }), process.exit(0)));

const { acceptChange, assistantDocument, rejectChange, rosterKeep } = await import("../server/assistant.js");
const { saveRosterState } = await import("../server/scheduler.js");
const { noteDid } = await import("@ainar/core/src/did.ts");
const { readBody } = await import("../server/http.js");
const { loadedRun, storeFor } = await import("../server/workspace.js");

const PORT = Number(process.env.PORT ?? 3096);
const RUN = "CSS-4008-2026-FALL";
const client = new URL("../lib/client.js", import.meta.url);

const root = mkdtempSync(join(tmpdir(), "today-page-"));
cpSync(fileURLToPath(new URL("../../../workspace", import.meta.url)), root, { recursive: true });
const workspace = new Workspace(storeFor(root), "session");
const propose = (collection, id, set, why, prompted_by) =>
  proposeChange({ root, bundle: loadedRun(workspace, RUN).bundle, collection, id, set, why, prompted_by, by: "today-page", store: workspace.store });
const item = loadedRun(workspace, RUN).bundle.items.find((entry) => entry.item_id === "ITEM-01-01");
propose("items", "ITEM-01-01", { prompt: item.prompt.replace("Which problem formulation fits?", "Which problem formulation fits best?") },
  "Two options are defensible as written; 'best' leaves the key as the only answer.", "Half the class chose option C");
propose("modules", "MODULE-01", { title: "What AI Is, and Is Not", description: "What counts as AI.\nWhere the term misleads." }, "House style, and the description was empty.", null);

// POL-12: the class list as an unattended sync would leave it — one student
// no longer in Canvas, one close spelling held, two newcomers in What I did.
const enrollmentsFile = join(root, "courses", "CSS-4008", "enrollments.yaml");
const students = [...readFileSync(enrollmentsFile, "utf-8").matchAll(/student_id: (\S+)/g)].map((match) => match[1]);
writeFileSync(
  enrollmentsFile,
  readFileSync(enrollmentsFile, "utf-8").replace(/\r\n/g, "\n").replace(
    new RegExp(`(student_id: ${students[0]}\\n(?:\\s+\\w+: .*\\n)*?\\s+status: active)`),
    `$1\n    lms:\n      in_course: false\n      since: "2026-09-08"\n      note: Not in Canvas since 2026-09-08; still active here until you drop them.`,
  ),
);
saveRosterState(RUN, { at: new Date().toISOString(), ok: true, held: [{ canvas_id: "55012", student: students[1], group: null }] });
noteDid({ run: RUN, by: { trigger: "schedule:sync" }, action: "roster.add", title: "Added 2 students from Canvas", detail: "STUDENT-NEWAAA, STUDENT-NEWBBB · 3f2a9c1", undo: { argv: ["roster", "unadd", RUN, "--student", "STUDENT-NEWAAA,STUDENT-NEWBBB"], label: "Take them back off" } });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Today · assistant</title>
<script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<style>body{font:13px system-ui;margin:24px;max-width:820px}</style></head><body><div id="root" class="pp-today"></div>
<script>window.__ModuleLoader__ = { load: ({ factory }) => { window.__client = factory((name) => (name === "react" ? React : ReactDOM)); } };</script>
<script src="/client.js"></script>
<script>
window.__filled = [];
const h = React.createElement;
ReactDOM.createRoot(document.getElementById("root")).render(
  h(window.__client.AssistantBands, { runId: "${RUN}", sessionId: "", revision: 0, onFill: (text) => window.__filled.push(text) }));
</script></body></html>`;

const json = (res, value) => (res.writeHead(200, { "content-type": "application/json" }), res.end(JSON.stringify(value)));

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname.replace(/^\/professor-pane/, "");
    if (path === "/") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }), res.end(PAGE);
    if (path === "/client.js") return res.writeHead(200, { "content-type": "text/javascript" }), res.end(readFileSync(client));
    if (path === "/api/jobs/token") return json(res, { token: "test" });
    if (path === "/api/today/assistant") return json(res, assistantDocument(workspace, RUN));
    if (req.method === "POST" && (path === "/api/changes/accept" || path === "/api/changes/reject")) {
      const body = JSON.parse((await readBody(req)) || "{}");
      return json(res, (path.endsWith("accept") ? acceptChange : rejectChange)(workspace, root, RUN, body));
    }
    if (req.method === "POST" && path === "/api/roster/keep") return json(res, rosterKeep(workspace, RUN, JSON.parse((await readBody(req)) || "{}")));
    // These spawn the CLI as a press: not from this page.
    if (req.method === "POST" && (path === "/api/roster/drop" || path === "/api/roster/link" || path === "/api/did/undo")) {
      return json(res, { error: "This test page runs no CLI; the harness does." });
    }
    res.writeHead(404);
    res.end();
  })
  .listen(PORT, () => console.log(`Today's assistant bands on http://localhost:${PORT} (a copy at ${root})`));
