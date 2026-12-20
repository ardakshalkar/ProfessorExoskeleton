/**
 * The course's git, kept by the harness (POL-11).
 *
 * A course workspace is a git repository, and until now only the professor
 * committed it — by hand, weeks apart, so a bad change could only be undone
 * back to the last time they remembered. Since 2026-12-19 the harness commits
 * twice over, never with `git add -A` (which once swept 46 MB of backups in):
 *
 * * **the assistant's turn.** When a session's turn starts, the harness notes
 *   which files under `courses/` are uncommitted and what each holds; when the
 *   turn ends, every file under `courses/` that changed in between is one
 *   commit, authored by the assistant, with the session in its trailer. It is
 *   a line in Today's "What I did" with Undo (`git revert`). Decided: at the
 *   end of each turn, so an Undo takes back one step.
 * * **the professor's presses.** What the pane wrote — through its store in
 *   this process, or a CLI command it spawned on a press — is noted by path,
 *   and committed separately as the professor's, before the assistant's
 *   commit and on a timer when no turn is running. Decided: the professor's
 *   pane writes are committed too; their edits by hand are not.
 *
 * What is never committed: anything outside `courses/`, a backup, an
 * `___outdated` folder, a temporary file, or a file over 25 MB. A file the
 * professor had already changed before the turn, that the turn changed again,
 * goes in whole — git commits files, not halves of them. Two sessions working
 * in one workspace at once may each commit the other's file; the first to end
 * takes it. A hand edit saved during a turn reads as the turn's.
 *
 * Only a workspace that is the top of its own repository is committed: one
 * inside another (the sample course inside this code's repository) is left
 * alone. Nothing here pushes. `PROFESSOR_PANE_GIT=0` turns it off.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const MAX_BYTES = 25 * 1024 * 1024;
const SKIP = /(^|\/)(backups?|___outdated[^/]*|\.git)(\/|$)|\.(tmp|bak|swp)$|~$/i;
export const ASSISTANT = "AINAR assistant <assistant@ainar.invalid>";

const git = (cwd, args) =>
  new Promise((done) =>
    execFile(
      "git",
      args,
      { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout, stderr) => done({ ok: !error, stdout: String(stdout ?? ""), stderr: String(stderr || error?.message || "").trim() }),
    ),
  );

const posix = (path) => path.split(sep).join("/");

/** The repository a workspace sits in, and the course folder as a path in it; null when it is not one. */
const REPOS = new Map();
export const repoOf = async (root) => {
  if (REPOS.has(root)) return REPOS.get(root);
  const found = await git(root, ["rev-parse", "--show-toplevel"]);
  const top = found.ok ? resolve(found.stdout.trim()) : null;
  // Both sides spelled the same way: a temp folder may come as an 8.3 short
  // name (ARDAKS~1) while git answers with the long one.
  const real = (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return path;
    }
  };
  // Only a workspace that is its own repository. One inside another (the
  // sample course inside the harness's own code) is that repository's, and
  // nothing here commits to it.
  const own = top && real(top).toLowerCase() === real(root).toLowerCase();
  const value = own ? { top: real(top), scope: "courses" } : null;
  REPOS.set(root, value);
  return value;
};

/** Every uncommitted file under the course folder, and a hash of what it holds now ("-" when gone). */
export const dirty = async (repo) => {
  const status = await git(repo.top, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", repo.scope]);
  const files = new Map();
  if (!status.ok) return files;
  const parts = status.stdout.split("\0");
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index];
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (code.includes("R") || code.includes("C")) index += 1; // the old name follows
    const full = join(repo.top, path);
    let hash = "-";
    try {
      const stat = statSync(full);
      hash = stat.isFile() ? (stat.size > MAX_BYTES ? `big:${stat.size}:${stat.mtimeMs}` : createHash("sha1").update(readFileSync(full)).digest("hex")) : "dir";
    } catch {
      hash = "-";
    }
    files.set(path, hash);
  }
  return files;
};

const committable = (repo, path) => {
  if (SKIP.test(path)) return false;
  try {
    return statSync(join(repo.top, path)).size <= MAX_BYTES;
  } catch {
    return true; // a deletion
  }
};

/** One commit of exactly these paths, whatever else is staged. Returns the commit's id. */
const LOCKS = new Map();
const locked = (top, work) => {
  const next = (LOCKS.get(top) ?? Promise.resolve()).then(work, work);
  LOCKS.set(top, next.catch(() => null));
  return next;
};

export const commitPaths = (repo, paths, message, author = null) =>
  locked(repo.top, async () => {
    if (!paths.length) return { ok: false, error: "nothing to commit" };
    const gitDir = (await git(repo.top, ["rev-parse", "--git-dir"])).stdout.trim();
    const dir = isAbsolute(gitDir) ? gitDir : join(repo.top, gitDir);
    if (["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD"].some((name) => existsSync(join(dir, name)))) {
      return { ok: false, error: "a merge or rebase is in progress in the course's git; nothing was committed" };
    }
    const added = await git(repo.top, ["add", "--all", "--", ...paths]);
    if (!added.ok) return { ok: false, error: added.stderr };
    const made = await git(repo.top, ["commit", "--only", "--quiet", "-m", message, ...(author ? ["--author", author] : []), "--", ...paths]);
    if (!made.ok) return { ok: false, error: made.stderr };
    const head = await git(repo.top, ["rev-parse", "HEAD"]);
    return { ok: true, commit: head.stdout.trim() };
  });

// ---------------------------------------------------------------- the pane's writes

/** Paths (or course folders, ending in "/") the pane wrote, per workspace. Kept across a reload of server/. */
const PANE = (globalThis.__ainarPaneWrites ??= new Map());

/** Note that a press wrote these files (absolute, or relative to the workspace). */
export const notePaneWrite = (root, paths) => {
  if (!root) return;
  const set = PANE.get(root) ?? new Set();
  for (const path of paths ?? []) {
    if (!path) continue;
    const full = isAbsolute(path) ? path : resolve(root, path);
    const slash = /[\\/]$/.test(full);
    let real = full;
    try {
      real = realpathSync.native(full);
    } catch {
      // A file the press removed: kept as it was named.
    }
    set.add(slash && !/[\\/]$/.test(real) ? real + sep : real);
  }
  PANE.set(root, set);
};

/** Around a CLI command spawned on a press: what it changed under `courses/` is the professor's. */
export const aroundPress = async (root, run) => {
  const repo = root && process.env.PROFESSOR_PANE_GIT !== "0" ? await repoOf(root).catch(() => null) : null;
  if (!repo) return run();
  const before = await dirty(repo);
  const result = await run();
  const after = await dirty(repo);
  notePaneWrite(root, [...after].filter(([path, hash]) => before.get(path) !== hash).map(([path]) => join(repo.top, path)));
  return result;
};

/** The courses these paths are in: the folder right under `courses/`. */
export const coursesOf = (repo, paths) => [...new Set(paths.map((path) => path.slice(repo.scope.length + 1).split("/")[0]).filter(Boolean))];

const summary = (repo, paths) => {
  const courses = new Set(coursesOf(repo, paths));
  return `${paths.length} file${paths.length === 1 ? "" : "s"}${courses.size === 1 ? ` in ${[...courses][0]}` : ""}`;
};

const body = (paths, trailers) =>
  [...paths.slice(0, 40).map((path) => `- ${path}`), ...(paths.length > 40 ? [`- and ${paths.length - 40} more`] : []), "", ...trailers].join("\n");

/** Commit what the pane wrote in this workspace, as the professor's. */
export const flushPane = async (root, say = () => {}) => {
  const noted = PANE.get(root);
  if (!noted?.size) return null;
  const repo = await repoOf(root);
  if (!repo) {
    PANE.delete(root);
    return null;
  }
  const now = await dirty(repo);
  const wanted = [...noted].map((path) => posix(relative(repo.top, path)) + (path.endsWith("/") || path.endsWith(sep) ? "/" : ""));
  const paths = [...now.keys()].filter((path) => wanted.some((want) => (want.endsWith("/") ? path.startsWith(want) : path === want)) && committable(repo, path));
  PANE.delete(root);
  if (!paths.length) return null;
  const result = await commitPaths(repo, paths, `Professor (pane): ${summary(repo, paths)}\n\n${body(paths, ["Ainar-Commit: professor"])}`);
  if (!result.ok) say(`professor-pane: the professor's changes were not committed: ${result.error}`);
  return { ...result, paths };
};

// ---------------------------------------------------------------- the harness's own work

/**
 * Around a CLI command the harness runs on its own account — the unattended
 * roster sync (POL-12): what it changed under `courses/` is one commit of the
 * assistant's, with `trailer` saying what it was. A file that was already
 * uncommitted before is left uncommitted — decided 2026-12-20: the
 * professor's own changes are not swept into the harness's commit — and
 * returned in `held` for them to commit.
 *
 * `{ result, commit, paths, held }`; commit is null when nothing was committed.
 */
export const aroundOwn = async (root, run, { message, trailer }) => {
  const repo = root && process.env.PROFESSOR_PANE_GIT !== "0" ? await repoOf(root).catch(() => null) : null;
  if (!repo) return { result: await run(), commit: null, paths: [], held: [] };
  const before = await dirty(repo);
  const result = await run();
  const after = await dirty(repo);
  const changed = [...after].filter(([path, hash]) => before.get(path) !== hash && committable(repo, path)).map(([path]) => path);
  const held = changed.filter((path) => before.has(path));
  const paths = changed.filter((path) => !before.has(path));
  if (!paths.length) return { result, commit: null, paths, held };
  const made = await commitPaths(repo, paths, `${message}: ${summary(repo, paths)}\n\n${body(paths, [`Ainar-Commit: ${trailer}`])}`, ASSISTANT);
  return { result, commit: made.ok ? made.commit : null, error: made.ok ? null : made.error, paths, held };
};

/** Workspaces where an assistant's turn is running now; kept across a reload of server/. */
const TURNS = (globalThis.__ainarTurnRoots ??= new Map());

/** Whether an assistant's turn is running in this workspace (the harness's own work waits for it). */
// A turn that never said it ended (a crash) stops counting after two hours.
/**
 * A session event listener that only keeps `turnRunningIn` true, for a
 * harness whose git keeping is off (`PROFESSOR_PANE_GIT=0`): the schedule
 * still must not write in the middle of a turn.
 */
export const trackTurns = (rootOf) => (session, event) => {
  if (!session?.id || !event) return;
  if (event.type === "turn/start") {
    const root = rootOf(session.id);
    if (root) TURNS.set(session.id, { root, at: Date.now() });
  }
  if (event.type === "turn/end") TURNS.delete(session.id);
};

export const turnRunningIn = (root, now = Date.now()) => [...TURNS.values()].some((turn) => turn.root === root && now - turn.at < 2 * 3_600_000);

// ---------------------------------------------------------------- the assistant's turns

/**
 * `{ turnStart, turnEnd, tick }`. `rootOf(sessionId)` is the session's
 * workspace; `titleOf(sessionId)` its title; `onCommit({root, commit, paths,
 * sessionId, title})` hears of each commit of the assistant's (for "What I
 * did"); `say` logs.
 */
export const createCourseGit = (deps) => {
  const turns = new Map();
  const say = deps.say ?? (() => {});

  const turnStart = async (sessionId) => {
    const root = deps.rootOf(sessionId);
    if (!root) return;
    TURNS.set(sessionId, { root, at: Date.now() });
    const repo = await repoOf(root).catch(() => null);
    if (!repo) return;
    turns.set(sessionId, { root, repo, before: await dirty(repo) });
  };

  const turnEnd = async (sessionId) => {
    TURNS.delete(sessionId);
    const turn = turns.get(sessionId);
    turns.delete(sessionId);
    if (!turn) return null;
    const { root, repo, before } = turn;
    // The professor's presses first, so the assistant's commit holds only its own.
    await flushPane(root, say);
    const after = await dirty(repo);
    const paths = [...after].filter(([path, hash]) => before.get(path) !== hash && committable(repo, path)).map(([path]) => path);
    if (!paths.length) return null;
    const title = deps.titleOf?.(sessionId) || null;
    const message = `Assistant${title ? ` in «${title}»` : ""}: ${summary(repo, paths)}\n\n${body(paths, ["Ainar-Commit: assistant", `Ainar-Session: ${sessionId}`])}`;
    const result = await commitPaths(repo, paths, message, ASSISTANT);
    if (!result.ok) {
      say(`professor-pane: the assistant's turn was not committed: ${result.error}`);
      return result;
    }
    try {
      await deps.onCommit?.({ root, commit: result.commit, paths, courses: coursesOf(repo, paths), sessionId, title });
    } catch (error) {
      say(`professor-pane: committed ${result.commit.slice(0, 7)}, but "What I did" was not told: ${error?.message ?? error}`);
    }
    return { ...result, paths };
  };

  /** Commit the professor's presses in workspaces where no turn is running. */
  const tick = async () => {
    const busy = new Set([...turns.values()].map((turn) => turn.root));
    for (const root of [...PANE.keys()]) if (!busy.has(root)) await flushPane(root, say).catch((error) => say(String(error?.message ?? error)));
  };

  const onSessionEvent = (session, event) => {
    if (!session?.id || !event) return;
    if (event.type === "turn/start") turnStart(session.id).catch((error) => say(String(error?.message ?? error)));
    if (event.type === "turn/end") turnEnd(session.id).catch((error) => say(String(error?.message ?? error)));
  };

  return { turnStart, turnEnd, tick, onSessionEvent };
};

/**
 * Undo one of the assistant's commits: `git revert`. Only a commit the harness
 * made as the assistant's, named by its full id — "What I did" is a file the
 * assistant's shell could write in Claude Code, so the line is not trusted
 * for more than which commit.
 */
export const revertCommit = async (root, commit) => {
  if (!/^[0-9a-f]{40}$/.test(String(commit))) return { ok: false, output: "Not a commit id." };
  const repo = await repoOf(root);
  if (!repo) return { ok: false, output: "The workspace is not a git repository." };
  return locked(repo.top, async () => {
    const message = await git(repo.top, ["log", "-1", "--format=%B", commit]);
    if (!message.ok || !/^Ainar-Commit: assistant$/m.test(message.stdout)) {
      return { ok: false, output: "That is not a commit the harness made for the assistant." };
    }
    const reverted = await git(repo.top, ["revert", "--no-edit", commit]);
    if (reverted.ok) return { ok: true, output: `reverted ${commit.slice(0, 7)}` };
    await git(repo.top, ["revert", "--abort"]);
    return { ok: false, output: `git could not revert it cleanly — a later or uncommitted change touches the same files: ${reverted.stderr.split("\n")[0]}` };
  });
};
