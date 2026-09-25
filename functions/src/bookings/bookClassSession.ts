import { HttpsError, onCall } from "firebase-functions/v2/https";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import type {
  BookingDoc,
  ClassTypeDoc,
  RoomDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
  UserDoc,
  WaitlistEntryDoc,
} from "../lib/types";

interface BookClassSessionInput {
  scheduleId: string;
  /** Optional: the student's preferred bed/reformer. Omit for automatic assignment. */
  spotNumber?: number;
  /** Staff/owner only: the student being booked. Students always book for themselves. */
  studentId?: string;
  /**
   * Staff/owner only: skip the student-facing restrictions (no credits, waiver unsigned,
   * advanced level not unlocked). Without it, those come back as an `overridable` error so
   * the admin UI can ask for confirmation first.
   */
  override?: boolean;
}

interface BookClassSessionResult {
  bookingId: string;
  status: "confirmed" | "waitlisted";
  /** Restrictions that were skipped because the admin confirmed the override. */
  overridden: string[];
}

/** A restriction an admin may knowingly bypass; `details.overridable` lets the UI offer that. */
function overridableError(message: string): HttpsError {
  return new HttpsError("failed-precondition", message, { overridable: true });
}

/**
 * Flujo A del spec: transacción atómica de reserva. Todo lo que decide si la clase está
 * llena, si el alumno ya tiene créditos vigentes, o si ya está inscrito, se lee y escribe
 * dentro de la misma transacción de Firestore — así dos alumnos reservando el último lugar
 * en el mismo instante nunca pueden sobrevender la clase (uno de los dos reintentará la
 * transacción con datos frescos y verá `bookedCount === capacity`).
 */
export const bookClassSession = onCall<BookClassSessionInput>(async (request) => {
  const claims = requireRole(request, "student", "staff", "tenant_owner");
  const { scheduleId, spotNumber, override = false } = request.data ?? ({} as BookClassSessionInput);
  if (!scheduleId) {
    throw new HttpsError("invalid-argument", "scheduleId es requerido.");
  }

  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }

  const isStaffBooking = claims.role !== "student";
  const studentId = isStaffBooking ? request.data.studentId : request.auth!.uid;
  if (!studentId) {
    throw new HttpsError("invalid-argument", "studentId es requerido.");
  }
  const canOverride = isStaffBooking && override;
  const overridden: string[] = [];
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const scheduleRef = tenantRef.collection("schedules").doc(scheduleId);

  const result = await adminDb.runTransaction<BookClassSessionResult>(async (tx) => {
    const [scheduleSnap, tenantSnap] = await Promise.all([tx.get(scheduleRef), tx.get(tenantRef)]);
    if (!scheduleSnap.exists) {
      throw new HttpsError("not-found", "La clase no existe.");
    }
    const schedule = scheduleSnap.data() as ScheduleDoc;
    if (schedule.status !== "scheduled") {
      throw new HttpsError("failed-precondition", "Esta clase ya no admite reservas.");
    }

    const tenant = tenantSnap.data() as TenantDoc;

    const userSnap = await tx.get(adminDb.collection("users").doc(studentId));
    const user = userSnap.data() as UserDoc | undefined;
    if (isStaffBooking && (user?.tenantId !== tenantId || user?.role !== "student")) {
      throw new HttpsError("not-found", "El alumno no pertenece a este estudio.");
    }

    // Carta responsiva firmada — verificación real, no solo en el cliente: sin esto
    // cualquiera podría saltarse la firma llamando la función directamente. Un tenant
    // creado antes de esta funcionalidad no tiene `waiver` todavía, lo cual equivale a
    // "no requiere firma".
    const waiverVersion = tenant.waiver?.version ?? 0;
    if (waiverVersion > 0) {
      const signatureSnap = await tx.get(
        tenantRef
          .collection("waiverSignatures")
          .where("studentId", "==", studentId)
          .where("version", "==", waiverVersion)
          .limit(1),
      );
      if (signatureSnap.empty) {
        if (!isStaffBooking) {
          throw new HttpsError(
            "failed-precondition",
            "Debes firmar la carta responsiva antes de reservar. Ve a tu Perfil.",
          );
        }
        if (!canOverride) throw overridableError("El alumno no ha firmado la carta responsiva.");
        overridden.push("waiver");
      }
    }

    const existingBookingSnap = await tx.get(
      tenantRef
        .collection("bookings")
        .where("scheduleId", "==", scheduleId)
        .where("studentId", "==", studentId)
        .where("status", "==", "confirmed")
        .limit(1),
    );
    if (!existingBookingSnap.empty) {
      throw new HttpsError("already-exists", "Ya estás inscrito en esta clase.");
    }

    const classTypeSnap = await tx.get(tenantRef.collection("classTypes").doc(schedule.classTypeId));
    if (!classTypeSnap.exists) {
      throw new HttpsError("internal", "El tipo de clase no está configurado.");
    }
    const classType = classTypeSnap.data() as ClassTypeDoc;

    const minValidated =
      classType.minValidatedClasses ?? (classType.level === "avanzado" ? tenant.settings.minBasicClassesForAdvanced : 0);
    if (minValidated > 0) {
      const validated = user?.validatedBasicClasses ?? 0;
      if (validated < minValidated) {
        const message = isStaffBooking
          ? `El alumno tiene ${validated} de ${minValidated} clases validadas para tomar esta clase.`
          : `Necesitas al menos ${minValidated} clases validadas por un coach para tomar esta clase.`;
        if (!canOverride) {
          throw isStaffBooking ? overridableError(message) : new HttpsError("failed-precondition", message);
        }
        overridden.push("advanced_level");
      }
    }

    // Clase llena -> lista de espera FIFO, sin cobrar créditos todavía.
    if (schedule.bookedCount >= schedule.capacity) {
      const waitlistRef = tenantRef.collection("waitlist").doc();
      tx.set(waitlistRef, {
        scheduleId,
        studentId,
        position: schedule.waitlistCount + 1,
        createdAt: Timestamp.now(),
      } satisfies WaitlistEntryDoc);
      tx.update(scheduleRef, { waitlistCount: schedule.waitlistCount + 1 });
      return { bookingId: waitlistRef.id, status: "waitlisted", overridden };
    }

    let confirmedSpotNumber: number | null = null;
    const takenSpots = schedule.takenSpots ?? [];
    if (typeof spotNumber === "number") {
      const roomSnap = await tx.get(
        tenantRef.collection("branches").doc(schedule.branchId).collection("rooms").doc(schedule.roomId),
      );
      if (!roomSnap.exists) {
        throw new HttpsError("internal", "La sala no está configurada.");
      }
      const room = roomSnap.data() as RoomDoc;
      const spotExists = room.spots.some((s) => s.spotNumber === spotNumber);
      if (!spotExists) {
        throw new HttpsError("invalid-argument", "Esa cama no existe en esta sala.");
      }
      if (room.blockedSpots.includes(spotNumber)) {
        throw new HttpsError("failed-precondition", "Esa cama está bloqueada por mantenimiento.");
      }
      if (takenSpots.includes(spotNumber)) {
        throw new HttpsError("already-exists", "Esa cama ya fue tomada por otro alumno.");
      }
      confirmedSpotNumber = spotNumber;
    }

    const now = Timestamp.now();
    const passesSnap = await tx.get(
      tenantRef
        .collection("studentPasses")
        .where("studentId", "==", studentId)
        .where("status", "==", "active")
        .orderBy("expiresAt", "asc"),
    );

    const validPassDoc = passesSnap.docs.find((doc) => {
      const pass = doc.data() as StudentPassDoc;
      return pass.remainingCredits >= classType.requiredCredits && pass.expiresAt.toMillis() > now.toMillis();
    });

    if (!validPassDoc) {
      if (!isStaffBooking) {
        throw new HttpsError("failed-precondition", "No tienes créditos suficientes o vigentes.");
      }
      if (!canOverride) throw overridableError("El alumno no tiene créditos suficientes o vigentes.");
      overridden.push("no_credits");
    }

    // A courtesy booking with no pass charges nothing (and so has nothing to refund later).
    if (validPassDoc) {
      const pass = validPassDoc.data() as StudentPassDoc;
      const remainingCredits = pass.remainingCredits - classType.requiredCredits;
      tx.update(validPassDoc.ref, {
        remainingCredits,
        status: remainingCredits === 0 ? "depleted" : "active",
      });
    }
    tx.update(scheduleRef, {
      bookedCount: schedule.bookedCount + 1,
      ...(confirmedSpotNumber !== null
        ? { takenSpots: [...takenSpots, confirmedSpotNumber] }
        : {}),
    });

    const bookingRef = tenantRef.collection("bookings").doc();
    tx.set(bookingRef, {
      scheduleId,
      studentId,
      spotNumber: confirmedSpotNumber,
      status: "confirmed",
      passUsedId: validPassDoc?.id ?? "",
      createdAt: now,
      canceledAt: null,
      ...(isStaffBooking ? { bookedBy: request.auth!.uid, overrides: overridden } : {}),
    } satisfies BookingDoc);

    return { bookingId: bookingRef.id, status: "confirmed", overridden };
  });

  return result;
});
