/** Codes by email (APP-15, MYC-4): the letters the app sends, and which addresses it takes. */

import { createTransport } from "nodemailer";

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
  /** Let go of the server, or the program would wait for it to hang up. */
  close?(): void;
}

/** Not now, but maybe soon: the server said so (4xx), or could not be reached. */
const passing = (error: any): boolean =>
  error?.responseCode ? error.responseCode >= 400 && error.responseCode < 500 : ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(error?.code);

/**
 * A whole class asks for its codes in the same minute, and a mail server takes
 * few connections from one login at a time (Microsoft 365: three). So the
 * letters stand in line for two, and one that was put off is tried again.
 */
export const smtpMailer = (url: string, from: string, waits: readonly number[] = [2_000, 10_000, 30_000]): Mailer => {
  const transport = createTransport({ url, pool: true, maxConnections: 2 } as any, { from });
  return {
    send: async (to, subject, text) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return void (await transport.sendMail({ from, to, subject, text }));
        } catch (error) {
          const wait = waits[attempt];
          if (wait === undefined || !passing(error)) throw error;
          await new Promise((go) => setTimeout(go, wait));
        }
      }
    },
    close: () => transport.close(),
  };
};

const DOMAIN = /^(?=.{4,190}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/** Anyone can have an address here, so one proves nothing about a school. */
const PUBLIC = new Set(
  ("gmail.com googlemail.com mail.ru bk.ru inbox.ru list.ru internet.ru xmail.ru yandex.ru yandex.kz yandex.com yandex.by ya.ru rambler.ru " +
    "outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com mac.com proton.me protonmail.com pm.me gmx.com gmx.net " +
    "gmx.de aol.com zoho.com mail.com tutanota.com tuta.com fastmail.com duck.com mail.kz nur.kz").split(" "),
);

/** A domain as the teacher typed it (`@Uni.kz`), `public` for one anybody can have, or null. */
export const domainIn = (text: string): string | "public" | null => {
  const domain = text.trim().toLowerCase().replace(/^@/, "");
  if (!DOMAIN.test(domain)) return null;
  return PUBLIC.has(domain) ? "public" : domain;
};

/**
 * An address on exactly this domain, or null: neither `x@evil-uni.kz` nor
 * `x@uni.kz.evil.com` is one of uni.kz. No `+` either: the letters to `anna+1@`
 * and `anna+2@` go to one Anna.
 */
export const addressIn = (text: string, domain: string): string | null => {
  const address = /^([a-z0-9_'-]+(?:\.[a-z0-9_'-]+)*)@([a-z0-9.-]+)$/.exec(text.trim().toLowerCase());
  return address && address[1]!.length <= 64 && address[2] === domain ? address[0] : null;
};
