/**
 * A store's bytes, and nothing else (BACKLOG E31).
 *
 * A driver moves files between this machine and one `storage` connection: it
 * puts, gets, heads, lists and deletes by key. Everything a professor would
 * want to be identical across a USB disk, an S3 bucket and Google Drive —
 * hashing, the manifest, which files may leave the machine, encryption — is
 * kept out of here and lives once in `archive.ts` and `resolve.ts`.
 *
 * Paths, not buffers, at the seam: a scan batch reaches 200 MB, and a driver
 * that can stream should not be handed the whole file in memory to do it.
 *
 * Keys are POSIX and relative: `submissions/<RUN>/<ASSESSMENT>/<STUDENT>/scan.pdf`,
 * the same words a `private://` ref uses after its scheme. A key that climbs
 * (`..`) or is absolute is refused here, so no driver has to think about it.
 */

export interface StoredObject {
  key: string;
  size: number;
}

export interface Driver {
  /** Where this store is, for a person: `folder D:\ainar-archive`. */
  readonly describe: string;
  /** Copy a local file to `key`, replacing what is there. All or nothing. */
  put(key: string, from: string): Promise<void>;
  /** Copy `key` to a local file, replacing it. All or nothing. False when the store has no such key. */
  get(key: string, to: string): Promise<boolean>;
  head(key: string): Promise<StoredObject | null>;
  /** Every key under a prefix, recursively. */
  list(prefix: string): Promise<StoredObject[]>;
  delete(key: string): Promise<void>;
}

/** A key as the store sees it, checked. */
export const checkKey = (key: string): string => {
  const parts = key.split("/");
  if (!key || key.startsWith("/") || /^[A-Za-z]:/.test(key) || key.includes("\\") || parts.some((part) => part === ".." || part === "." || part === "")) {
    throw new Error(`'${key}' is not a store key: relative, forward slashes, no '..'`);
  }
  return key;
};

export interface DriverContext {
  /** The course workspace the command runs in. A folder store inside it is refused. */
  workspaceRoot?: string | null;
  /** The private submissions folder. A folder store inside it would archive into itself. */
  submissions?: string | null;
}
