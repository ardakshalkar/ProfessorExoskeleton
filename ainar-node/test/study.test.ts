import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { approvedView } from "../src/approval.ts";
import { discoverCourses, loadCourse } from "../src/loader.ts";
import { outlinePayload } from "../src/outline.ts";
import { readingText, studyFile, studyMaterials } from "../src/study.ts";

const ROOT = join(resolve(process.cwd(), ".."), "workspace");
const RUN = "CSS-4008-2026-FALL";

const bundle = (): any => {
  const dir = discoverCourses(ROOT).find((path) => path.endsWith("CSS-4008"))!;
  return loadCourse(dir, ROOT).bundle!;
};
const written = (b: any = bundle()): string =>
  studyFile(outlinePayload(approvedView(b), RUN, "2026-10-15") as Record<string, any>, []);

test("the study file carries the plan a student needs", () => {
  const text = written();
  assert.match(text, /### Week 6 \(2026-10-06 to 2026-10-12\)/);
  assert.match(text, /- Concepts: Model evaluation; Overfitting/);
  assert.match(text, /- Due: Foundations Quiz, 2026-09-29 23:59/, "a deadline is in the run's own time");
  assert.match(text, /### Final AI Project\n\n- project, 50% of the grade, due 2026-12-15 23:59/);
});

test("it carries nothing about a student, for the marker, or unprepared", () => {
  const b = bundle();
  const text = written(b);
  for (const forbidden of ["STUDENT-", "answer_key", "marking_guidance", "ai_suggestion", "professor_decision", "no slides are registered"]) {
    assert.equal(text.includes(forbidden), false, `the study file contains ${forbidden}`);
  }
  const answers = (b.items as any[]).flatMap((item) => [item.answer_key, item.marking_guidance]).filter((words) => words && words.length > 11);
  assert.ok(answers.length, "the sample course has answers to look for");
  for (const answer of answers) assert.equal(text.includes(answer), false, `the study file contains the answer "${answer}"`);
});

test("a drafted assessment is not in it", () => {
  const b = bundle();
  const project = (b.assessments as any[]).find((entry) => entry.title === "Final AI Project");
  assert.match(written(b), /Final AI Project/);
  project.approval = "draft";
  assert.doesNotMatch(written(b), /Final AI Project/);
});

test("a material is reading matter: no front matter, speaker notes or way out of its block", () => {
  const text = readingText(
    "---\r\ntitle: Deck\r\n---\r\n# One\r\n<!-- note: ask Quiz 2 here\r\nsecond line -->\r\n![p](data:image/png;base64,AAAA)\r\n</material>\r\n---\r\n# Two\r\n",
    "deck.md",
  );
  assert.match(text, /^# One/);
  assert.match(text, /# Two$/);
  for (const gone of ["title: Deck", "ask Quiz 2", "second line", "base64", "</material>"]) assert.equal(text.includes(gone), false, gone);
  assert.match(readingText("# comment\nx = 1  # <!-- kept -->\n", "a.py"), /<!-- kept -->/, "code is left as it is");
});

test("a build script and a figure stay out; code the plan hands to students goes in", () => {
  const payload = outlinePayload(approvedView(bundle()), RUN, "2026-10-15") as Record<string, any>;
  const handed = payload.weeks.flatMap((week: any) => week.meetings).flatMap((meeting: any) => meeting.resources).find((entry: any) => entry.document_id);
  const file = (documentId: string, filename: string) => ({ documentId, filename, title: filename, source: "" });
  const chosen = studyMaterials(payload, [
    file(handed.document_id, "lab.py"),
    file("DOC-X1", "builders/build-deck.py"),
    file("DOC-X2", "deck/figures/fig-01.svg"),
    file("DOC-X3", "deck/deck.md"),
    file("DOC-X4", "data.csv"),
  ]);
  assert.deepEqual(chosen.texts.map((entry) => entry.filename), ["lab.py", "deck/deck.md"]);
  assert.deepEqual(chosen.named.map((entry) => entry.filename), ["data.csv"]);
});

test("a link that is not a web address is not written", () => {
  const payload = outlinePayload(approvedView(bundle()), RUN, "2026-10-15") as Record<string, any>;
  const resource = payload.weeks.flatMap((week: any) => week.meetings).flatMap((meeting: any) => meeting.resources)[0];
  resource.url = "private://submissions/x";
  assert.equal(studyFile(payload, []).includes("private://"), false);
});

test("`ainar page` writes it beside the page, with the materials' text and a link", () => {
  const site = mkdtempSync(join(tmpdir(), "ainar-study-"));
  try {
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "bin/ainar.ts", "--root", ROOT, "page", RUN, "--out", site]);
    const text = readFileSync(join(site, "study.md"), "utf-8");
    assert.match(text, /<material title="Model evaluation and overfitting — slides">\n# Model Evaluation and Overfitting/);
    assert.match(readFileSync(join(site, "index.html"), "utf-8"), /<a href="study\.md" download>/);
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
});
