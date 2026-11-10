import { logger } from "firebase-functions/v2";

import { Timestamp } from "../../lib/admin";
import type { IntegrationDoc } from "../../lib/types";
import {
  acceptExternalBooking,
  cancelExternalBooking,
  findBookingForCheckIn,
  markExternalCheckIn,
  type ExternalBookingOutcome,
} from "../externalBookings";
import type { WellhubEvent } from "./events";
import { clientFor, recordError, wellhubEventRef, wellhubRef } from "./store";

const REJECT_REASONS: Record<Exclude<ExternalBookingOutcome, { accepted: true }>["reason"], string> = {
  class_not_found: "CLASS_NOT_FOUND",
  class_not_bookable: "CLASS_NOT_AVAILABLE",
  class_full: "CLASS_IS_FULL",
  studio_inactive: "CLASS_NOT_AVAILABLE",
};

export interface HandledEvent {
  result: string;
  bookingId?: string;
  duplicate?: boolean;
}

/**
 * Does what a Wellhub event asks, once. Shared by the real webhook and the owner's
 * "simular" button (mock mode). Each event id is recorded, so Wellhub retries are no-ops.
 */
export async function handleWellhubEvent(
  tenantId: string,
  integration: IntegrationDoc,
  event: WellhubEvent,
): Promise<HandledEvent> {
  const logRef = wellhubEventRef(tenantId, event.eventId);
  const seen = await logRef.get();
  if (seen.exists) return { ...(seen.data() as HandledEvent), duplicate: true };

  const client = clientFor(integration);
  const member = { provider: "wellhub" as const, ...event.member };
  let handled: HandledEvent;

  try {
    if (event.type === "booking_requested") {
      const outcome = await acceptExternalBooking({
        tenantId,
        scheduleId: event.scheduleId,
        member,
        externalBookingId: event.externalBookingId,
        maxPerClass: integration.maxSpotsPerClass ?? null,
      });
      // Wellhub auto-rejects after 15 minutes, so answer right away, in this same request.
      await client.answerBooking(
        event.externalBookingId,
        outcome.accepted,
        outcome.accepted ? undefined : REJECT_REASONS[outcome.reason],
      );
      handled = outcome.accepted
        ? { result: outcome.alreadyExisted ? "accepted (existing)" : "accepted", bookingId: outcome.bookingId }
        : { result: `rejected: ${outcome.reason}` };
    } else if (event.type === "booking_canceled") {
      const { found, bookingId } = await cancelExternalBooking({
        tenantId,
        provider: "wellhub",
        externalBookingId: event.externalBookingId,
      });
      handled = { result: found ? "canceled" : "ignored: unknown booking", bookingId };
    } else {
      const match = await findBookingForCheckIn({
        tenantId,
        provider: "wellhub",
        userId: event.member.userId,
        externalBookingId: event.externalBookingId,
      });
      if (!match) {
        // Wellhub only pays check-ins that match a booking: don't validate a walk-in.
        handled = { result: "ignored: no booking for this check-in" };
      } else if (match.booking.status === "attended") {
        handled = { result: "already validated", bookingId: match.bookingId };
      } else {
        await client.validateCheckIn(event.member.userId);
        await markExternalCheckIn({ tenantId, provider: "wellhub", bookingId: match.bookingId });
        handled = { result: "check-in validated", bookingId: match.bookingId };
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("[wellhub] event failed", { tenantId, eventId: event.eventId, type: event.type, message });
    await recordError(tenantId, `${event.type}: ${message}`);
    throw err; // not logged as handled → Wellhub's retry gets another chance
  }

  await Promise.all([
    logRef.set({
      ...handled,
      type: event.type,
      externalBookingId: "externalBookingId" in event ? (event.externalBookingId ?? null) : null,
      memberName: event.member.name ?? null,
      mock: client.mock,
      receivedAt: Timestamp.now(),
    }),
    wellhubRef(tenantId).set({ lastEventAt: Timestamp.now() }, { merge: true }),
  ]);
  return handled;
}
