/**
 * What each teacher may spend on the assistant (APP-3).
 *
 * One token is the price of one uncached input token of Claude Opus 5.6, so a
 * balance means the same whichever model answers: a reply costs five a token
 * there, a cached prefix a twentieth.
 *
 * Every call to the model goes `reserve` → call → `settle` (or `release` when
 * there was no answer to pay for). The reservation is committed before the
 * call and is as much as the call can cost, so two at once cannot spend the
 * same tokens. One left behind by a crash stops counting after STALE.
 */

import { type SqlPool, asOwner } from "./store.ts";

/** Dollars per million tokens, prices of 2026-12. A cache write is the five-minute one; `maker/model` is on OpenRouter. */
export const PRICES: Record<string, { input: number; output: number; read: number; write: number }> = {
  "claude-opus-5-6": { input: 4, output: 20, read: 0.2, write: 5 },
  "claude-sonnet-5-6": { input: 2, output: 10, read: 0.1, write: 2.5 },
  "meta/muse-glimmer-1.5": { input: 0.3, output: 1.2, read: 0.04, write: 0.3 },
};

const DOLLARS_PER_MILLION = 4;

/** Longer than a call can run, retries included (assistant.ts sets both). */
const STALE = "20 minutes";

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

const priceOf = (model: string) => {
  const price = PRICES[model];
  if (!price) throw new Error(`no price for the model ${model}; add it to PRICES in allowance.ts before using it`);
  return price;
};

/** What a call cost, in the app's tokens. Rounded up: never less than it was. */
export const costOf = (model: string, usage: Usage): number => {
  const price = priceOf(model);
  const dollars =
    usage.input_tokens * price.input +
    usage.output_tokens * price.output +
    (usage.cache_read_input_tokens ?? 0) * price.read +
    (usage.cache_creation_input_tokens ?? 0) * price.write;
  return Math.ceil(dollars / DOLLARS_PER_MILLION);
};

export interface Account {
  balance: number;
  monthly: number;
}

/** The balance as the ledger has it. Refills first when the month is new. */
export const accountOf = async (pool: SqlPool, teacherId: string, now = new Date()): Promise<Account> => {
  await refill(pool, teacherId, now);
  const found = await pool.query<any>("SELECT balance, monthly_tokens FROM app.accounts WHERE teacher_id = $1", [teacherId]);
  return { balance: Number(found.rows[0]?.balance ?? 0), monthly: Number(found.rows[0]?.monthly_tokens ?? 0) };
};

/**
 * Once a month (UTC), up to the monthly amount: what is left over is not added
 * to, and tokens granted above it are not taken away.
 */
export const refill = (pool: SqlPool, teacherId: string, now = new Date()): Promise<void> =>
  asOwner(pool, async (client) => {
    const key = `refill:${now.toISOString().slice(0, 7)}`;
    const account = await client.query<any>(
      "SELECT balance, monthly_tokens FROM app.accounts WHERE teacher_id = $1 FOR UPDATE",
      [teacherId],
    );
    if (!account.rows[0]) return;
    const tokens = Math.max(0, Number(account.rows[0].monthly_tokens) - Number(account.rows[0].balance));
    const entry = await client.query(
      "INSERT INTO app.ledger (teacher_id, tokens, kind, key) VALUES ($1, $2, 'refill', $3) ON CONFLICT DO NOTHING RETURNING id",
      [teacherId, tokens, key],
    );
    if (entry.rows.length) await client.query("UPDATE app.accounts SET balance = balance + $2 WHERE teacher_id = $1", [teacherId, tokens]);
  });

/** Tokens given by whoever runs the bot, on top of this month's refill: that comes first, or it would add so much less. */
export const grant = async (pool: SqlPool, teacherId: string, tokens: number, now = new Date()): Promise<void> => {
  await refill(pool, teacherId, now);
  await asOwner(pool, async (client) => {
    await client.query("INSERT INTO app.ledger (teacher_id, tokens, kind) VALUES ($1, $2, 'grant')", [teacherId, tokens]);
    await client.query("UPDATE app.accounts SET balance = balance + $2 WHERE teacher_id = $1", [teacherId, tokens]);
  });
};

export interface Reservation {
  id: string;
  /** The longest reply the balance can pay for, at most what was asked. */
  maxTokens: number;
}

/**
 * Set aside what a call can cost: `inputTokens` (an upper estimate) and a reply
 * of up to `wanted` tokens, or as long a one as the balance allows. Null when
 * not even a reply of `least` can be paid for, and then no call is made. The
 * part `keep` of the monthly amount is left untouched (students' calls).
 */
export const reserve = (
  pool: SqlPool,
  teacherId: string,
  model: string,
  { inputTokens, wanted, least, keep = 0 }: { inputTokens: number; wanted: number; least: number; keep?: number },
): Promise<Reservation | null> =>
  asOwner(pool, async (client) => {
    // The lock is what makes two calls at once see each other's reservation.
    const account = await client.query<any>("SELECT balance, monthly_tokens FROM app.accounts WHERE teacher_id = $1 FOR UPDATE", [teacherId]);
    if (!account.rows[0]) return null;
    const held = await client.query<any>(
      `SELECT coalesce(sum(tokens), 0) AS tokens FROM app.reservations
        WHERE teacher_id = $1 AND created_at > now() - interval '${STALE}'`,
      [teacherId],
    );
    const free = Number(account.rows[0].balance) - Number(held.rows[0].tokens) - Math.ceil(Number(account.rows[0].monthly_tokens) * keep);
    // The whole prompt may be written to the cache, the dearest way to read it.
    const input = costOf(model, { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: inputTokens });
    const perReplyToken = priceOf(model).output / DOLLARS_PER_MILLION;
    const maxTokens = Math.min(wanted, Math.floor((free - input) / perReplyToken));
    if (maxTokens < least) return null;
    const made = await client.query<any>("INSERT INTO app.reservations (teacher_id, tokens) VALUES ($1, $2) RETURNING id", [
      teacherId,
      input + Math.ceil(maxTokens * perReplyToken),
    ]);
    return { id: made.rows[0].id, maxTokens };
  });

/** The call is over: write what it cost and let the rest go. `by` notes on whose behalf, when not the teacher's own. */
export const settle = (pool: SqlPool, teacherId: string, reservation: Reservation, model: string, usage: Usage, by?: string): Promise<number> =>
  asOwner(pool, async (client) => {
    const tokens = costOf(model, usage);
    // The account first, as reserve and refill do: one order of locks. No
    // account means the teacher erased it during the call, and nothing is written.
    const account = await client.query("SELECT 1 FROM app.accounts WHERE teacher_id = $1 FOR UPDATE", [teacherId]);
    if (!account.rows.length) return tokens;
    await client.query("DELETE FROM app.reservations WHERE id = $1", [reservation.id]);
    await client.query("INSERT INTO app.ledger (teacher_id, tokens, kind, model, usage) VALUES ($1, $2, 'use', $3, $4)", [
      teacherId,
      -tokens,
      model,
      JSON.stringify(by ? { ...usage, by } : usage),
    ]);
    await client.query("UPDATE app.accounts SET balance = balance - $2 WHERE teacher_id = $1", [teacherId, tokens]);
    return tokens;
  });

/** What students spent this calendar month (UTC). */
export const spentByStudents = async (pool: SqlPool, teacherId: string, now: Date): Promise<number> =>
  Number(
    (
      await pool.query<any>(
        `SELECT coalesce(-sum(tokens), 0) AS tokens FROM app.ledger
          WHERE teacher_id = $1 AND usage->>'by' = 'students' AND at >= $2::date`,
        [teacherId, `${now.toISOString().slice(0, 7)}-01`],
      )
    ).rows[0].tokens,
  );

export const release = (pool: SqlPool, reservation: Reservation) =>
  pool.query("DELETE FROM app.reservations WHERE id = $1", [reservation.id]);
