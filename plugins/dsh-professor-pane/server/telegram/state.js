/**
 * What the Telegram control keeps (TGC, E47).
 *
 * On disk, under `~/.ainar/telegram/`, written by the harness process only:
 *
 *   owner.json   the one Telegram account the bot answers, once paired
 *   offset.json  the last update read, so a restart does not replay the day
 *
 * In memory, on `globalThis` so a reload of `server/` keeps it, and gone on
 * restart on purpose:
 *
 *   the pairing code the pane showed, good for ten minutes and once
 *   the poller's status line, for the pane to show
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ainarHome } from "@ainar/core/src/press.ts";

const SYMBOL = Symbol.for("professor-pane.telegram");
export const SHARED = (globalThis[SYMBOL] ??= { pairing: null, status: { state: "off", detail: null }, bot: null });
/** owner.json as last read or written, by path: the feed asks on every event, the disk is asked once. */
SHARED.owners ??= new Map();

export const PAIRING_TTL_MS = 10 * 60_000;

const dir = (base) => base ?? join(ainarHome(), "telegram");

const readJson = (path) => {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null;
  } catch {
    return null;
  }
};

const writeJson = (path, value) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
};

/** The paired account, read from disk once and kept. `base` is for tests. */
export const ownerStore = (base = null) => {
  const path = join(dir(base), "owner.json");
  return {
    read: () => {
      if (!SHARED.owners.has(path)) {
        const owner = readJson(path);
        SHARED.owners.set(path, owner && Number.isInteger(owner.id) ? owner : null);
      }
      return SHARED.owners.get(path);
    },
    write: (owner) => {
      writeJson(path, owner);
      SHARED.owners.set(path, owner);
    },
    clear: () => {
      rmSync(path, { force: true });
      SHARED.owners.set(path, null);
    },
  };
};

export const offsetStore = (base = null) => {
  const path = join(dir(base), "offset.json");
  return {
    read: () => Number(readJson(path)?.offset ?? 0) || 0,
    write: (offset) => writeJson(path, { offset }),
  };
};

/** A fresh code for the pane to show, replacing any earlier one. */
export const newPairingCode = (now = Date.now()) => {
  const code = randomBytes(6).toString("base64url").replace(/[-_]/g, "x");
  SHARED.pairing = { code, expires: now + PAIRING_TTL_MS };
  return SHARED.pairing;
};

/** Whether `code` is the one shown, still in time; it is spent either way it matches. */
export const pairing = {
  take: (code, now = Date.now()) => {
    const pending = SHARED.pairing;
    if (!pending || typeof code !== "string" || code !== pending.code) return false;
    SHARED.pairing = null;
    return now <= pending.expires;
  },
};
