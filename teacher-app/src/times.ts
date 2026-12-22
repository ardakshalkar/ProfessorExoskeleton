/** Dates as a teacher types and reads them, in their own timezone. */

import { localDate, localInstant } from "@ainar/core/src/dates.ts";
import { dueText } from "@ainar/core/src/triggers.ts";

const SLIP = 60 * 86_400_000;

/** Checked where it is typed: dates.ts puts an unknown zone quietly in the profile's. */
export const isTimezone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$|^UTC$/.test(zone);
  } catch {
    return false;
  }
};

const two = (n: number | string) => String(n).padStart(2, "0");

/** `2026-12-28` and `18:00` as an instant, or null for a date the calendar does not have. */
export const instantOf = (day: string, time: string, zone: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const utc = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return null; // 31 February
  return new Date(localInstant(day, time, zone));
};

/**
 * "28.12 18:00 Эссе", "28.12.2026 Эссе", "2026-12-28 9:00 Эссе". Without a
 * year it is the next such day, but a day of the last two months is taken for
 * a slip and comes back as it is, in the past. Without a time, the end of the day.
 */
export const parseDeadline = (text: string, zone: string, now: Date): { due: Date; title: string } | null => {
  const match = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?)(?:\s+(\d{1,2}):(\d{2}))?\s+(\S[\s\S]*)$/.exec(text.trim());
  if (!match) return null;
  const [, isoYear, isoMonth, isoDay, day, month, year, hour, minute, title] = match;
  if (/^\d{1,2}:\d{2}$/.test(title!.trim())) return null; // a time, and no title after it
  const time = hour ? `${two(hour)}:${minute}` : "23:59";
  const on = (y: string | number) => instantOf(`${y}-${two((isoMonth ?? month)!)}-${two((isoDay ?? day)!)}`, time, zone);
  const thisYear = Number(localDate(now.toISOString(), zone).slice(0, 4));
  let due = on(isoYear ?? year ?? thisYear);
  if (!isoYear && !year && (!due || due.getTime() < now.getTime() - SLIP)) due = on(thisYear + 1);
  return due ? { due, title: title!.trim() } : null;
};

/** As a teacher reads it, with the year when it is not this one: a wrong year must show. */
export const read = (at: Date, zone: string, now = new Date()): string => {
  const year = localDay(at, zone).slice(0, 4);
  return dueText(at.toISOString(), zone, true) + (year === localDay(now, zone).slice(0, 4) ? "" : ` (${year} год)`);
};

export const localHour = (at: Date, zone: string): number =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(at));

export const localDay = (at: Date, zone: string): string => localDate(at.toISOString(), zone);
