/**
 * Who is asking (GRD-3, POL-2): the commands the policy holds to a press
 * (policy.ts, `enforced: "press"`) run on the professor's word, and this is
 * where the CLI tells that word from the assistant's.
 *
 * One road is the professor's: **a press in the pane.** The harness signs the
 * command line it spawns, with an Ed25519 key it makes at start and keeps in
 * memory. Only the public half is written down, under `~/.ainar/press/`, one
 * file per running harness. A press names its argv, the hash of what it
 * writes to stdin and when; the CLI checks all three. The word from chat
 * (POL-5) will be the second road.
 *
 * The professor's own terminal used to be one, told apart by the absence of
 * the marks an assistant's shell sets (`DSH_SHELL`, `CLAUDECODE`, …). An
 * assistant can unset those, so since POL-16 (2026-12-18) the terminal is no
 * road: a professor at a terminal presses in the pane. The marks are still
 * read, to say why a command was refused.
 *
 * Where the keys are is not the environment's to say freely. `~/.ainar` is
 * found from the operating system's account, not from `HOME` or
 * `USERPROFILE`. `AINAR_PRESS_DIR` is honoured only when it names a folder
 * inside that `~/.ainar`, which is where tests put theirs. Anywhere else, an
 * assistant could point the CLI at a key it wrote itself. Inside, it gains
 * nothing: a key it could write there it could write into `press/` too.
 *
 * What this does not stop, said plainly: a process of this user that writes
 * a public key of its own into the real `~/.ainar/press/`. Under DSH's
 * sandbox that write is refused; under Claude Code it is POL-13's hook to
 * stop.
 */

import { createHash, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";

import { actionForArgv, cliLabel, mayRun, type Action } from "./policy.ts";

/**
 * Set by an assistant's shell on every command it runs. One name per harness;
 * a harness not listed here is told apart only by its lack of a terminal.
 */
export const AGENT_MARKS: Readonly<Record<string, string>> = {
  DSH_SHELL: "DSH's shell (dsh-terminal-bash)",
  CLAUDECODE: "Claude Code's shell",
  AI_AGENT: "an agent that names itself (AI_AGENT)",
  CODEX_SANDBOX: "Codex's sandbox",
  GEMINI_CLI: "Gemini CLI's shell",
  CURSOR_AGENT: "Cursor's agent",
};

/** How long a press stays good after the harness signs it. */
export const PRESS_TTL_MS = 5 * 60_000;

/**
 * The account's own home, from the operating system rather than `HOME` or
 * `USERPROFILE`, which any process can set for the commands it runs.
 */
export const accountHome = (): string => userInfo().homedir;

/** `~/.ainar`, from the operating system's account. */
export const ainarHome = (): string => join(accountHome(), ".ainar");

/**
 * A folder under `~/.ainar`: `fallback`, or the one `env[name]` names if
 * that lies strictly inside `~/.ainar` (POL-2). An override that leaves it is
 * ignored, not obeyed.
 */
export const ainarFolder = (name: string, fallback: string, env: NodeJS.ProcessEnv = process.env): string => {
  const home = ainarHome();
  const asked = env[name];
  if (asked) {
    const path = resolve(asked);
    const inside = relative(home, path);
    if (inside && !inside.startsWith("..") && !isAbsolute(inside)) return path;
  }
  return join(home, fallback);
};

/** Where running harnesses leave the public half of their press key. */
export const pressDir = (): string => ainarFolder("AINAR_PRESS_DIR", "press");

/**
 * The commands whose run is the professor's word and that a press must carry:
 * a grade decided, held, curved or sent. Read from the policy (policy.ts),
 * where they are the `word` actions with `enforced: "press"`. The name it
 * returns is what the refusal says.
 */
export const decidesOrSends = (argv: readonly string[]): string | null => {
  const action = actionForArgv(argv);
  // Asked as if nothing carried the word: what it would refuse needs a press or a grant.
  return action && action.level === "word" && !mayRun(action, null).ok ? cliLabel(action) : null;
};

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const message = (press: { at: number; argv: string[]; input: string }): Buffer =>
  Buffer.from(JSON.stringify({ v: 1, at: press.at, argv: press.argv, input: press.input }));

// --------------------------------------------------------------------------
// The harness's half
// --------------------------------------------------------------------------

let mine: { privateKey: KeyObject; id: string } | null = null;

/** Whether a harness that wrote a key file is still running. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * This process's press key, made on first use. The public half is written
 * under `pressDir()` as `<pid>-<id>.pub` and removed on exit; files left by a
 * harness that is no longer running are removed here.
 */
const pressKey = (): { privateKey: KeyObject; id: string } => {
  if (mine) return mine;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const id = sha256(pem).slice(0, 16);
  const dir = pressDir();
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    const pid = Number(name.split("-")[0]);
    if (name.endsWith(".pub") && Number.isInteger(pid) && pid !== process.pid && !alive(pid)) {
      try {
        unlinkSync(join(dir, name));
      } catch {
        // Another harness removed it first.
      }
    }
  }
  const file = join(dir, `${process.pid}-${id}.pub`);
  writeFileSync(file, pem, { mode: 0o600 });
  process.once("exit", () => {
    try {
      unlinkSync(file);
    } catch {
      // Already gone.
    }
  });
  mine = { privateKey, id };
  return mine;
};

/**
 * The environment variable that makes a spawned `ainar …` the professor's
 * press: this argv (exactly what follows the script path), this stdin, now.
 */
export const signPress = (argv: string[], input: string | null = null, at = Date.now()): string => {
  const key = pressKey();
  const press = { at, argv, input: sha256(input ?? "") };
  const sig = sign(null, message(press), key.privateKey).toString("base64");
  return Buffer.from(JSON.stringify({ ...press, key: key.id, sig })).toString("base64url");
};

/**
 * Sign any record with this harness's press key: what the professor said in
 * chat (POL-5, word.ts) carries the same guarantee as a press. The signature
 * covers the record's JSON exactly as given.
 */
export const signRecord = (record: object): { key: string; sig: string } => {
  const key = pressKey();
  return { key: key.id, sig: sign(null, Buffer.from(JSON.stringify(record)), key.privateKey).toString("base64") };
};

/** Whether `sig` is a running harness's signature of `record`. */
export const signedByHarness = (record: object, key: string, sig: string): boolean => {
  const known = knownKeys().get(key);
  if (!known || typeof sig !== "string") return false;
  try {
    return verify(null, Buffer.from(JSON.stringify(record)), known, Buffer.from(sig, "base64"));
  } catch {
    return false;
  }
};

// --------------------------------------------------------------------------
// The CLI's half
// --------------------------------------------------------------------------

/** The public keys of the harnesses running now, by id. */
const knownKeys = (): Map<string, KeyObject> => {
  const keys = new Map<string, KeyObject>();
  const dir = pressDir();
  if (!existsSync(dir)) return keys;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".pub")) continue;
    const path = join(dir, name);
    try {
      if (!statSync(path).isFile()) continue;
      keys.set(name.slice(0, -4).split("-").slice(1).join("-"), createPublicKey(readFileSync(path, "utf-8")));
    } catch {
      // An unreadable or half-written file is no key.
    }
  }
  return keys;
};

export interface Asker {
  /**
   * `press`; `grant`, the professor's word from chat (word.ts); or null when
   * the professor's word is not on the command.
   */
  via: "press" | "grant" | null;
  /** For a grant: the id of the professor's message it was read from. */
  grantedBy?: string;
  /** For a press: the hash of the stdin it was signed with. */
  input?: string;
  /** Why not, in a sentence, when `via` is null. */
  why?: string;
}

/**
 * The line a refusal ends with, for the harness to read out of the
 * assistant's tool result and put to the professor as a card (TGC-4, E47):
 * the command as asked, without `--root`, which the harness sets to the
 * session's own workspace. Anyone can print such a line — it is a proposal,
 * and proposing is free. What runs is decided by the professor's tap on a
 * card the harness built from it, never by the line.
 */
export const WORD_REQUEST = "ainar-word-request:";

export const wordRequestLine = (argv: string[]): string => {
  const kept: string[] = [];
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--root") {
      at += 1;
      continue;
    }
    kept.push(argv[at]!);
  }
  return `${WORD_REQUEST} ${Buffer.from(JSON.stringify({ argv: kept })).toString("base64url")}`;
};

/** The argv a request line carries, or null. */
export const readWordRequest = (text: string): string[] | null => {
  const found = new RegExp(`${WORD_REQUEST} ([A-Za-z0-9_-]+)`).exec(text);
  if (!found) return null;
  try {
    const argv = JSON.parse(Buffer.from(found[1]!, "base64url").toString("utf-8"))?.argv;
    return Array.isArray(argv) && argv.every((word) => typeof word === "string") ? argv : null;
  } catch {
    return null;
  }
};

/**
 * Whether a press signed for `signed` covers `argv`: the same command line,
 * or a command `sync run RUN … --confirm` hands its work to (`lms push`, …),
 * which the sync spawns with the press it was given.
 */
const covers = (signed: string[], argv: string[]): boolean => {
  if (signed.length === argv.length && signed.every((word, at) => word === argv[at])) return true;
  // The pane spawns a sync as `sync run RUN SYNC …`.
  const [command, sub, runId] = signed;
  return command === "sync" && sub === "run" && signed.includes("--confirm") && Boolean(runId) && argv.includes(runId!);
};

/** Whether `env` carries a press that covers `argv`, and the stdin hash it names. */
export const pressFor = (argv: string[], env: NodeJS.ProcessEnv, now = Date.now()): Asker => {
  const raw = env.AINAR_PRESS;
  if (!raw) return { via: null, why: "no press from the pane" };
  let press: { at: number; argv: string[]; input: string; key: string; sig: string };
  try {
    press = JSON.parse(Buffer.from(raw, "base64url").toString("utf-8"));
  } catch {
    return { via: null, why: "the press could not be read" };
  }
  if (!Array.isArray(press.argv) || typeof press.at !== "number" || typeof press.sig !== "string") {
    return { via: null, why: "the press could not be read" };
  }
  if (now - press.at > PRESS_TTL_MS || press.at - now > 60_000) return { via: null, why: "the press is older than five minutes" };
  if (!covers(press.argv, argv)) return { via: null, why: "the press was for another command" };
  const key = knownKeys().get(press.key);
  if (!key) return { via: null, why: "the press was signed by no harness running now" };
  if (!verify(null, message(press), key, Buffer.from(press.sig, "base64"))) return { via: null, why: "the press's signature does not hold" };
  return { via: "press", input: press.input };
};

/** The assistant shell this environment says it is, or null. */
export const agentMark = (env: NodeJS.ProcessEnv): string | null => {
  const name = Object.keys(AGENT_MARKS).find((key) => env[key] !== undefined && env[key] !== "");
  return name ? `${AGENT_MARKS[name]} (${name} is set)` : null;
};

/**
 * Whether this command carries the professor's press. A terminal is not
 * enough, whoever sits at it (POL-16): the reason names the assistant's shell
 * when the environment says it is one.
 */
export const whoIsAsking = (argv: string[], env: NodeJS.ProcessEnv = process.env, now = Date.now()): Asker => {
  const pressed = pressFor(argv, env, now);
  if (pressed.via) return pressed;
  const mark = agentMark(env);
  return { via: null, why: mark ? `it was run from ${mark}, with ${pressed.why}` : pressed.why };
};

/** Whether stdin read by a pressed command is what the press was signed with. */
export const sameInput = (asker: Asker, text: string): boolean => asker.via !== "press" || asker.input === sha256(text);

/**
 * The refusal a command held to the professor's word prints, or null when it
 * may run. Chat is offered only for an action the policy lets chat order.
 */
export const refusal = (what: string, asker: Asker, action: Action | null = actionForArgv(what.split(" "))): string | null =>
  asker.via
    ? null
    : `ainar ${what}${action ? ` (${action.title.charAt(0).toLowerCase()}${action.title.slice(1)})` : ""} ` +
      `runs only on the professor's word: pressed in the pane, ` +
      `confirmed on the card the harness sends to their Telegram` +
      `${!action || action.chat ? ", or asked for in chat by name" : ""}. Not run: ${asker.why}.`;
