import { onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../../lib/admin";
import type { BookingDoc, ClassTypeDoc, InstructorDoc, IntegrationDoc, RoomDoc, ScheduleDoc } from "../../lib/types";
import { MIN_CLASS_MINUTES, WELLHUB_SECRETS } from "./config";
import { clientFor, loadWellhub, recordError, wellhubClassRef, wellhubRef, type WellhubClassLinkDoc } from "./store";

const OPTIONS = { region: "us-central1", secrets: WELLHUB_SECRETS, retry: false } as const;

/** Fields Wellhub shows; anything else changing on a schedule doesn't need a sync. */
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
    s.roomId,
  ]);
}

/** Seats Wellhub may sell: what's free, capped by the studio's per-class limit for Wellhub. */
export async function wellhubSpotsFor(
  tenantId: string,
  scheduleId: string,
  schedule: ScheduleDoc,
  integration: IntegrationDoc,
): Promise<{ total: number; available: number }> {
  const free = Math.max(0, schedule.capacity - schedule.bookedCount);
  const cap = integration.maxSpotsPerClass;
  if (cap === null || cap === undefined) return { total: schedule.capacity, available: free };
  const taken = await adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("bookings")
    .where("scheduleId", "==", scheduleId)
    .where("source", "==", "wellhub")
    .where("status", "in", ["confirmed", "attended"])
    .count()
    .get();
  const used = taken.data().count;
  return { total: cap, available: Math.max(0, Math.min(free, cap - used)) };
}

/** Pushes one class to Wellhub (create, update or remove). Never throws: errors are recorded. */
export async function syncScheduleToWellhub(
  tenantId: string,
  scheduleId: string,
  schedule: ScheduleDoc | undefined,
  integration: IntegrationDoc,
): Promise<"synced" | "removed" | "skipped" | "error"> {
  const linkRef = wellhubClassRef(tenantId, scheduleId);
  const link = (await linkRef.get()).data() as WellhubClassLinkDoc | undefined;
  const client = clientFor(integration);
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  try {
    const lengthMinutes = schedule ? Math.round((schedule.endAt.toMillis() - schedule.startAt.toMillis()) / 60_000) : 0;
    const listable =
      schedule &&
      schedule.status === "scheduled" &&
      schedule.startAt.toMillis() > Date.now() &&
      lengthMinutes >= MIN_CLASS_MINUTES;

    if (!listable) {
      if (link?.externalId) {
        await client.deleteClass(link.externalId);
        await linkRef.set({ externalId: null, syncedAt: Timestamp.now(), lastError: null } satisfies WellhubClassLinkDoc);
        return "removed";
      }
      if (schedule && lengthMinutes < MIN_CLASS_MINUTES) {
        await linkRef.set({
          externalId: null,
          syncedAt: null,
          lastError: `Wellhub solo publica clases de ${MIN_CLASS_MINUTES} min o más.`,
        } satisfies WellhubClassLinkDoc);
      }
      return "skipped";
    }

    const [classTypeSnap, instructorSnap, roomSnap] = await Promise.all([
      tenantRef.collection("classTypes").doc(schedule.classTypeId).get(),
      tenantRef.collection("instructors").doc(schedule.instructorId).get(),
      tenantRef.collection("branches").doc(schedule.branchId).collection("rooms").doc(schedule.roomId).get(),
    ]);
    const classType = classTypeSnap.data() as ClassTypeDoc | undefined;
    const spots = await wellhubSpotsFor(tenantId, scheduleId, schedule, integration);

    const externalId = await client.upsertClass(link?.externalId ?? null, {
      reference: scheduleId,
      name: classType?.name ?? "Clase",
      description: classType?.description ?? "",
      startsAt: schedule.startAt.toDate().toISOString(),
      lengthMinutes,
      totalCapacity: spots.total,
      availableSpots: spots.available,
      instructor: (instructorSnap.data() as InstructorDoc | undefined)?.name,
      room: (roomSnap.data() as RoomDoc | undefined)?.name,
    });
    await linkRef.set({ externalId, syncedAt: Timestamp.now(), lastError: null } satisfies WellhubClassLinkDoc);
    await wellhubRef(tenantId).set({ lastSyncAt: Timestamp.now() }, { merge: true });
    return "synced";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("[wellhub] class sync failed", { tenantId, scheduleId, message });
    await linkRef.set({ externalId: link?.externalId ?? null, syncedAt: link?.syncedAt ?? null, lastError: message }, { merge: true });
    await recordError(tenantId, `Sincronizar clase: ${message}`);
    return "error";
  }
}

/** Every class the studio creates, edits or cancels is mirrored on Wellhub. */
export const onScheduleWrittenWellhub = onDocumentWritten(
  { ...OPTIONS, document: "tenants/{tenantId}/schedules/{scheduleId}" },
  async (event) => {
    const before = event.data?.before.data() as ScheduleDoc | undefined;
    const after = event.data?.after.data() as ScheduleDoc | undefined;
    if (syncKey(before) === syncKey(after)) return;
    const { tenantId, scheduleId } = event.params as { tenantId: string; scheduleId: string };
    const integration = await loadWellhub(tenantId);
    if (!integration) return;
    await syncScheduleToWellhub(tenantId, scheduleId, after, integration);
  },
);

/**
 * The studio canceled a Wellhub member's booking (one booking from the panel, or the
 * whole class): Wellhub must hear it from the system, never by WhatsApp.
 */
export const onWellhubBookingCanceledByStudio = onDocumentUpdated(
  { ...OPTIONS, document: "tenants/{tenantId}/bookings/{bookingId}" },
  async (event) => {
    const before = event.data?.before.data() as BookingDoc | undefined;
    const after = event.data?.after.data() as BookingDoc | undefined;
    if (!before || !after || after.external?.provider !== "wellhub") return;
    if (before.status === after.status || (after.status !== "canceled" && after.status !== "canceled_late")) return;
    if (after.canceledBy === "wellhub") return; // Wellhub told us; nothing to send back
    const { tenantId } = event.params as { tenantId: string };
    const integration = await loadWellhub(tenantId);
    if (!integration) return;
    try {
      await clientFor(integration).cancelBooking(
        after.external.bookingId,
        after.canceledByStudio ? "CLASS_CANCELED" : "CANCELED_BY_STUDIO",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("[wellhub] cancel booking failed", { tenantId, message });
      await recordError(tenantId, `Cancelar reserva en Wellhub: ${message}`);
    }
  },
);
