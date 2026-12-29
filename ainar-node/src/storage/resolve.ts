/**
 * `private://` refs back into files (BACKLOG E31 STO-6).
 *
 * A record names a scan or a defence take by ref, never by path. While the
 * file is on this machine the ref is just its place under the submissions
 * folder. When it is not — evicted after the term, or this is a second
 * machine — the run's manifest says which store has it and what its bytes
 * hash to; it is fetched, checked, and only then put where a reader expects
 * it. A copy whose checksum does not match is thrown away and named, never
 * handed to a grader.
 *
 * Every reader of a private file asks here first (`ensureLocal`), so no
 * reader has to know there is an archive until it meets a missing file.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { type Registry, findConnection, loadRegistry, usable } from "../connections/index.ts";
import { submissionsDir } from "../scans.ts";
import { archiveDir, entryFor, keyFor, parseRef, readManifest, refFor, sha256File, writeManifest } from "./archive.ts";
import { isInside } from "./folder.ts";
import { driverFor } from "./index.ts";

export interface ResolveOptions {
  /** The private submissions folder; default `submissionsDir()`. */
  submissions?: string | null;
  /** Where the manifests are; default `archiveDir()`. */
  archive?: string | null;
  /** The connections registry, or its path; default the usual one. */
  registry?: Registry | string | null;
  workspaceRoot?: string | null;
}

/** Where a ref's file is, or would be, on this machine. */
export const localPathFor = (ref: string, submissions?: string | null): string => {
  const { run, relative: path } = parseRef(ref);
  return join(submissionsDir(submissions), run, ...path.split("/"));
};

/** The ref for a file under the submissions folder, or null when it is not under it. */
export const refForPath = (path: string, submissions?: string | null): string | null => {
  const root = submissionsDir(submissions);
  if (!isInside(path, root)) return null;
  const parts = relative(root, resolve(path)).split(/[\\/]/).filter(Boolean);
  if (parts.length < 2) return null;
  return refFor(parts[0]!, parts.slice(1).join("/"));
};

/**
 * Whether a private file can be had: here, or archived where it can be
 * fetched from. Synchronous and offline, for listings that only count — the
 * fetch waits until somebody reads the file.
 */
export const privateAvailable = (path: string, options: ResolveOptions = {}): boolean => {
  if (existsSync(path)) return true;
  const ref = refForPath(path, options.submissions);
  if (!ref) return false;
  try {
    return !!entryFor(readManifest(archiveDir(options.archive), parseRef(ref).run), ref);
  } catch {
    return false;
  }
};

/**
 * A ref as a local path, fetching and verifying it when the file is gone.
 *
 * Throws, with the reason a person can act on, when it is neither here nor
 * archived, when the store that has it is not configured on this machine, or
 * when what came back is not what was pushed.
 */
export const resolvePrivate = async (ref: string, options: ResolveOptions = {}): Promise<string> => {
  const { run } = parseRef(ref);
  const submissions = submissionsDir(options.submissions);
  const local = localPathFor(ref, submissions);
  if (existsSync(local)) return local;

  const archive = archiveDir(options.archive);
  const manifest = readManifest(archive, run);
  const entry = entryFor(manifest, ref);
  if (!entry) {
    throw new Error(`${ref} is not on this machine, and the ${run} archive manifest has no record of it`);
  }
  const registry =
    options.registry && typeof options.registry === "object" ? options.registry : loadRegistry(options.registry ?? null);
  const connection = findConnection(registry, { name: entry.connection });
  if (!connection) {
    throw new Error(`${ref} was archived to '${entry.connection}', and ${registry.path} has no connection by that name`);
  }
  if (!usable(connection)) {
    const first = connection.issues.find((issue) => issue.severity === "error");
    throw new Error(`${ref} is on '${connection.name}', which cannot be used: ${first?.message ?? "broken"}`);
  }
  const driver = driverFor(connection, { submissions, workspaceRoot: options.workspaceRoot ?? null });

  mkdirSync(dirname(local), { recursive: true });
  const temporary = join(dirname(local), `.ainar-fetch-${randomBytes(6).toString("hex")}`);
  try {
    if (!(await driver.get(keyFor(ref), temporary))) {
      throw new Error(`${ref} is in the manifest, and ${driver.describe} does not have it`);
    }
    const checksum = await sha256File(temporary);
    if (checksum !== entry.checksum) {
      throw new Error(
        `${ref} came back from ${driver.describe} as ${checksum}, and was pushed as ${entry.checksum}. ` +
          "The copy was discarded; the store's file is not the one that was archived.",
      );
    }
    renameSync(temporary, local);
  } finally {
    rmSync(temporary, { force: true });
  }

  entry.local = true;
  manifest.updatedAt = new Date().toISOString();
  writeManifest(archive, manifest);
  return local;
};

/**
 * A path under the submissions folder, made present: itself when it is here,
 * fetched when it is archived. A path outside the submissions folder is
 * returned as it is — it was never ours to archive.
 */
export const ensureLocal = async (path: string, options: ResolveOptions = {}): Promise<string> => {
  if (existsSync(path)) return path;
  const ref = refForPath(path, options.submissions);
  if (!ref) return path;
  return resolvePrivate(ref, options);
};
