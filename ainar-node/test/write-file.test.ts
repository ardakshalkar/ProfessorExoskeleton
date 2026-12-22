/** A whole-file save waits out a file Windows says is held, and nothing else. */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { replaceFile, writeFileWhole } from "../src/write-file.ts";

/** A rename refused `times` times with `code`, then done. */
const refused = (times: number, code: string) => {
  const calls = { count: 0 };
  const rename = () => {
    calls.count += 1;
    if (calls.count <= times) throw Object.assign(new Error(code), { code });
  };
  return { calls, rename };
};

test("a held file is tried again until it is let go", () => {
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    const { calls, rename } = refused(2, code);
    replaceFile("a", "b", { rename, platform: "win32" });
    assert.equal(calls.count, 3);
  }
});

test("one never let go still fails, with its own error", () => {
  const { calls, rename } = refused(100, "EPERM");
  assert.throws(() => replaceFile("a", "b", { rename, platform: "win32" }), { code: "EPERM" });
  assert.equal(calls.count, 6);
});

test("any other error, or another system, is not retried", () => {
  const missing = refused(1, "ENOENT");
  assert.throws(() => replaceFile("a", "b", { rename: missing.rename, platform: "win32" }), { code: "ENOENT" });
  const posix = refused(1, "EPERM");
  assert.throws(() => replaceFile("a", "b", { rename: posix.rename, platform: "linux" }), { code: "EPERM" });
  assert.deepEqual([missing.calls.count, posix.calls.count], [1, 1]);
});

test("the file is replaced whole and no temporary is left", () => {
  const folder = mkdtempSync(join(tmpdir(), "ainar-whole-"));
  writeFileWhole(join(folder, "a.json"), "one");
  writeFileWhole(join(folder, "a.json"), "two");
  assert.equal(readFileSync(join(folder, "a.json"), "utf-8"), "two");
  assert.deepEqual(readdirSync(folder), ["a.json"]);
});
