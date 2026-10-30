/**
 * Date rules for a studio's subscription to the platform. Pure (no Firebase) and mirrored
 * in functions/src/platform/billingRules.ts — keep both in sync.
 *
 * `paidUntil` is a Mexico City calendar day (YYYY-MM-DD): the last day the studio has paid for.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Mexico City: fixed UTC−6 (no DST since 2022). */
const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;

/** How many days before `paidUntil` the studio is warned. */
export const DUE_SOON_DAYS = 5;
/** A studio that lapsed longer than this starts a new period from the day it pays. */
export const LAPSED_DAYS = 30;

export type BillingState = "none" | "ok" | "due_soon" | "overdue";

export function isDayKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function todayKey(ms = Date.now()): string {
  return new Date(ms - CDMX_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  return new Date(Date.parse(key) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Same day N months later; the 31st becomes the month's last day. */
export function addMonths(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** Where the studio stands today. `days`: left until it's due, or overdue (always ≥ 0). */
export function billingState(paidUntil: string | null | undefined, today: string): { state: BillingState; days: number } {
  if (!paidUntil) return { state: "none", days: 0 };
  const left = daysBetween(today, paidUntil);
  if (left < 0) return { state: "overdue", days: -left };
  return { state: left <= DUE_SOON_DAYS ? "due_soon" : "ok", days: left };
}

/**
 * The new `paidUntil` after paying `months`: it extends the current period (paying late
 * doesn't move the billing day), unless the studio never paid or lapsed for over a month.
 */
export function nextPaidUntil(paidUntil: string | null | undefined, months: number, today: string): string {
  const base = paidUntil && daysBetween(paidUntil, today) <= LAPSED_DAYS ? paidUntil : today;
  return addMonths(base, months);
}
