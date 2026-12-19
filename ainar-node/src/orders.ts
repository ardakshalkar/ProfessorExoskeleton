/**
 * Standing orders (POL-6): the professor's word given once for a row of
 * actions — "remind students of deadlines yourself" — until it ends or is
 * revoked.
 *
 * Decided 2026-12-19: an order is given only by a press in the pane (no
 * phrase in chat makes one), and a reminder's text is the professor's own
 * template, filled by the harness without a model. So an order carries its
 * template, and what it allows is exactly: this action, this run, these
 * offsets, until this day.
 *
 * Kept in `~/.ainar/orders/orders.json`. DSH's sandbox lets the assistant's
 * shell read `~/.ainar` and not write it, so only the harness writes here,
 * from a pane route. Not signed: the harness's press key lives as long as
 * its process, and an order must outlive a restart.
 *
 * Not stopped: in Claude Code the assistant's shell can write `~/.ainar`,
 * and a DSH harness on the same machine would honour an order it wrote.
 * That is POL-13's (the Claude Code sandbox).
 *
 * The CLI never reads this. The harness checks the order, then spawns the
 * command with a press of its own, as the professor's button would.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ainarFolder } from "./press.ts";
import { writeFileWhole } from "./write-file.ts";

/** What an order may stand for. One today. */
export const ORDERABLE = ["reminder.deadline"] as const;
export type Orderable = (typeof ORDERABLE)[number];

export interface Order {
  id: string;
  action: Orderable;
  run: string;
  /** The reminder's text, with {title}, {due}, {hours}, {course}. */
  template: string;
  /** Hours before the deadline it covers. */
  hours: number[];
  given_at: string;
  /** The last day it stands (ISO date, inclusive): by default the run's end. */
  until: string;
  revoked_at: string | null;
}

export const ordersDir = (): string => ainarFolder("AINAR_ORDERS_DIR", "orders");
const file = (): string => join(ordersDir(), "orders.json");

export const listOrders = (run?: string): Order[] => {
  if (!existsSync(file())) return [];
  try {
    const all = JSON.parse(readFileSync(file(), "utf-8"));
    return (Array.isArray(all) ? all : []).filter((order: Order) => !run || order.run === run);
  } catch {
    return [];
  }
};

const save = (orders: Order[]): void => {
  mkdirSync(ordersDir(), { recursive: true });
  writeFileWhole(file(), JSON.stringify(orders, null, 2) + "\n");
};

/** Give an order. Revokes the run's earlier order for the same action: one stands at a time. */
export const giveOrder = (order: Omit<Order, "id" | "given_at" | "revoked_at">, now = new Date()): Order => {
  if (!(ORDERABLE as readonly string[]).includes(order.action)) throw new Error(`${order.action} cannot be a standing order`);
  if (!order.template.trim()) throw new Error("an order needs its template");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(order.until)) throw new Error(`${order.until} is not a day`);
  const all = listOrders();
  const at = now.toISOString();
  for (const old of all) {
    if (old.run === order.run && old.action === order.action && !old.revoked_at) old.revoked_at = at;
  }
  const given: Order = { ...order, template: order.template.trim(), id: `ORDER-${randomBytes(4).toString("hex").toUpperCase()}`, given_at: at, revoked_at: null };
  save([...all, given]);
  return given;
};

export const revokeOrder = (id: string, now = new Date()): Order | null => {
  const all = listOrders();
  const order = all.find((candidate) => candidate.id === id);
  if (!order || order.revoked_at) return order ?? null;
  order.revoked_at = now.toISOString();
  save(all);
  return order;
};

/** The order standing for this action on this run on `day` (ISO date), if any. */
export const standingOrder = (action: Orderable, run: string, day: string): Order | null =>
  listOrders(run).find((order) => order.action === action && !order.revoked_at && day <= order.until) ?? null;
