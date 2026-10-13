/**
 * The folder driver (BACKLOG E31 STO-3): any mounted path is a store.
 *
 * An external disk, a NAS share, or a OneDrive or Dropbox folder the desktop
 * client keeps in sync — which is OneDrive with no API work at all. The files
 * land under `<path>/<prefix>/<key>` exactly as named, so a professor can open
 * the archive in Explorer and see what is there.
 *
 * Two refusals, made when the driver is built rather than at the first write:
 *
 * * **Inside a course workspace.** A OneDrive folder is a fine target; the
 *   course workspace in it is not. Its files are the course, it is often a git
 *   repository, and a scan copied into it is a name one commit away from
 *   being published. Any directory at or above the target that holds
 *   `courses/` is a workspace, by the same walk the CLI uses to find one.
 * * **Overlapping the submissions folder.** Archiving into the tree being
 *   archived grows it on every push; a store around it maps a key onto the
 *   file it came from.
 *
 * A write goes to a temporary name beside its target and is renamed into
 * place, so a store never holds half a file under the real name — an
 * interrupted push leaves a stray `.ainar-tmp-*` the next one ignores, and a
 * reader never sees a truncated PDF.
 */

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { type Connection, storagePath } from "../connections/index.ts";
import { workspaceRootFor } from "../workspace.ts";
import { type Driver, type DriverContext, type StoredObject, checkKey } from "./driver.ts";

const TEMP_PREFIX = ".ainar-tmp-";

/** Whether `child` is `parent` or under it. Case-blind on Windows, where the filesystem is. */
export const isInside = (child: string, parent: string): boolean => {
  const fold = (value: string): string => (process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value));
  const path = relative(fold(parent), fold(child));
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
};

/** Copy to a temporary name beside `to`, then rename: all or nothing. */
export const copyAtomic = (from: string, to: string): void => {
  mkdirSync(dirname(to), { recursive: true });
  const temporary = join(dirname(to), `${TEMP_PREFIX}${randomBytes(6).toString("hex")}`);
  try {
    copyFileSync(from, temporary);
    renameSync(temporary, to);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
};

export class FolderDriver implements Driver {
  readonly root: string;
  readonly describe: string;

  constructor(root: string, context: DriverContext = {}) {
    this.root = resolve(root);
    const workspace = workspaceRootFor(this.root);
    if (workspace) {
      throw new Error(
        `${this.root} is inside the course workspace ${workspace}. Private files never go into a ` +
          "workspace; point the store at a folder outside it.",
      );
    }
    if (context.workspaceRoot && isInside(this.root, context.workspaceRoot)) {
      throw new Error(
        `${this.root} is inside the course workspace ${resolve(context.workspaceRoot)}. Private files ` +
          "never go into a workspace; point the store at a folder outside it.",
      );
    }
    // Either way round is a loop: inside it, every push grows the tree; around
    // it (`~/.ainar` as the store), a key lands on the very file it came from.
    if (context.submissions && (isInside(this.root, context.submissions) || isInside(context.submissions, this.root))) {
      throw new Error(`${this.root} overlaps the submissions folder ${resolve(context.submissions)} it would archive`);
    }
    this.describe = `folder ${this.root}`;
  }

  static forConnection(connection: Connection, context: DriverContext = {}): FolderDriver {
    const path = storagePath(connection);
    if (!path) throw new Error(`${connection.name} is a folder store with no path`);
    const root = connection.prefix ? join(path, ...connection.prefix.split("/").filter(Boolean)) : path;
    return new FolderDriver(root, context);
  }

  private pathOf(key: string): string {
    return join(this.root, ...checkKey(key).split("/"));
  }

  async put(key: string, from: string): Promise<void> {
    copyAtomic(from, this.pathOf(key));
  }

  async get(key: string, to: string): Promise<boolean> {
    const path = this.pathOf(key);
    if (!existsSync(path)) return false;
    copyAtomic(path, to);
    return true;
  }

  async head(key: string): Promise<StoredObject | null> {
    const path = this.pathOf(key);
    try {
      const stat = statSync(path);
      return stat.isFile() ? { key, size: stat.size } : null;
    } catch {
      return null;
    }
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const start = prefix ? this.pathOf(prefix.replace(/\/+$/, "")) : this.root;
    const found: StoredObject[] = [];
    const walk = (directory: string): void => {
      let entries;
      try {
        entries = readdirSync(directory, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(TEMP_PREFIX)) continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) {
          found.push({ key: relative(this.root, path).split(/[\\/]/).join("/"), size: statSync(path).size });
        }
      }
    };
    walk(start);
    return found.sort((left, right) => left.key.localeCompare(right.key));
  }

  async delete(key: string): Promise<void> {
    rmSync(this.pathOf(key), { force: true });
  }
}
