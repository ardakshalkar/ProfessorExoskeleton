/**
 * A file written whole or not at all.
 *
 * `writeFileSync` on the file itself leaves it half-written when the process
 * dies partway — and since the pane can cancel a running `scans read` or
 * `defence batch transcribe` (BACKLOG JOB-5), a killed child is an ordinary
 * event, not a crash. Written beside it under a name of this process's, then
 * renamed into place: a reader sees the old file or the new one, never part
 * of either. A leftover `.tmp` is what a kill can still leave, and nothing
 * reads it.
 *
 * On Windows the rename is refused while anything else has either file open —
 * an antivirus scan of the file just written, a reader in another process —
 * and that usually lasts milliseconds. `replaceFile` waits it out, two
 * seconds at most, and then lets the error through. (A third of a second was
 * not enough on a busy machine: 2026-12-30, three full test runs of four.)
 */

import { renameSync, rmSync, writeFileSync } from "node:fs";

/** What Windows answers while another process holds the file. */
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
const WAITS = [10, 20, 40, 80, 160, 320, 640, 640];

const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Rename `from` over `to`, trying again while Windows says the file is held. */
export const replaceFile = (
  from: string,
  to: string,
  { rename = renameSync, platform = process.platform }: { rename?: (from: string, to: string) => void; platform?: string } = {},
): void => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return rename(from, to);
    } catch (error) {
      const wait = WAITS[attempt];
      // Elsewhere these codes mean a permission that waiting will not grant.
      if (platform !== "win32" || wait === undefined || !HELD.has(String((error as NodeJS.ErrnoException).code))) throw error;
      pause(wait);
    }
  }
};

export const writeFileWhole = (path: string, data: string | Uint8Array, encoding: BufferEncoding = "utf-8"): void => {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, data, typeof data === "string" ? encoding : undefined);
    replaceFile(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};
