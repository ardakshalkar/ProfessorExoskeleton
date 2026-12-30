/**
 * *As the student sees it* (BACKLOG E49, MYC-2): one student's own page, in
 * the pane, before anything is ever sent.
 *
 * It is the page itself — `myCoursePage` over `myCourse`, from the core, with
 * the preview line on top — so what the professor checks here is what the
 * student will get, and there is no second drawing of it to drift. Read-only:
 * no script, no form, and nothing leaves this machine.
 */

import { myCourse } from "@ainar/core/src/my-course.ts";
import { myCoursePage } from "@ainar/core/src/my-course-page.ts";

import { BASE, send, sendErrorPage } from "./http.js";
import { loadedRun } from "./workspace.js";

const STUDENT = /^STUDENT-[A-Z0-9][A-Z0-9-]*$/;

/** `params` is the request's query: `student`, `lang`, and the `session` the language link has to carry. */
export const sendMyCourse = (res, workspace, runId, params) => {
  const studentId = params.get("student") ?? "";
  if (!runId || !STUDENT.test(studentId)) return sendErrorPage(res, "A run and a student, please.");
  const { bundle } = loadedRun(workspace, runId);
  let my;
  try {
    my = myCourse(bundle, runId, studentId);
  } catch (error) {
    // The overlay's frame asked; it draws a sentence, not JSON.
    return sendErrorPage(res, String(error?.message ?? error));
  }
  const lang = params.get("lang") === "ru" ? "ru" : "en";
  const other = new URLSearchParams({ run: runId, student: studentId, session: params.get("session") ?? "", lang: lang === "ru" ? "en" : "ru" });
  return send(res, 200, "text/html; charset=utf-8", myCoursePage(my, { lang, preview: true, switchTo: `${BASE}/my-course?${other}` }));
};
