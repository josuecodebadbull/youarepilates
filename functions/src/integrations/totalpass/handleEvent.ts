import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../../lib/admin";
import type { TotalpassLinkDoc } from "../../lib/types";
import {
  acceptExternalBooking,
  cancelExternalBooking,
  findBookingForCheckIn,
  markExternalCheckIn,
  type ExternalBookingOutcome,
} from "../externalBookings";
import { isCanceledStatus, type TotalpassEvent } from "./format";
import { clientFor, eventLogRef, linkRef, recordError, saveTokens } from "./store";

const DENY_REASONS: Record<Exclude<ExternalBookingOutcome, { accepted: true }>["reason"], string> = {
  class_not_found: "canceled_event",
  class_not_bookable: "canceled_event",
  class_full: "class_overbooked",
  studio_inactive: "denied_by_gym",
};

export interface HandledTotalpassEvent {
  result: string;
  bookingId?: string;
  duplicate?: boolean;
}

/** Our class for a TotalPass reservation: by the occurrence we published, else by sede + start time. */
async function findSchedule(
  tenantId: string,
  branchId: string,
  occurrenceId: string | null,
  date: string | null,
): Promise<string | null> {
  if (occurrenceId) {
    const byOccurrence = await linkRef(tenantId, branchId)
      .collection("classes")
      .where("occurrenceUuid", "==", occurrenceId)
      .limit(1)
      .get();
    if (!byOccurrence.empty) return byOccurrence.docs[0]!.id;
  }
  const startMs = date ? Date.parse(date) : NaN;
  if (Number.isFinite(startMs)) {
    const byTime = await adminDb
      .collection("tenants")
      .doc(tenantId)
      .collection("schedules")
      .where("branchId", "==", branchId)
      .where("startAt", "==", Timestamp.fromMillis(startMs))
      .limit(1)
      .get();
    if (!byTime.empty) return byTime.docs[0]!.id;
  }
  return null;
}

/**
 * Does what a TotalPass webhook asks, once (shared by the webhook and the "simular" button).
 * TotalPass doesn't sign webhooks, so a reservation is re-read from its API before we act
 * on it, and check-ins are only POSTed to TotalPass' own hosts.
 */
export async function handleTotalpassEvent(
  tenantId: string,
  branchId: string,
  link: TotalpassLinkDoc,
  event: TotalpassEvent,
): Promise<HandledTotalpassEvent> {
  const logRef = eventLogRef(tenantId, branchId, event.eventId);
  const seen = await logRef.get();
  if (seen.exists) return { ...(seen.data() as HandledTotalpassEvent), duplicate: true };

  const client = await clientFor(tenantId, branchId, link);
  const member = { provider: "totalpass" as const, ...event.member };
  let handled: HandledTotalpassEvent;

  try {
    if (event.type === "slot") {
      let status = event.status;
      if (!client.mock) {
        const live = await client.getSlot(event.slotId);
        if (!live) {
          handled = { result: "ignored: TotalPass doesn't know this reservation" };
          return await finish();
        }
        status = String(live.status ?? status).toLowerCase();
      }

      if (isCanceledStatus(status)) {
        const { found, bookingId } = await cancelExternalBooking({
          tenantId,
          provider: "totalpass",
          externalBookingId: event.slotId,
        });
        handled = { result: found ? "canceled" : "ignored: unknown reservation", bookingId };
      } else if (status === "active" || status === "pending") {
        const scheduleId = await findSchedule(tenantId, branchId, event.occurrenceId, event.date);
        const outcome: ExternalBookingOutcome = scheduleId
          ? await acceptExternalBooking({
              tenantId,
              scheduleId,
              member,
              externalBookingId: event.slotId,
              maxPerClass: link.maxSpotsPerClass ?? null,
            })
          : { accepted: false, reason: "class_not_found" };
        if (outcome.accepted) {
          if (event.confirmationUrl || client.mock) await client.confirmSlot(event.slotId, true);
          handled = {
            result: outcome.alreadyExisted ? "accepted (existing)" : "accepted",
            bookingId: outcome.bookingId,
          };
        } else {
          // With slot confirmation on, a denial frees the seat in TotalPass' app right away.
          if (event.confirmationUrl || client.mock) {
            await client.confirmSlot(event.slotId, false, DENY_REASONS[outcome.reason]);
          } else {
            await client.cancelSlot(event.slotId);
          }
          handled = { result: `rejected: ${outcome.reason}` };
        }
      } else {
        handled = { result: `ignored: status ${status}` };
      }
    } else {
      if (event.expiresAt && Date.parse(event.expiresAt) < Date.now()) {
        handled = { result: "ignored: check-in expired" };
      } else {
        const match = await findBookingForCheckIn({ tenantId, provider: "totalpass", userId: event.member.userId });
        if (!match) {
          // No class booked now: the front desk decides in TotalPass' portal (it pays per validated visit).
          handled = { result: "pending: no booking for this check-in (validate in TotalPass if they came)" };
        } else if (match.booking.status === "attended") {
          handled = { result: "already validated", bookingId: match.bookingId };
        } else {
          const outcome = await client.validateCheckIn(event.endpoint);
          await markExternalCheckIn({ tenantId, provider: "totalpass", bookingId: match.bookingId });
          handled = {
            result: outcome === "validated" ? "check-in validated" : "check-in already validated in TotalPass",
            bookingId: match.bookingId,
          };
        }
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("[totalpass] event failed", { tenantId, branchId, eventId: event.eventId, message });
    await recordError(tenantId, branchId, `${event.type}: ${message}`);
    await saveTokens(tenantId, branchId, client).catch(() => undefined);
    throw err; // not logged as handled → a retry gets another chance
  }

  return finish();

  async function finish(): Promise<HandledTotalpassEvent> {
    await Promise.all([
      logRef.set({
        ...handled,
        type: event.type === "slot" ? "booking" : "checkin",
        externalBookingId: event.type === "slot" ? event.slotId : null,
        memberName: event.member.name ?? null,
        memberId: event.member.userId,
        mock: client.mock,
        receivedAt: Timestamp.now(),
      }),
      linkRef(tenantId, branchId).set({ lastEventAt: Timestamp.now() }, { merge: true }),
      saveTokens(tenantId, branchId, client),
    ]);
    return handled;
  }
}
