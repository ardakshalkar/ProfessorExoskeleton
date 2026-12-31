// Publish → Students' own pages, in a browser: the real pane and its routes,
// the real command, and the real students' site, all on this machine.
//
//   node --experimental-strip-types plugins/dsh-professor-pane/test/student-pages-page.mjs   # then open http://localhost:3094
//
// The course is a copy of the repo's demo workspace, the addresses are
// invented, the site's database is in memory. No credential, roster or note
// of this machine is read or written, and everything goes when it stops.

import http from "node:http";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const PORT = Number(process.env.PORT ?? 3094);
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { ainarHome } = await import("@ainar/core/src/press.ts");

const scratch = mkdtempSync(join(tmpdir(), "student-pages-"));
mkdirSync(ainarHome(), { recursive: true });
const press = mkdtempSync(join(ainarHome(), "test-press-")); // it may move only within ~/.ainar
const root = join(scratch, "workspace");
cpSync(here("../../../workspace"), root, { recursive: true });
Object.assign(process.env, {
  AINAR_WORKSPACE: root, AINAR_CONNECTIONS: join(scratch, "connections.json"), AINAR_ROSTER_DIR: scratch, AINAR_CONTACTS: join(scratch, "contacts.json"),
  AINAR_SYNC_DIR: join(scratch, "sync"), AINAR_JOBS_DIR: join(scratch, "jobs"), DSH_HOME: scratch, AINAR_PRESS_DIR: press, AINAR_WORDS_DIR: join(press, "words"),
  PROFESSOR_PANE_GIT: "0", PROFESSOR_PANE_SCHEDULE: "0",
});

// Read the environment above as they load, so not before it is set.
const { Workspace } = await import("@ainar/core/src/workspace.ts");
const { enrolledIn } = await import("@ainar/core/src/bundle.ts");
const { handle } = await import("../server/router.js");
const { newHarnessKey } = await import("../../../teacher-app/src/harness.ts");
const { startWeb } = await import("../../../teacher-app/src/web.ts");
const { fakeGoogle, openDatabase } = await import("../../../teacher-app/test/fakes.ts");
const { createPageAssistant } = await import("../../../teacher-app/src/page-assistant.ts");

const RUN = "CSS-4008-2026-FALL";
const ids = enrolledIn(new Workspace(root, "flag").findRun(RUN), RUN, { roles: new Set(["student"]) }).map((entry) => entry.student_id);
// The last has no address, to see what the plan says of them.
const people = Object.fromEntries(ids.map((id, i) => [id, { name: `Student ${i + 1}`, ...(i === ids.length - 1 ? {} : { email: `student${i + 1}@uni.example` }) }]));
writeFileSync(join(scratch, "people.json"), JSON.stringify({ version: 1, people }));

const pool = await openDatabase();
const site = `http://localhost:${PORT + 1}`;
const assistant = createPageAssistant({ pool, modelId: "claude-opus-5-6", say: console.log, monthly: 2_500_000, model: async () => { throw new Error("no model here"); } });
const google = await fakeGoogle({ accounts: ["student1@uni.example", "student2@uni.example"], port: PORT + 2 });
await startWeb({ pool, assistant, address: site, say: console.log, google: google.signIn }, PORT + 1);
process.env.AINAR_STUDENT_PAGES_KEY = await newHarnessKey(pool, "demo");
writeFileSync(join(scratch, "connections.json"), JSON.stringify({ connections: { "student-pages": { type: "student-pages", baseUrl: site } } }));

const { outputFiles } = await build({
  stdin: { contents: 'import "./style.js"; export { ProfessorPane } from "./pane.js";', resolveDir: here("../client") },
  bundle: true, write: false, format: "iife", globalName: "PaneUnderTest", external: ["react", "react-dom"],
  banner: { js: 'var require = (name) => (name === "react" ? React : ReactDOM);' },
});
const page = `<!doctype html><html><head><meta charset="utf-8"><title>Student pages — test page</title>
<script src="https://unpkg.com/react@18.3.1/umd/react.development.js"></script>
<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.development.js"></script></head>
<body style="margin:0;font:13px system-ui"><div id="root" style="max-width:560px;height:100vh;margin:auto"></div>
<script src="/pane.js"></script><script>
ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(PaneUnderTest.ProfessorPane, { sessionId: "", ask: () => {}, mention: () => {}, startChat: () => {}, openDetails: () => {}, closeDetails: () => {}, openPane: () => {} }));
</script></body></html>`;

http
  .createServer((req, res) => {
    if (req.url.startsWith("/professor-pane")) return handle(req, res, { registry: { list: () => [] }, credentials: {}, harness: {} });
    const script = req.url === "/pane.js";
    res.writeHead(200, { "content-type": script ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8" });
    res.end(script ? outputFiles[0].text : page);
  })
  .listen(PORT, "localhost", () => console.log(`the pane on http://localhost:${PORT}, the students' site on ${site}`));

const tidy = () => {
  for (const dir of [scratch, press]) rmSync(dir, { recursive: true, force: true });
};
process.on("exit", tidy);
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(0));
