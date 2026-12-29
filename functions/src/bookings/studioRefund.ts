import { Timestamp } from "../lib/admin";
import { endOfDayCdmx } from "../rewards/rewards";
import type { StudentPassDoc } from "../lib/types";

/** When the studio cancels, the student gets at least this many days to use the credit. */
export const STUDIO_REFUND_MIN_DAYS = 7;

/**
 * Pass changes for credits returned because the STUDIO canceled. A refund to a pass that has
 * expired (or is about to) would be lost anyway, so its expiry moves to
 * STUDIO_REFUND_MIN_DAYS from now. It never gets shorter.
 */
export function studioRefundUpdate(
  pass: Pick<StudentPassDoc, "remainingCredits" | "expiresAt">,
  credits: number,
  now: Timestamp,
): Pick<StudentPassDoc, "remainingCredits" | "status"> & { expiresAt?: Timestamp } {
  const minExpiry = endOfDayCdmx(now.toMillis() + STUDIO_REFUND_MIN_DAYS * 86_400_000);
  return {
    remainingCredits: pass.remainingCredits + credits,
    status: "active",
    ...(pass.expiresAt.toMillis() < minExpiry ? { expiresAt: Timestamp.fromMillis(minExpiry) } : {}),
  };
}
