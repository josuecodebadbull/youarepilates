import { endOfDayCdmx } from "@/lib/rewardsRules";

/**
 * Whether a pass expiring at `expiresAtMs` still covers a class on `classStartMs`: any class
 * up to and including the expiry date. Mirrors functions/src/bookings/passValidity.ts.
 */
export function expiryCoversClass(expiresAtMs: number, classStartMs: number): boolean {
  return classStartMs <= endOfDayCdmx(expiresAtMs);
}
