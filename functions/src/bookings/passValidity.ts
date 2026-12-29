import type { Timestamp } from "firebase-admin/firestore";

import { endOfDayCdmx } from "../rewards/rewards";
import type { StudentPassDoc } from "../lib/types";

/**
 * Whether a pass expiring at `expiresAtMs` still covers a class on `classStartMs`: any class
 * up to and including the expiry DATE (Mexico City), which is the date the student sees.
 */
export function expiryCoversClass(expiresAtMs: number, classStartMs: number): boolean {
  return classStartMs <= endOfDayCdmx(expiresAtMs);
}

/**
 * Whether `pass` can pay for a class: enough credits, not expired today, and still valid on
 * the day of the class (booking ahead doesn't stretch a package past its expiry).
 * Mirrored in src/lib/passValidity.ts.
 */
export function passCoversClass(
  pass: Pick<StudentPassDoc, "remainingCredits" | "expiresAt">,
  requiredCredits: number,
  classStartAt: Timestamp,
  now: Timestamp,
): boolean {
  return (
    pass.remainingCredits >= requiredCredits &&
    pass.expiresAt.toMillis() > now.toMillis() &&
    expiryCoversClass(pass.expiresAt.toMillis(), classStartAt.toMillis())
  );
}
