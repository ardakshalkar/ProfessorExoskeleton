/**
 * `ainar files` — a run's private files and the store that keeps a copy.
 *
 *     ainar files status RUN [--connection NAME]   here, archived, held, evicted
 *     ainar files push RUN [--connection NAME] [--dry-run]
 *                                                   send what the store lacks
 *
 * The store is `--connection`, else the run's `syncs:` entry
 * (`service: storage`, `stream: private-files`), else the one `storage`
 * connection in the registry. `status` reads the store not at all; `push`
 * asks it about every file, sends what is missing, and writes the manifest
 * after each one. The rules are in `archive.ts`; this is wording.
 */

import { loadRegistry, type Connection } from "../connections/index.ts";
import { submissionsDir } from "../scans.ts";
import { workspaceRootFor } from "../workspace.ts";
import { type FileState, type StorageSync, archiveDir, checkRun, filesStatus, manifestPath, pushFiles, storageConnection } from "./archive.ts";
import { driverFor } from "./index.ts";

export interface FilesArgs {
  subcommand: string;
  run: string | null;
  connection: string | null;
  /** The registry file; default the usual one. */
  connections: string | null;
  submissions: string | null;
  archive: string | null;
  dryRun: boolean;
  json: boolean;
  /** Where the command runs; the workspace around it, if any, is refused as a folder store. */
  workspaceRoot: string | null;
  /** The run's `syncs:`, when a workspace holds it. A function: no workspace is fine. */
  syncs?: () => StorageSync[];
}

export interface FilesSink {
  out: (line: string) => void;
}

const USAGE = "usage: files status RUN [--connection NAME] | files push RUN [--connection NAME] [--dry-run]";

const megabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const count = (files: FileState[], state: FileState["state"]): number => files.filter((file) => file.state === state).length;

export const runFiles = async (args: FilesArgs, sink: FilesSink): Promise<number> => {
  if (!["status", "push"].includes(args.subcommand) || !args.run) {
    sink.out(USAGE);
    return 1;
  }
  const run = checkRun(args.run);
  const submissions = submissionsDir(args.submissions);
  const archive = archiveDir(args.archive);
  const registry = loadRegistry(args.connections);
  let syncs: StorageSync[] = [];
  try {
    syncs = args.syncs?.() ?? [];
  } catch {
    // No workspace holds this run here; the registry's default still answers.
  }

  let connection: Connection | null = null;
  let unresolved: string | null = null;
  try {
    connection = storageConnection(registry, { name: args.connection, syncs });
  } catch (error) {
    unresolved = (error as Error).message;
  }

  if (args.subcommand === "status") {
    const status = await filesStatus({ submissions, archive, run, connection });
    if (args.json) {
      sink.out(JSON.stringify({ run, connection: connection?.name ?? null, manifest: manifestPath(archive, run), files: status.files }, null, 2));
      return 0;
    }
    const here = status.files.filter((file) => file.path);
    sink.out(`${run}: ${here.length} file(s) here, ${megabytes(here.reduce((total, file) => total + file.size, 0))}`);
    sink.out(connection ? `  store: ${connection.name}${connection.encrypt ? " (encrypted)" : ""}` : `  store: none — ${unresolved}`);
    sink.out(
      `  archived ${count(status.files, "archived")} · new ${count(status.files, "new")} · changed ${count(status.files, "changed")}` +
        ` · held ${count(status.files, "held")} · evicted ${count(status.files, "evicted")}`,
    );
    for (const file of status.files.filter((entry) => entry.state === "new" || entry.state === "changed")) {
      sink.out(`  ${file.state.padEnd(8)} ${file.relative}`);
    }
    const held = status.files.filter((file) => file.state === "held");
    if (held.length) {
      sink.out("Held back — these carry names, and the store is not encrypted:");
      for (const file of held) sink.out(`  ${file.relative} — ${file.why}`);
    }
    return 0;
  }

  if (!connection) {
    sink.out(`Nothing was sent: ${unresolved}`);
    return 1;
  }
  // The directory the command runs in counts only when it is in a workspace:
  // `files push` from a home directory must not refuse a store under it.
  const driver = driverFor(connection, { submissions, workspaceRoot: workspaceRootFor(args.workspaceRoot) });
  const result = await pushFiles({ submissions, archive, run, connection, driver, dryRun: args.dryRun });
  if (args.json) {
    sink.out(
      JSON.stringify(
        {
          run,
          connection: connection.name,
          dryRun: args.dryRun,
          pushed: result.pushed.map(({ file, reason }) => ({ ref: file.ref, size: file.size, reason })),
          already: result.already.length,
          held: result.held.map((file) => ({ ref: file.ref, why: file.why })),
          bytes: result.bytes,
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const verb = args.dryRun ? "Would send" : "Sent";
  sink.out(`${verb} ${result.pushed.length} file(s), ${megabytes(result.bytes)}, to ${connection.name} (${driver.describe}).`);
  for (const { file, reason } of result.pushed) sink.out(`  ${file.relative} — ${reason}`);
  sink.out(`${result.already.length} already there.`);
  if (result.held.length) {
    sink.out(`Held back ${result.held.length} — they carry names, and ${connection.name} is not encrypted:`);
    for (const file of result.held) sink.out(`  ${file.relative} — ${file.why}`);
  }
  if (args.dryRun) sink.out("--dry-run: nothing was sent and the manifest is unchanged.");
  else sink.out(`Manifest: ${manifestPath(archive, run)}`);
  return 0;
};
