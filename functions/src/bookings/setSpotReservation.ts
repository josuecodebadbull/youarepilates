import { HttpsError, onCall } from "firebase-functions/v2/https";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import type { RoomDoc, ScheduleDoc } from "../lib/types";
import { planWaitlistPromotion } from "../waitlist/promoteWaitlist";

interface SetSpotReservationInput {
  scheduleId: string;
  spotNumber: number;
  /** true = set the bed aside (no student); false = free it again. */
  reserved: boolean;
  /** Staff-only note for the bed ("Ana López · ClassPass"). Sent again for a bed that is
   * already set aside, it replaces the note; empty clears it. */
  note?: string;
}

const MAX_NOTE_LENGTH = 120;

/** Where the staff-only note of a set-aside bed lives (see SpotNoteDoc). */
export function spotNoteRef(
  tenantRef: FirebaseFirestore.DocumentReference,
  scheduleId: string,
  spotNumber: number,
): FirebaseFirestore.DocumentReference {
  return tenantRef.collection("spotNotes").doc(`${scheduleId}_${spotNumber}`);
}

interface SetSpotReservationResult {
  reservedSpots: number[];
}

/**
 * Staff sets a bed aside in one class without booking a student into it (a walk-in they
 * expect, a guest, the instructor's friend...). The bed counts toward capacity and joins
 * `takenSpots`, so students see it as taken and the class can't be oversold around it.
 * Same transaction discipline as bookClassSession: the schedule is read and written
 * atomically. Freeing the bed may promote the waitlist, like a cancellation does.
 * An optional note says who the bed is for; it is stored apart, readable by staff only.
 */
export const setSpotReservation = onCall<SetSpotReservationInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const { scheduleId, spotNumber, reserved } = request.data ?? ({} as SetSpotReservationInput);
  if (!scheduleId || typeof spotNumber !== "number" || typeof reserved !== "boolean") {
    throw new HttpsError("invalid-argument", "scheduleId, spotNumber y reserved son requeridos.");
  }

  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }

  const note = typeof request.data.note === "string" ? request.data.note.trim().slice(0, MAX_NOTE_LENGTH) : null;

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const scheduleRef = tenantRef.collection("schedules").doc(scheduleId);
  const noteRef = spotNoteRef(tenantRef, scheduleId, spotNumber);
  const writeNote = (tx: FirebaseFirestore.Transaction) => {
    if (note) {
      tx.set(noteRef, { scheduleId, spotNumber, note, updatedBy: request.auth!.uid, updatedAt: Timestamp.now() });
    } else {
      tx.delete(noteRef);
    }
  };

  return adminDb.runTransaction<SetSpotReservationResult>(async (tx) => {
    const scheduleSnap = await tx.get(scheduleRef);
    if (!scheduleSnap.exists) {
      throw new HttpsError("not-found", "La clase no existe.");
    }
    const schedule = scheduleSnap.data() as ScheduleDoc;
    if (schedule.status !== "scheduled") {
      throw new HttpsError("failed-precondition", "Esta clase ya no admite cambios.");
    }
    const takenSpots = schedule.takenSpots ?? [];
    const reservedSpots = schedule.reservedSpots ?? [];

    if (!reserved) {
      if (!reservedSpots.includes(spotNumber)) {
        throw new HttpsError("failed-precondition", "Esa cama no está apartada.");
      }
      const nextTaken = takenSpots.filter((s) => s !== spotNumber);
      const nextReserved = reservedSpots.filter((s) => s !== spotNumber);
      const promotion = await planWaitlistPromotion(tx, tenantRef, scheduleRef, {
        ...schedule,
        bookedCount: Math.max(0, schedule.bookedCount - 1),
        takenSpots: nextTaken,
      });
      const final = promotion.apply();
      tx.update(scheduleRef, {
        bookedCount: final.bookedCount,
        waitlistCount: final.waitlistCount,
        takenSpots: nextTaken,
        reservedSpots: nextReserved,
      });
      tx.delete(noteRef);
      return { reservedSpots: nextReserved };
    }

    // Already set aside and a note came along: only the note changes.
    if (reservedSpots.includes(spotNumber) && note !== null) {
      writeNote(tx);
      return { reservedSpots };
    }

    if (schedule.bookedCount >= schedule.capacity) {
      throw new HttpsError("failed-precondition", "La clase está llena: no quedan camas para apartar.");
    }
    const roomSnap = await tx.get(
      tenantRef.collection("branches").doc(schedule.branchId).collection("rooms").doc(schedule.roomId),
    );
    if (!roomSnap.exists) {
      throw new HttpsError("internal", "La sala no está configurada.");
    }
    const room = roomSnap.data() as RoomDoc;
    if (!room.spots.some((s) => s.spotNumber === spotNumber)) {
      throw new HttpsError("invalid-argument", "Esa cama no existe en esta sala.");
    }
    if (room.blockedSpots.includes(spotNumber)) {
      throw new HttpsError("failed-precondition", "Esa cama está bloqueada por mantenimiento.");
    }
    if (takenSpots.includes(spotNumber)) {
      throw new HttpsError(
        "already-exists",
        reservedSpots.includes(spotNumber) ? "Esa cama ya está apartada." : "Esa cama ya fue tomada por un alumno.",
      );
    }

    const nextReserved = [...reservedSpots, spotNumber];
    tx.update(scheduleRef, {
      bookedCount: schedule.bookedCount + 1,
      takenSpots: [...takenSpots, spotNumber],
      reservedSpots: nextReserved,
    });
    writeNote(tx);
    return { reservedSpots: nextReserved };
  });
});
