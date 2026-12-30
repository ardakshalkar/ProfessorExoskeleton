// *As the student sees it* (MYC-2): the core's own page with the preview line,
// and a sentence rather than somebody's marks for anything else.
//
//   npm test   (in plugins/dsh-professor-pane)

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { enrolledIn } from "@ainar/core/src/bundle.ts";
import { Workspace } from "@ainar/core/src/workspace.ts";

import { sendMyCourse } from "../server/my-course.js";
import { routeFor } from "../server/router.js";

const RUN = "CSS-4008-2026-FALL";
const workspace = new Workspace(fileURLToPath(new URL("../../../workspace", import.meta.url)), "flag");
const student = enrolledIn(workspace.findRun(RUN), RUN, { roles: new Set(["student"]) })[0].student_id;

const asked = (runId, query) => {
  let body = "";
  sendMyCourse({ writeHead() {}, end: (text) => void (body = text) }, workspace, runId, new URLSearchParams(query));
  return body;
};

test("the preview is the student's page, marked as a preview, in either language", () => {
  const page = asked(RUN, { student, session: "S 1" });
  assert.match(page, /Nothing has been sent/);
  assert.match(page, /id="marks"/);
  assert.match(page, /session=S\+1&#38;lang=ru/, "the language link keeps the session");
  assert.match(asked(RUN, { student, lang: "ru" }), /<html lang="ru">/);
  assert.doesNotMatch(page, /<script/);
});

test("no student, no run, or a stranger: a sentence", () => {
  for (const query of [{}, { student: "<b>" }, { student: "STUDENT-NOBODY" }]) assert.doesNotMatch(asked(RUN, query), /id="marks"/);
  assert.doesNotMatch(asked("", { student }), /id="marks"/);
});

test("the overlay's address is a route", () => {
  assert.ok(routeFor("/my-course"));
});
