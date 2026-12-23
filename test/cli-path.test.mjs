/** The line that tells the assistant where `bin/ainar` is, without a harness. */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { apply, cliPath, cliText } from "../plugins/dsh-ainar-course-model/cli-path.js";

test("the path is a launcher that exists, on either platform", () => {
  assert.ok(existsSync(cliPath("win32")));
  assert.ok(existsSync(cliPath("linux")));
});

test("the path is quoted for the shell the assistant has", () => {
  assert.match(cliText("C:\\My O'Course\\bin\\ainar.cmd", "win32"), /& 'C:\\My O''Course\\bin\\ainar\.cmd' validate/);
  assert.match(cliText("/srv/my app/bin/ainar", "linux"), /'\/srv\/my app\/bin\/ainar' validate/);
});

test("it is one section, straight after the persona", () => {
  const sections = [];
  apply({ effect: (run) => run(), systemPrompt: { section: (section) => sections.push(section) } });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].order, 1);
});
