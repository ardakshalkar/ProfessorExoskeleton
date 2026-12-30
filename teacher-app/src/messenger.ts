/**
 * What the app needs from a messenger (APP-6). Telegram is the first
 * (telegram.ts); another is one more file with these two shapes.
 */

export interface Button {
  text: string;
  /** What comes back in a tap: a card's nonce, never what the card does. */
  data: string;
  /** Opens this page inside the messenger instead, signed in by it; no tap comes back. */
  webApp?: string;
}

export interface Messenger {
  /** Which messenger: half of who a person is. */
  channel: string;
  /**
   * Throws `Blocked` when this person closed the chat to the bot, and an error
   * with `retryAfter` (seconds) when nothing was sent and it may be tried then.
   */
  send(chat: string, text: string, buttons?: Button[][]): Promise<void>;
  typing(chat: string): Promise<void>;
  /** The tap was seen; and the card it was on can no longer be tapped. */
  tapped(tap: Tap): Promise<void>;
  /** A link that adds the bot to a group and brings `code` back from there. */
  groupLink(code: string): Promise<string>;
  /** A link that opens the private chat with the bot and brings `code`. */
  startLink(code: string): string;
}

export class Blocked extends Error {}

export interface Person {
  id: string;
  name: string;
}

export interface Tap {
  id: string;
  chat: string;
  message: string | null;
}

export type Incoming =
  | { kind: "text"; person: Person; chat: string; private: boolean; text: string }
  | { kind: "tap"; person: Person; chat: string; private: boolean; data: string; tap: Tap }
  /** A group changed its id, as Telegram's do when they grow. */
  | { kind: "moved"; from: string; to: string };
