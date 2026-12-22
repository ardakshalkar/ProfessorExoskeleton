/**
 * The spot check before Accept all (EVA-7): a few suggested marks, drawn at
 * random, that the professor marks without seeing the suggestion. Those few
 * say how often the grader and the professor agree, which a bulk accept
 * cannot.
 *
 * * **The draw** is made once per answer, on the professor's press, and never
 *   again: each draw keeps its seed, the answers it was drawn from and the
 *   ones it picked, so it can be repeated from the file and cannot be
 *   re-rolled. Answers that get a suggestion later were in no earlier draw, so
 *   they get a small draw of their own.
 * * **Eligible** is an undecided answer with a grader's or a group's
 *   suggestion. A blank's zero is nobody's suggestion.
 * * **Skipping** is allowed, and is kept on the draw with how many picks were
 *   still waiting.
 *
 * `spot-check.yaml` sits beside `groups.yaml` in the private folder: a working
 * note about the marking, not a record of the course. The marks themselves are
 * ordinary decisions, `decided_via: sample` (grade-board.ts), and that is what
 * the rate reads (acceptance.ts).
 */

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import type { ScanPlace } from "./scans.ts";

export interface AnswerKey {
  item: string;
  student: string;
}

export interface SpotDraw {
  seed: string;
  drawn_at: string;
  drawn_by: string;
  /** Every answer it was drawn from: item id to students. */
  pool: Record<string, string[]>;
  picks: AnswerKey[];
  skipped?: { at: string; by: string; waiting: number };
}

export interface SpotCheckFile {
  assessment_id: string;
  draws: SpotDraw[];
}

const HEADER =
  "# PRIVATE — the spot check before Accept all (EVA-7): answers drawn at random\n" +
  "# for the professor to mark before seeing the suggestion. Written by\n" +
  "# `ainar grade spot-check`; the seed and the pool repeat the draw.\n\n";

/** No assessment asks for more than this many at first. */
export const SPOT_CHECK_SIZE = 10;
/** A small pool is not marked whole: at most one in four. */
const ONE_IN = 4;
/** What a later draw takes once the first has its ten. */
const LATER = 2;

export const spotCheckPath = (place: ScanPlace): string => join(place.base, "spot-check.yaml");

export const readSpotCheck = (place: ScanPlace): SpotCheckFile | null => {
  const path = spotCheckPath(place);
  if (!existsSync(path)) return null;
  const parsed = parseYaml(readFileSync(path, "utf-8")) ?? {};
  return { assessment_id: String(parsed.assessment_id ?? ""), draws: Array.isArray(parsed.draws) ? parsed.draws : [] };
};

export const writeSpotCheck = (place: ScanPlace, file: SpotCheckFile): void => {
  // Homework graded without scans has no private folder yet.
  mkdirSync(place.base, { recursive: true });
  writeFileSync(spotCheckPath(place), HEADER + stringifyYaml(file, { lineWidth: 100 }), "utf-8");
};

export const answerKey = (item: string, student: string): string => `${item}|${student}`;

/** Every answer some draw has already had the chance to pick. */
export const coveredBy = (file: SpotCheckFile | null): Set<string> =>
  new Set(
    (file?.draws ?? []).flatMap((draw) =>
      Object.entries(draw.pool ?? {}).flatMap(([item, students]) => students.map((student) => answerKey(item, student))),
    ),
  );

/** How many to draw from `pool` answers when `picked` were drawn before, out of `covered`. */
export const drawSize = (pool: number, covered = 0, picked = 0): number => {
  if (!pool) return 0;
  const share = Math.ceil(pool / ONE_IN);
  const target = Math.min(SPOT_CHECK_SIZE, Math.ceil((pool + covered) / ONE_IN));
  return Math.min(share, picked ? Math.max(LATER, target - picked) : target);
};

/** The picks a seed makes: the lowest hashes, so the order of the pool does not matter. */
export const pick = (seed: string, pool: AnswerKey[], size: number): AnswerKey[] =>
  pool
    .map((entry) => ({ entry, rank: createHash("sha256").update(`${seed}|${answerKey(entry.item, entry.student)}`).digest("hex") }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .slice(0, size)
    .map(({ entry }) => ({ item: entry.item, student: entry.student }));

/** Add a draw over the eligible answers no draw has covered. Refuses when there are none: a draw is not re-rolled. */
export const drawSpotCheck = (options: {
  file: SpotCheckFile | null;
  assessmentId: string;
  eligible: AnswerKey[];
  by: string;
  at: string;
  seed?: string;
}): SpotCheckFile => {
  const { file, assessmentId, eligible, by, at } = options;
  const covered = coveredBy(file);
  const fresh = eligible.filter((entry) => !covered.has(answerKey(entry.item, entry.student)));
  if (!fresh.length) {
    throw new Error(
      covered.size
        ? "the spot check is already drawn, and it is not drawn twice"
        : `${assessmentId} has no suggested marks waiting to draw from`,
    );
  }
  const draws = file?.draws ?? [];
  const picked = draws.reduce((sum, draw) => sum + draw.picks.length, 0);
  const seed = options.seed ?? randomBytes(8).toString("hex");
  const pool: Record<string, string[]> = {};
  for (const entry of fresh) (pool[entry.item] ??= []).push(entry.student);
  for (const students of Object.values(pool)) students.sort();
  const picks = pick(seed, fresh, drawSize(fresh.length, covered.size, picked));
  return { assessment_id: assessmentId, draws: [...draws, { seed, drawn_at: at, drawn_by: by, pool, picks }] };
};

/** Go on without the picks still waiting, and say so on every draw that has some. */
export const skipSpotCheck = (file: SpotCheckFile, waiting: Set<string>, by: string, at: string): SpotCheckFile => ({
  ...file,
  draws: file.draws.map((draw) => {
    const left = draw.picks.filter((entry) => waiting.has(answerKey(entry.item, entry.student))).length;
    return left && !draw.skipped ? { ...draw, skipped: { at, by, waiting: left } } : draw;
  }),
});
