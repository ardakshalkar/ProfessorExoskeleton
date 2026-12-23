/**
 * Where `bin/ainar` is, told to the assistant as a line of its system prompt.
 *
 * The professor preset and every skill say `bin/ainar <command>`, but the
 * session stands in the professor's course folder, which has no `bin/`. Until
 * 2026-12-23 each course folder needed an `AGENTS.md` naming the path, and a
 * new professor's folder had none. The path is this checkout's, so it is
 * worked out from this file rather than written down anywhere.
 *
 * A row of the preset (`.dsh/.agent-presets/professor/agent.cordis.yml`), not
 * of the host: only an agent that is told to run `bin/ainar` needs it.
 */

import { fileURLToPath } from "node:url";

export const name = "ainar-cli-path";
export const inject = ["systemPrompt"];

/** The launcher for this platform, absolute. */
export const cliPath = (platform = process.platform) =>
  fileURLToPath(new URL(platform === "win32" ? "../../bin/ainar.cmd" : "../../bin/ainar", import.meta.url));

/** The prompt section: the path, quoted so a folder with a space in it works. */
export const cliText = (path = cliPath(), platform = process.platform) => {
  const call = platform === "win32" ? `& '${path.replaceAll("'", "''")}'` : `'${path.replaceAll("'", "'\\''")}'`;
  return (
    `Wherever these instructions or a skill say \`bin/ainar\`, run ${call} — for example \`${call} validate\`. ` +
    "It is in the program's own folder; the course folder has no `bin/`, so do not look for one there. " +
    "It reads the course from the directory you are standing in, or from `--root <path>`."
  );
};

export function apply(ctx) {
  // Order 1: straight after the persona (0), which is what names `bin/ainar`.
  ctx.effect(() => ctx.systemPrompt.section({ name: "ainar-cli-path", order: 1, text: cliText() }), "ainar-cli-path.section()");
}
