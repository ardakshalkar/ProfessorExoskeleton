/**
 * POL-1: every `ainar` the pane spawns asks the policy and goes out signed as
 * the professor's press (server/actions.js `pressEnv`).
 */

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ainarHome, pressFor } from "@ainar/core/src/press.ts";
import { ACTIONS } from "@ainar/core/src/policy.ts";

// The press folder may move only within ~/.ainar (POL-2), so the test's is there.
mkdirSync(ainarHome(), { recursive: true });
const SCRATCH = mkdtempSync(join(ainarHome(), "test-press-env-"));
process.env.AINAR_PRESS_DIR = SCRATCH;
process.on("exit", () => rmSync(SCRATCH, { recursive: true, force: true }));

const { pressEnv } = await import("../server/actions.js");

test("every action on the professor's word is signed, and the CLI accepts the signature", () => {
  for (const action of ACTIONS.filter((entry) => entry.level === "word" && entry.cli)) {
    const argv = [...action.cli.command, "RUN-1", ...(action.cli.flags ?? []), "--root", "/w"];
    const pressed = pressEnv(argv);
    assert.ok(pressed.env, `${action.id}: ${pressed.error}`);
    assert.equal(pressFor(argv, pressed.env).via, "press", action.id);
  }
});

test("a command the policy does not name is still the professor's press", () => {
  const argv = ["grade", "status", "RUN-1", "--root", "/w"];
  assert.equal(pressFor(argv, pressEnv(argv).env).via, "press");
});
