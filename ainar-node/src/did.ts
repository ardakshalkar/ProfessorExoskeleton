/**
 * "What I did" (POL-7): every action taken without the professor in the
 * moment, one line each, with Undo where a real inverse exists.
 *
 * Who writes it: the harness, for what it did itself — a reminder sent under
 * a standing order (orders.ts), a trigger it acted on (triggers.ts). DSH's
 * sandbox keeps the assistant's shell from writing `~/.ainar`, so the line is
 * the harness's account, not the assistant's.
 *
 * Undo is an argv the pane runs as a press (`publish telegram RUN --delete
 * ID --confirm` for a reminder). A line without one says why there is none:
 * nothing is offered that would not actually take the action back.
 *
 * A turn's commit to the course's git (POL-11) is a line whose Undo is
 * `git revert` of that commit, run by the pane (course-git.js). Students
 * the harness's own roster sync added (POL-12) are a line whose Undo is
 * `roster unadd RUN --student …` (server/scheduler.js).
 *
 * One file per run, `~/.ainar/did/<run>.jsonl`, append-only: a line is
 * `{ event: "did", … }` or `{ event: "undone", id, … }`.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ainarFolder } from "./press.ts";

export interface Undo {
  argv: string[];
  /** What the button says: "Delete the message". */
  label: string;
}

export interface Did {
  id: string;
  at: string;
  run: string;
  /** Under whose word: a standing order (its id), and the trigger the harness acted on. */
  /** A standing order, a date's trigger, or (POL-11) the session whose turn it was. */
  by: { order?: string; trigger?: string; session?: string };
  action: string;
  title: string;
  detail: string;
  undo: Undo | null;
  /** Why there is no Undo, when there is none. */
  no_undo?: string;
  undone?: { at: string; ok: boolean; output: string };
}

export const didDir = (): string => ainarFolder("AINAR_DID_DIR", "did");
const file = (run: string): string => join(didDir(), `${run.replace(/[^A-Za-z0-9_-]/g, "_")}.jsonl`);

const append = (run: string, line: Record<string, unknown>): void => {
  mkdirSync(didDir(), { recursive: true });
  appendFileSync(file(run), JSON.stringify(line) + "\n");
};

export const noteDid = (entry: Omit<Did, "id" | "at" | "undone">, now = new Date()): Did => {
  const did: Did = { ...entry, id: `DID-${randomBytes(5).toString("hex").toUpperCase()}`, at: now.toISOString() };
  append(entry.run, { event: "did", ...did });
  return did;
};

export const noteUndone = (run: string, id: string, ok: boolean, output: string, now = new Date()): void =>
  append(run, { event: "undone", id, at: now.toISOString(), ok, output: output.slice(-1000) });

/** A run's lines, newest first. An Undo that failed leaves the line undoable. */
export const didOf = (run: string, limit = 50): Did[] => {
  if (!existsSync(file(run))) return [];
  const byId = new Map<string, Did>();
  for (const raw of readFileSync(file(run), "utf-8").split("\n")) {
    if (!raw.trim()) continue;
    let line: any;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    if (line.event === "did") {
      const { event: _, ...did } = line;
      byId.set(did.id, did as Did);
    } else if (line.event === "undone" && byId.has(line.id)) {
      byId.get(line.id)!.undone = { at: line.at, ok: line.ok, output: line.output };
    }
  }
  return [...byId.values()].reverse().slice(0, limit);
};

export const didById = (run: string, id: string): Did | null => didOf(run, Number.MAX_SAFE_INTEGER).find((did) => did.id === id) ?? null;
