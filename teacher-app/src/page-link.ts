/**
 * A student's own page from a messenger (BACKLOG E49, MYC-4b).
 *
 * A Telegram account says nothing about which student it is. So it is tied to
 * an address on the class list once, by the code MYC-4 sends there, and the
 * code is typed in the chat with the bot. Never on a web page: a link can be
 * opened there that carries somebody else's signed account, and a student who
 * then typed their own code would give that person their marks.
 *
 * After that the page opens signed in: Telegram signs who opened it, and
 * `openedBy` checks the signature.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import type { Mailer } from "./mail.ts";
import type { Button, Messenger, Person } from "./messenger.ts";
import type { Who } from "./members.ts";
import { addressOf, askForCode, codeFits, newSession } from "./sign-in.ts";
import { type SqlClient, type SqlPool, asOwner } from "./store.ts";
import { P } from "./texts.ts";

const ASKING_MINUTES = 15;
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

/** Tie, by a right code. One account to an address: the newest, and the one before it is out. */
const tie = (pool: SqlPool, who: Who, browser: string, code: string): Promise<string | null> =>
  asOwner(pool, async (db) => {
    const email = await codeFits(db, browser, code);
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
  mailer: Mailer;
  /** What the button opens. */
  page: string;
  say: (line: string) => void;
}

/** The bot's side: /page, the address, the code, and the way back. */
export const createPageLink = ({ pool, messenger, mailer, page, say }: PageLinkDeps) => {
  const ask = (who: Who, browser: string | null) =>
    pool.query(
      `INSERT INTO app.page_links (channel, person, asking_until, browser) VALUES ($1, $2, now() + make_interval(mins => $3), $4)
       ON CONFLICT (channel, person) DO UPDATE SET asking_until = EXCLUDED.asking_until, browser = EXCLUDED.browser`,
      [who.channel, who.person, ASKING_MINUTES, browser],
    );
  const stopAsking = async (who: Who) => {
    await pool.query("DELETE FROM app.page_links WHERE channel = $1 AND person = $2 AND email IS NULL", [who.channel, who.person]);
    await pool.query("UPDATE app.page_links SET asking_until = NULL, browser = NULL WHERE channel = $1 AND person = $2", [who.channel, who.person]);
  };
  const open: Button = { text: P.open, data: "page:open", webApp: page };
  const show = (chat: string, text: string) => messenger.send(chat, text, [[open], [{ text: P.untie, data: "page:untie" }]]);

  /** True when it was about the page, and is answered. */
  const text = async (person: Person, chat: string, name: string | undefined, rest: string, words: string): Promise<boolean> => {
    const who = { channel: messenger.channel, person: person.id };
    if (name === "page" || (name === "start" && rest === "page")) {
      const email = await tiedTo(pool, who);
      if (email) await show(chat, P.tied(email));
      else {
        await ask(who, null);
        await messenger.send(chat, P.askMail);
      }
      return true;
    }
    const { rows } = await pool.query<any>("SELECT browser FROM app.page_links WHERE channel = $1 AND person = $2 AND asking_until > now()", [who.channel, who.person]);
    if (!rows[0]) return false;
    if (name) {
      // Any other command is something else they want now.
      await stopAsking(who);
      if (name !== "cancel") return false;
      await messenger.send(chat, P.stopped);
      return true;
    }
    const code = words.replace(/\s/g, "");
    if (rows[0].browser && /^\d{6}$/.test(code)) {
      const email = await tie(pool, who, rows[0].browser, code);
      await (email ? show(chat, P.done(email)) : messenger.send(chat, P.wrong));
      return true;
    }
    if (!addressOf(words)) {
      await messenger.send(chat, rows[0].browser ? P.askCode : P.askMail);
      return true;
    }
    const { browser, letter } = await askForCode(pool, words);
    await ask(who, browser);
    // Not waited for, and the answer is the same: neither says who is on the list.
    if (letter) {
      mailer
        .send(letter.to, P.subject, P.letter(letter.code))
        .catch((error) => say(`page letter not sent: ${error?.code ?? error?.name ?? "error"}`));
    }
    await messenger.send(chat, P.askCode);
    return true;
  };

  const tap = async (person: Person, chat: string, data: string): Promise<void> => {
    if (data !== "page:untie") return;
    await untie(pool, { channel: messenger.channel, person: person.id });
    await messenger.send(chat, P.untied);
  };

  return {
    text,
    tap,
    /** They pressed something else: their next words are for that. */
    leftOff: (person: Person) => stopAsking({ channel: messenger.channel, person: person.id }),
  };
};
