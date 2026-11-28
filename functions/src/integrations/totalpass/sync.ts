import { onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../../lib/admin";
import type { BookingDoc, ClassTypeDoc, InstructorDoc, ScheduleDoc, TotalpassLinkDoc } from "../../lib/types";
import { cancelExternalBooking } from "../externalBookings";
import { TotalpassError } from "./client";
import { TOTALPASS_SECRETS } from "./config";
import { totalpassSeats, tpDate, tpTime } from "./format";
import { classLinkRef, clientFor, linkRef, loadLink, recordError, saveTokens, type TotalpassClassLinkDoc } from "./store";

const OPTIONS = { region: "us-central1", secrets: TOTALPASS_SECRETS, retry: false } as const;

function syncKey(s: ScheduleDoc | undefined): string {
  if (!s) return "";
  return JSON.stringify([
    s.status,
    s.startAt.toMillis(),
    s.endAt.toMillis(),
    s.capacity,
    s.bookedCount,
    s.classTypeId,
    s.instructorId,
    s.branchId,
  ]);
}

async function partnerBooked(tenantId: string, scheduleId: string): Promise<number> {
  const snap = await adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("bookings")
    .where("scheduleId", "==", scheduleId)
    .where("source", "==", "totalpass")
    .where("status", "in", ["confirmed", "attended"])
    .count()
    .get();
  return snap.data().count;
}

/**
 * Mirrors one class on TotalPass. TotalPass can't move an occurrence to another date, so a
 * rescheduled class retires the old occurrence and publishes a new one. Never throws.
 */
export async function syncScheduleToTotalpass(
  tenantId: string,
  branchId: string,
  scheduleId: string,
  schedule: ScheduleDoc | undefined,
  link: TotalpassLinkDoc,
): Promise<"synced" | "removed" | "skipped" | "error"> {
  const ref = classLinkRef(tenantId, branchId, scheduleId);
  const current = (await ref.get()).data() as TotalpassClassLinkDoc | undefined;
  const client = await clientFor(tenantId, branchId, link);
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  // TotalPass archives an occurrence once the class happened: past classes are left alone
  // (attendance or seat changes after the fact would only get "Event not found").
  if (schedule && schedule.startAt.toMillis() <= Date.now() && current?.startAtMs === schedule.startAt.toMillis()) {
    if (current.lastError) await ref.set({ lastError: null }, { merge: true });
    return "skipped";
  }

  try {
    const listable =
      schedule &&
      schedule.branchId === branchId &&
      schedule.status === "scheduled" &&
      schedule.startAt.toMillis() > Date.now() &&
      link.planId !== null;
    const moved = current?.occurrenceUuid && schedule && current.startAtMs !== schedule.startAt.toMillis();

    if (current?.occurrenceUuid && (!listable || moved)) {
      // INACTIVE also cancels its TotalPass reservations (TotalPass notifies the members).
      await client.setOccurrenceStatus(current.occurrenceUuid, "INACTIVE").catch((err) => {
        if (!isGone(err)) throw err; // already removed on TotalPass's side
      });
      await ref.set({ occurrenceUuid: null, eventId: null, startAtMs: null, syncedAt: Timestamp.now(), lastError: null });
      // Those TotalPass reservations no longer exist: free their seats here too.
      if (moved && schedule?.status === "scheduled") await releasePartnerBookings(tenantId, scheduleId);
      if (!listable) return "removed";
    } else if (!listable) {
      if (schedule && link.planId === null) {
        await ref.set({ ...emptyLink(current), lastError: "Elige el plan de TotalPass de esta sede." });
      }
      return "skipped";
    }

    const [classTypeSnap, instructorSnap, taken] = await Promise.all([
      tenantRef.collection("classTypes").doc(schedule!.classTypeId).get(),
      tenantRef.collection("instructors").doc(schedule!.instructorId).get(),
      partnerBooked(tenantId, scheduleId),
    ]);
    const classType = classTypeSnap.data() as ClassTypeDoc | undefined;
    const start = schedule!.startAt.toDate();
    const duration = Math.max(1, Math.round((schedule!.endAt.toMillis() - schedule!.startAt.toMillis()) / 60_000));
    const slots = totalpassSeats({
      capacity: schedule!.capacity,
      bookedCount: schedule!.bookedCount,
      partnerBooked: taken,
      maxPerClass: link.maxSpotsPerClass,
    });
    const details = {
      title: classType?.name ?? "Clase",
      responsible: (instructorSnap.data() as InstructorDoc | undefined)?.name || "Coach",
      duration,
      description: classType?.description || classType?.name || "Clase",
      externalReference: scheduleId,
    };

    let uuid = moved ? null : current?.occurrenceUuid;
    if (uuid) {
      try {
        await client.updateOccurrence(uuid, details);
        await client.updateOccurrenceSlots(uuid, slots);
      } catch (err) {
        if (!isGone(err)) throw err;
        // TotalPass no longer has it: publish it again below.
        logger.warn("[totalpass] occurrence gone, publishing again", { tenantId, scheduleId, uuid });
        uuid = null;
      }
    }
    if (uuid) {
      await ref.set({ ...emptyLink(current), occurrenceUuid: uuid, eventId: current?.eventId ?? null, startAtMs: schedule!.startAt.toMillis(), syncedAt: Timestamp.now(), lastError: null });
    } else {
      const created = await client.createOccurrence({
        ...details,
        slots,
        planId: link.planId!,
        eventDate: tpDate(start),
        startTime: tpTime(start),
      });
      await ref.set({
        occurrenceUuid: created.occurrenceUuid,
        eventId: created.eventId,
        startAtMs: schedule!.startAt.toMillis(),
        syncedAt: Timestamp.now(),
        lastError: null,
      } satisfies TotalpassClassLinkDoc);
    }
    await linkRef(tenantId, branchId).set({ lastSyncAt: Timestamp.now() }, { merge: true });
    return "synced";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("[totalpass] class sync failed", { tenantId, branchId, scheduleId, message });
    await ref.set({ ...emptyLink(current), lastError: message });
    await recordError(tenantId, branchId, `Sincronizar clase: ${message}`);
    return "error";
  } finally {
    await saveTokens(tenantId, branchId, client).catch(() => undefined);
  }
}

/** TotalPass answers 404 for an occurrence it already removed or archived. */
function isGone(err: unknown) {
  return err instanceof TotalpassError && err.status === 404;
}

async function releasePartnerBookings(tenantId: string, scheduleId: string) {
  const snap = await adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("bookings")
    .where("scheduleId", "==", scheduleId)
    .where("source", "==", "totalpass")
    .where("status", "==", "confirmed")
    .get();
  for (const doc of snap.docs) {
    const booking = doc.data() as BookingDoc;
    if (booking.external) {
      await cancelExternalBooking({ tenantId, provider: "totalpass", externalBookingId: booking.external.bookingId });
    }
  }
}

function emptyLink(current: TotalpassClassLinkDoc | undefined): TotalpassClassLinkDoc {
  return {
    occurrenceUuid: current?.occurrenceUuid ?? null,
    eventId: current?.eventId ?? null,
    startAtMs: current?.startAtMs ?? null,
    syncedAt: current?.syncedAt ?? null,
    lastError: current?.lastError ?? null,
  };
}

/** Every class the studio creates, edits or cancels in a connected sede is mirrored on TotalPass. */
export const onScheduleWrittenTotalpass = onDocumentWritten(
  { ...OPTIONS, document: "tenants/{tenantId}/schedules/{scheduleId}" },
  async (event) => {
    const before = event.data?.before.data() as ScheduleDoc | undefined;
    const after = event.data?.after.data() as ScheduleDoc | undefined;
    if (syncKey(before) === syncKey(after)) return;
    const { tenantId, scheduleId } = event.params as { tenantId: string; scheduleId: string };
    const branchIds = new Set([before?.branchId, after?.branchId].filter((b): b is string => Boolean(b)));
    for (const branchId of branchIds) {
      const link = await loadLink(tenantId, branchId);
      if (link) await syncScheduleToTotalpass(tenantId, branchId, scheduleId, after, link);
    }
  },
);

/** The studio canceled a TotalPass member's booking: cancel it in TotalPass too. */
export const onTotalpassBookingCanceledByStudio = onDocumentUpdated(
  { ...OPTIONS, document: "tenants/{tenantId}/bookings/{bookingId}" },
  async (event) => {
    const before = event.data?.before.data() as BookingDoc | undefined;
    const after = event.data?.after.data() as BookingDoc | undefined;
    if (!before || !after || after.external?.provider !== "totalpass") return;
    if (before.status === after.status || (after.status !== "canceled" && after.status !== "canceled_late")) return;
    if (after.canceledBy === "totalpass") return;
    // A whole class canceled is handled by the schedule sync (occurrence → INACTIVE).
    if (after.canceledByStudio) return;
    const { tenantId } = event.params as { tenantId: string };
    const schedule = (
      await adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(after.scheduleId).get()
    ).data() as ScheduleDoc | undefined;
    if (!schedule) return;
    const link = await loadLink(tenantId, schedule.branchId);
    if (!link) return;
    const client = await clientFor(tenantId, schedule.branchId, link);
    try {
      await client.cancelSlot(after.external.bookingId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("[totalpass] cancel slot failed", { tenantId, message });
      await recordError(tenantId, schedule.branchId, `Cancelar reserva en TotalPass: ${message}`);
    } finally {
      await saveTokens(tenantId, schedule.branchId, client).catch(() => undefined);
    }
  },
);
