/**
 * A student's own page from a messenger (BACKLOG E49, MYC-4b).
 *
 * A Telegram account says nothing about which student it is. So it is tied
 * once to an address on the class list: the student signs in with Google in a
 * browser, and presses a link there that opens the bot in their own Telegram
 * and says a word made for them. The word goes from the student's browser to
 * the chat, never the other way: a link from a chat that asked for a sign-in
 * could be somebody else's chat, and would give that person the marks.
 *
 * After that the page opens signed in: Telegram signs who opened it, and
 * `openedBy` checks the signature.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import type { Button, Messenger, Person } from "./messenger.ts";
import type { Who } from "./members.ts";
import { hashOf, newSession, secret } from "./sign-in.ts";
import { type SqlClient, type SqlPool, asOwner } from "./store.ts";
import { P } from "./texts.ts";

const TIE_MINUTES = 10;
const TIE = "tie_";
/** Opened again, the page signs in again, so its sessions need not last. */
const OPEN_HOURS = 12;
const HOUR = 3_600;

const viaOf = (who: Who): string => `${who.channel}:${who.person}`;

/**
 * Who opened the page, from Telegram's signed `initData`, or null. Signed with
 * the bot's own token: every field but `hash`, sorted, under a key made of it.
 * An hour old at most, so a copied one is soon of no use.
 */
export const openedBy = (initData: string, token: string, now: number): string | null => {
  const fields = [...new URLSearchParams(initData)];
  const hash = fields.filter(([key]) => key === "hash");
  if (hash.length !== 1 || !/^[0-9a-f]{64}$/.test(hash[0]![1])) return null;
  const signed = fields.filter(([key]) => key !== "hash").map(([key, value]) => `${key}=${value}`).sort().join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  if (!timingSafeEqual(createHmac("sha256", key).update(signed).digest(), Buffer.from(hash[0]![1], "hex"))) return null;
  const all = new Map(fields);
  const age = now / 1000 - Number(all.get("auth_date"));
  if (!(age < HOUR && age > -300)) return null;
  try {
    const { id, is_bot } = JSON.parse(all.get("user") ?? "");
    return Number.isSafeInteger(id) && id > 0 && is_bot !== true ? String(id) : null;
  } catch {
    return null;
  }
};

/** The address this account is tied to, while a class list has it. */
const tiedTo = async (db: SqlClient | SqlPool, who: Who): Promise<string | null> =>
  (
    await db.query<any>(
      "SELECT email FROM app.page_links l WHERE channel = $1 AND person = $2 AND EXISTS (SELECT 1 FROM app.course_people p WHERE p.email = l.email)",
      [who.channel, who.person],
    )
  ).rows[0]?.email ?? null;

/** Signed in as the student this account is tied to; null when it is to nobody. */
export const enterFrom = (pool: SqlPool, who: Who): Promise<string | null> =>
  asOwner(pool, async (db) => {
    const email = await tiedTo(db, who);
    return email ? newSession(db, email, OPEN_HOURS, viaOf(who)) : null;
  });

/** Untie, and close what is open through it. True when there was a tie. */
export const untieIn = async (db: SqlClient, who: Who): Promise<boolean> => {
  await db.query("DELETE FROM app.sessions WHERE via = $1", [viaOf(who)]);
  const { rows } = await db.query<any>("DELETE FROM app.page_links WHERE channel = $1 AND person = $2 RETURNING email", [who.channel, who.person]);
  return Boolean(rows[0]?.email);
};
export const untie = (pool: SqlPool, who: Who): Promise<boolean> => asOwner(pool, (db) => untieIn(db, who));

/** What this student's browser hands to their Telegram: good once, for ten minutes. */
export const tieWord = async (pool: SqlPool, email: string): Promise<string> => {
  const word = secret();
  await pool.query("INSERT INTO app.page_ties (word_hash, email, until) VALUES ($1, $2, now() + make_interval(mins => $3))", [hashOf(word), email, TIE_MINUTES]);
  return TIE + word;
};

/** Tie, by such a word. One account to an address: the newest, and the one before it is out. */
const tie = (pool: SqlPool, who: Who, word: string): Promise<string | null> =>
  asOwner(pool, async (db) => {
    const { rows } = await db.query<any>(
      `DELETE FROM app.page_ties t WHERE word_hash = $1 AND until > now() AND EXISTS (SELECT 1 FROM app.course_people p WHERE p.email = t.email) RETURNING email`,
      [hashOf(word.slice(TIE.length))],
    );
    const email = rows[0]?.email;
    if (!email) return null;
    const before = await db.query<any>(
      "DELETE FROM app.page_links WHERE channel = $1 AND (email = $2 OR person = $3) RETURNING person",
      [who.channel, email, who.person],
    );
    await db.query("DELETE FROM app.sessions WHERE via = ANY($1)", [before.rows.map((row: any) => viaOf({ ...who, person: row.person }))]);
    await db.query("INSERT INTO app.page_links (channel, person, email) VALUES ($1, $2, $3)", [who.channel, who.person, email]);
    return email;
  });

export interface PageLinkDeps {
  pool: SqlPool;
  messenger: Messenger;
  /** What the button opens. */
  page: string;
}

/** The bot's side: /page, the word from the browser, and the way back. */
export const createPageLink = ({ pool, messenger, page }: PageLinkDeps) => {
  const show = (chat: string, text: string) =>
    messenger.send(chat, text, [[{ text: P.open, data: "page:open", webApp: page }], [{ text: P.untie, data: "page:untie" }]] satisfies Button[][]);

  /** True when it was about the page, and is answered. */
  const text = async (person: Person, chat: string, name: string | undefined, rest: string): Promise<boolean> => {
    const who = { channel: messenger.channel, person: person.id };
    const word = name === "start" && rest.startsWith(TIE);
    if (name !== "page" && !word && !(name === "start" && rest === "page")) return false;
    const made = word ? await tie(pool, who, rest) : null;
    const email = made ?? (await tiedTo(pool, who));
    // The same button either way: opened by nobody's account, the page leads to Google (web.ts).
    if (email) await show(chat, made ? P.done(email) : P.tied(email));
    else await messenger.send(chat, word ? P.oldWord : P.signIn, [[{ text: P.enter, data: "page:open", webApp: page }]]);
    return true;
  };

  const tap = async (person: Person, chat: string, data: string): Promise<void> => {
    if (data !== "page:untie") return;
    await untie(pool, { channel: messenger.channel, person: person.id });
    await messenger.send(chat, P.untied);
  };

  return { text, tap };
};
