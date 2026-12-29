/**
 * A run's private files, pushed to a store and written down (BACKLOG E31 STO-2).
 *
 * `~/.ainar/submissions/<RUN>/` stays the working copy: scans, defence audio,
 * forks. `ainar files push RUN` copies what the store lacks to the run's
 * `storage` connection and keeps the account of it in
 * `~/.ainar/archive/<RUN>.json` — one entry per file: its `private://` ref,
 * sha256, size, when it was pushed, to which connection, and whether a local
 * copy is still here. That manifest is what later lets a missing file be
 * fetched back and checked (`resolve.ts`), and what eviction (STO-7) will
 * trust before it deletes anything.
 *
 * Idempotent and resumable: a file whose checksum the manifest already holds
 * for this connection, and which the store still has at that size, is not
 * sent again; the manifest is rewritten after every file, so an interrupted
 * push resumes where it stopped.
 *
 * ## What never leaves unencrypted
 *
 * Some files carry names, not pseudonyms: the unfiled `_inbox/` (cover pages
 * as scanned), `_recordings/` (files named after the student who recorded
 * them — `recordings.ts` reads names out of them), `uploads.json` (what each
 * upload was called), every `plan.yaml` (who is on which pages) and
 * `fork-activity.json` (the names on the forks' GitHub profiles). To a store
 * whose connection says `encrypt: false` these are held: listed, never sent.
 * Encryption itself is STO-5; until it is built, a connection with
 * `encrypt: true` is refused outright rather than trusted to do something
 * nothing here does yet.
 */

import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type Connection,
  type Registry,
  explainMissing,
  findConnection,
  usable,
} from "../connections/index.ts";
import type { Driver } from "./driver.ts";

// --------------------------------------------------------------------------
// Where
// --------------------------------------------------------------------------

export const ARCHIVE_ENV = "AINAR_ARCHIVE_DIR";

/** `~/.ainar/archive`, beside the submissions, the links and the ledger. */
export const archiveDir = (explicit?: string | null): string => {
  const expand = (value: string): string =>
    value.startsWith("~") ? resolve(homedir(), value.slice(1).replace(/^[\\/]/, "")) : resolve(value);
  if (explicit) return expand(explicit);
  const fromEnv = (process.env[ARCHIVE_ENV] ?? "").trim();
  if (fromEnv) return expand(fromEnv);
  return join(homedir(), ".ainar", "archive");
};

export const manifestPath = (archive: string, run: string): string => join(archive, `${run}.json`);

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const checkRun = (run: string): string => {
  if (!RUN_ID.test(run)) throw new Error(`'${run}' is not a run id`);
  return run;
};

// --------------------------------------------------------------------------
// Refs
// --------------------------------------------------------------------------

export const PRIVATE_SCHEME = "private://";

/** `private://submissions/<RUN>/<path>` for a file `<path>` under the run's private folder. */
export const refFor = (run: string, relative: string): string => `${PRIVATE_SCHEME}submissions/${run}/${relative}`;

/** A ref split into the run and the path under it, or an error saying why not. */
export const parseRef = (ref: string): { run: string; relative: string; key: string } => {
  const match = /^private:\/\/submissions\/([^/]+)\/(.+)$/.exec(ref);
  if (!match) throw new Error(`'${ref}' is not a private://submissions/<RUN>/… ref`);
  const [, run, relative] = match as unknown as [string, string, string];
  checkRun(run);
  if (relative.split("/").some((part) => part === ".." || part === "." || part === "") || relative.includes("\\")) {
    throw new Error(`'${ref}' climbs out of its run`);
  }
  return { run, relative, key: ref.slice(PRIVATE_SCHEME.length) };
};

/** The store key a ref is kept under: the ref without its scheme. */
export const keyFor = (ref: string): string => parseRef(ref).key;

// --------------------------------------------------------------------------
// Which files may leave
// --------------------------------------------------------------------------

const NAMES_FOLDERS = new Set(["_inbox", "_recordings"]);
const NAMES_FILES = new Set(["uploads.json", "plan.yaml", "fork-activity.json"]);

/** Why a file carries names rather than pseudonyms, or null when it does not. */
export const namesBearing = (relative: string): string | null => {
  const parts = relative.split("/");
  const folder = parts.slice(0, -1).find((part) => NAMES_FOLDERS.has(part));
  if (folder) return `${folder}/ holds files as uploaded, with names`;
  const name = parts[parts.length - 1]!;
  if (NAMES_FILES.has(name)) return `${name} records who is who`;
  return null;
};

// --------------------------------------------------------------------------
// The manifest
// --------------------------------------------------------------------------

export interface ManifestEntry {
  ref: string;
  /** `sha256:<hex>` of the bytes as they were pushed. */
  checksum: string;
  size: number;
  pushedAt: string;
  /** The connection the file was pushed to, by name. */
  connection: string;
  /** Whether a local copy was present when the manifest was last written. */
  local: boolean;
}

export interface Manifest {
  run: string;
  updatedAt: string | null;
  files: ManifestEntry[];
}

export const readManifest = (archive: string, run: string): Manifest => {
  const path = manifestPath(archive, checkRun(run));
  if (!existsSync(path)) return { run, updatedAt: null, files: [] };
  const parsed = JSON.parse(readFileSync(path, "utf-8"));
  return { run, updatedAt: parsed?.updatedAt ?? null, files: Array.isArray(parsed?.files) ? parsed.files : [] };
};

/** Written to a temporary name and renamed: a crash never leaves half a manifest. */
export const writeManifest = (archive: string, manifest: Manifest): void => {
  const path = manifestPath(archive, checkRun(manifest.run));
  mkdirSync(dirname(path), { recursive: true });
  const sorted = { ...manifest, files: [...manifest.files].sort((left, right) => left.ref.localeCompare(right.ref)) };
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(sorted, null, 2) + "\n", "utf-8");
  renameSync(temporary, path);
};

export const entryFor = (manifest: Manifest, ref: string): ManifestEntry | undefined =>
  manifest.files.find((entry) => entry.ref === ref);

const upsert = (manifest: Manifest, entry: ManifestEntry): void => {
  const at = manifest.files.findIndex((existing) => existing.ref === entry.ref);
  if (at >= 0) manifest.files[at] = entry;
  else manifest.files.push(entry);
};

// --------------------------------------------------------------------------
// The local tree
// --------------------------------------------------------------------------

/** `sha256:<hex>`, streamed: a 200 MB scan batch is never held in memory. */
export const sha256File = (path: string): Promise<string> =>
  new Promise((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", fail)
      .on("end", () => done(`sha256:${hash.digest("hex")}`));
  });

/**
 * Every file under the run's private folder, as POSIX paths relative to it.
 * Symbolic links are not followed — what one points at is not this run's —
 * and the temporaries of an interrupted copy are not files yet.
 */
export const walkRun = (submissions: string, run: string): { relative: string; path: string; size: number }[] => {
  const base = join(submissions, checkRun(run));
  const found: { relative: string; path: string; size: number }[] = [];
  const walk = (directory: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".ainar-tmp-") || entry.name.startsWith(".ainar-fetch-")) continue;
      const path = join(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) walk(path, relative);
      else if (entry.isFile()) found.push({ relative, path, size: lstatSync(path).size });
    }
  };
  walk(base, "");
  return found.sort((left, right) => left.relative.localeCompare(right.relative));
};

// --------------------------------------------------------------------------
// Which connection
// --------------------------------------------------------------------------

/** What a run's `syncs:` says about its private files, reduced to what is needed here. */
export interface StorageSync {
  sync_id: string;
  service: string;
  stream: string;
  role: string;
  connection?: string | null;
  enabled?: boolean;
}

/**
 * The store a run's files go to: `--connection`, then the run's
 * `syncs:` entry (`service: storage`, `stream: private-files`), then the one
 * default `storage` connection. Never a guess between two.
 */
export const storageConnection = (
  registry: Registry,
  options: { name?: string | null; syncs?: StorageSync[] } = {},
): Connection => {
  let name = options.name ?? null;
  let from = "--connection";
  if (!name) {
    const sync = (options.syncs ?? []).find(
      (entry) => entry.service === "storage" && entry.stream === "private-files" && entry.enabled !== false,
    );
    if (sync?.connection) {
      name = sync.connection;
      from = `sync ${sync.sync_id}`;
    }
  }
  const found = findConnection(registry, name ? { name } : { type: "storage" });
  if (!found) {
    throw new Error(name ? `${from} names '${name}', and ${registry.path} has no connection by that name` : explainMissing(registry, "storage"));
  }
  if (found.type !== "storage") throw new Error(`${found.name} is a ${found.type} connection, not storage`);
  if (!usable(found)) {
    const first = found.issues.find((issue) => issue.severity === "error");
    throw new Error(`${found.name} cannot be used: ${first?.message ?? "the connection is broken"}`);
  }
  return found;
};

// --------------------------------------------------------------------------
// Status and push
// --------------------------------------------------------------------------

/**
 * Per file: `new` (never pushed to this connection), `changed` (pushed, and
 * different now), `archived` (the manifest holds these bytes), `held`
 * (names-bearing, and the store is not encrypted), `evicted` (archived and no
 * longer here).
 */
export type FileStateName = "new" | "changed" | "archived" | "held" | "evicted";

export interface FileState {
  ref: string;
  relative: string;
  /** Null when there is no local copy. */
  path: string | null;
  size: number;
  checksum: string | null;
  state: FileStateName;
  why?: string;
}

export interface StatusOptions {
  submissions: string;
  archive: string;
  run: string;
  /** The store being pushed to, when known; without one, names-bearing files are held. */
  connection?: Connection | null;
}

export interface RunStatus {
  run: string;
  manifest: Manifest;
  files: FileState[];
}

export const filesStatus = async (options: StatusOptions): Promise<RunStatus> => {
  const { run } = options;
  const manifest = readManifest(options.archive, run);
  const files: FileState[] = [];
  const seen = new Set<string>();
  const encrypted = options.connection?.encrypt === true;

  for (const file of walkRun(options.submissions, run)) {
    const ref = refFor(run, file.relative);
    seen.add(ref);
    const names = namesBearing(file.relative);
    if (names && !encrypted) {
      files.push({ ref, relative: file.relative, path: file.path, size: file.size, checksum: null, state: "held", why: names });
      continue;
    }
    const checksum = await sha256File(file.path);
    const entry = entryFor(manifest, ref);
    const sameStore = !options.connection || entry?.connection === options.connection.name;
    const state: FileStateName =
      !entry || !sameStore ? "new" : entry.checksum === checksum ? "archived" : "changed";
    files.push({ ref, relative: file.relative, path: file.path, size: file.size, checksum, state });
  }
  for (const entry of manifest.files) {
    if (seen.has(entry.ref)) continue;
    files.push({
      ref: entry.ref,
      relative: parseRef(entry.ref).relative,
      path: null,
      size: entry.size,
      checksum: entry.checksum,
      state: "evicted",
    });
  }
  files.sort((left, right) => left.relative.localeCompare(right.relative));
  return { run, manifest, files };
};

export interface PushOptions extends StatusOptions {
  connection: Connection;
  driver: Driver;
  dryRun?: boolean;
  now?: () => string;
  /** Called once per file actually sent (or, in a dry run, that would be). */
  onFile?: (file: FileState, reason: string) => void;
}

export interface PushResult extends RunStatus {
  /** Sent this time, or in a dry run the ones that would be. */
  pushed: { file: FileState; reason: string }[];
  /** Already on the store with these bytes. */
  already: FileState[];
  held: FileState[];
  bytes: number;
}

/**
 * Send what the store lacks. A file the manifest says is archived is still
 * asked after (`head`): a store somebody pruned by hand lacks it, and the
 * manifest must not keep saying otherwise.
 */
export const pushFiles = async (options: PushOptions): Promise<PushResult> => {
  const { connection, driver } = options;
  if (connection.encrypt) {
    throw new Error(
      `${connection.name} says encrypt: true, and encryption is not built yet (BACKLOG E31 STO-5). ` +
        "Nothing was sent. Use a connection with encrypt: false, which holds back the files that carry names.",
    );
  }
  const now = options.now ?? (() => new Date().toISOString());
  const status = await filesStatus(options);
  const manifest = status.manifest;
  const pushed: PushResult["pushed"] = [];
  const already: FileState[] = [];
  let bytes = 0;

  for (const file of status.files) {
    if (file.state === "held" || file.state === "evicted" || !file.path || !file.checksum) continue;
    let reason: string | null =
      file.state === "new" ? "new" : file.state === "changed" ? "changed since it was pushed" : null;
    if (!reason) {
      const stored = await driver.head(keyFor(file.ref));
      if (!stored) reason = "missing from the store";
      else if (stored.size !== file.size) reason = "a different size on the store";
    }
    if (!reason) {
      already.push(file);
      continue;
    }
    pushed.push({ file, reason });
    bytes += file.size;
    options.onFile?.(file, reason);
    if (options.dryRun) continue;

    await driver.put(keyFor(file.ref), file.path);
    const stored = await driver.head(keyFor(file.ref));
    if (!stored || stored.size !== file.size) {
      throw new Error(`${file.relative} did not arrive whole on ${driver.describe}; the manifest was not changed for it`);
    }
    upsert(manifest, {
      ref: file.ref,
      checksum: file.checksum,
      size: file.size,
      pushedAt: now(),
      connection: connection.name,
      local: true,
    });
    manifest.updatedAt = now();
    writeManifest(options.archive, manifest);
  }

  if (!options.dryRun) {
    // Whether each archived file is still here, as of this push.
    let changed = false;
    const present = new Set(status.files.filter((file) => file.path).map((file) => file.ref));
    for (const entry of manifest.files) {
      const local = present.has(entry.ref);
      if (entry.local !== local) {
        entry.local = local;
        changed = true;
      }
    }
    if (changed || pushed.length) {
      manifest.updatedAt = now();
      writeManifest(options.archive, manifest);
    }
  }

  return {
    ...status,
    manifest,
    pushed,
    already,
    held: status.files.filter((file) => file.state === "held"),
    bytes,
  };
};
