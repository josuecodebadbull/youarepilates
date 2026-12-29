import { HttpsError, onCall } from "firebase-functions/v2/https";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import { EMAIL_TIME_ZONE } from "../lib/email";
import { HOLD_MAX_MS } from "./holds";
import { expiryCoversClass, passCoversClass } from "./passValidity";
import { spotNoteRef } from "./setSpotReservation";
import type {
  BookingDoc,
  ClassTypeDoc,
  PackageDoc,
  PurchaseIntentDoc,
  RoomDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
  UserDoc,
  WaitlistEntryDoc,
} from "../lib/types";
import { DEFAULT_MIN_BOOKING_HOURS } from "../lib/types";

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
  /**
   * Students only: if they don't have enough credits, hold the seat and start buying
   * this package instead of failing. The hold resolves when the studio confirms or
   * rejects the payment (see bookings/holds.ts).
   */
  payWithPackageId?: string;
}

interface BookClassSessionResult {
  bookingId: string;
  status: "confirmed" | "waitlisted" | "held";
  /** Set when status is "held": the purchase the student now has to pay. */
  purchaseIntentId?: string;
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
  const { scheduleId, spotNumber, override = false, payWithPackageId } = request.data ?? ({} as BookClassSessionInput);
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
    if (tenant.subscriptionStatus === "canceled") {
      throw new HttpsError("failed-precondition", "Este estudio no está recibiendo reservas por ahora.");
    }

    // Anticipación mínima: solo limita a los alumnos; el staff puede inscribir hasta el final.
    const minBookingHours = tenant.settings.minBookingHours ?? DEFAULT_MIN_BOOKING_HOURS;
    if (!isStaffBooking && minBookingHours > 0) {
      const hoursUntilClass = (schedule.startAt.toMillis() - Date.now()) / 3_600_000;
      if (hoursUntilClass < minBookingHours) {
        throw new HttpsError(
          "failed-precondition",
          `Las reservas cierran ${minBookingHours} h antes de la clase. Escríbele al estudio si aún quieres entrar.`,
        );
      }
    }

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
        .where("status", "in", ["confirmed", "pending_payment"])
        .limit(1),
    );
    if (!existingBookingSnap.empty) {
      throw new HttpsError(
        "already-exists",
        (existingBookingSnap.docs[0]!.data() as BookingDoc).status === "pending_payment"
          ? "Ya apartaste esta clase; falta que el estudio confirme tu pago."
          : "Ya estás inscrito en esta clase.",
      );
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

    // Staff assigning a bed they had set aside (setSpotReservation): its seat is already
    // counted in bookedCount/takenSpots, so the booking takes it over instead of adding one.
    const reservedSpots = schedule.reservedSpots ?? [];
    const claimsReservedSpot = isStaffBooking && typeof spotNumber === "number" && reservedSpots.includes(spotNumber);

    // Clase llena -> lista de espera FIFO, sin cobrar créditos todavía.
    if (schedule.bookedCount >= schedule.capacity && !claimsReservedSpot) {
      const existingEntrySnap = await tx.get(
        tenantRef
          .collection("waitlist")
          .where("scheduleId", "==", scheduleId)
          .where("studentId", "==", studentId)
          .limit(1),
      );
      if (!existingEntrySnap.empty) {
        throw new HttpsError("already-exists", "Ya estás en la lista de espera de esta clase.");
      }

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
      if (takenSpots.includes(spotNumber) && !claimsReservedSpot) {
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

    const validPassDoc = passesSnap.docs.find((doc) =>
      passCoversClass(doc.data() as StudentPassDoc, classType.requiredCredits, schedule.startAt, now),
    );

    if (!validPassDoc && !isStaffBooking && payWithPackageId) {
      // ── Hold the seat and start the purchase (reads first, then writes) ──
      const [otherHoldSnap, packageSnap] = await Promise.all([
        tx.get(
          tenantRef
            .collection("bookings")
            .where("studentId", "==", studentId)
            .where("status", "==", "pending_payment")
            .limit(1),
        ),
        tx.get(tenantRef.collection("packages").doc(payWithPackageId)),
      ]);
      if (!otherHoldSnap.empty) {
        throw new HttpsError(
          "failed-precondition",
          "Ya tienes otra clase apartada esperando tu pago. Termina ese pago (o cancélalo en Precios) antes de apartar otra.",
        );
      }
      const pkg = packageSnap.data() as PackageDoc | undefined;
      if (!pkg || pkg.active === false) {
        throw new HttpsError("failed-precondition", "Ese paquete ya no está disponible.");
      }
      if (pkg.creditAmount < classType.requiredCredits) {
        throw new HttpsError(
          "failed-precondition",
          `Esta clase cuesta ${classType.requiredCredits} créditos; elige un paquete que los incluya.`,
        );
      }

      if (!expiryCoversClass(now.toMillis() + pkg.validityDays * 86_400_000, schedule.startAt.toMillis())) {
        throw new HttpsError(
          "failed-precondition",
          `Ese paquete dura ${pkg.validityDays} días y vencería antes de esta clase. Elige uno con más vigencia o una clase más cercana.`,
        );
      }

      const holdExpiresAt = Timestamp.fromMillis(
        Math.min(now.toMillis() + HOLD_MAX_MS, schedule.startAt.toMillis()),
      );
      const start = schedule.startAt.toDate();
      const holdLabel = `${classType.name} · ${start.toLocaleDateString("es-MX", {
        timeZone: EMAIL_TIME_ZONE,
        weekday: "long",
        day: "numeric",
        month: "short",
      })}, ${start.toLocaleTimeString("es-MX", { timeZone: EMAIL_TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false })}`;

      const bookingRef = tenantRef.collection("bookings").doc();
      const intentRef = adminDb.collection("purchaseIntents").doc();
      tx.set(intentRef, {
        tenantId,
        studentId,
        packageId: packageSnap.id,
        packageName: pkg.name,
        creditAmount: pkg.creditAmount,
        price: pkg.price,
        validityDays: pkg.validityDays,
        status: "pending",
        createdAt: now,
        holdBookingId: bookingRef.id,
        holdScheduleId: scheduleId,
        holdLabel,
        holdExpiresAt,
        holdStatus: "held",
      } satisfies PurchaseIntentDoc);
      tx.set(bookingRef, {
        scheduleId,
        studentId,
        spotNumber: confirmedSpotNumber,
        status: "pending_payment",
        passUsedId: "",
        createdAt: now,
        canceledAt: null,
        holdPurchaseIntentId: intentRef.id,
        holdExpiresAt,
      } satisfies BookingDoc);
      tx.update(scheduleRef, {
        bookedCount: schedule.bookedCount + 1,
        ...(confirmedSpotNumber !== null ? { takenSpots: [...takenSpots, confirmedSpotNumber] } : {}),
      });
      return { bookingId: bookingRef.id, status: "held", purchaseIntentId: intentRef.id, overridden };
    }

    if (!validPassDoc) {
      // They do have credits, but the package runs out before the class: say so. Passes come
      // sorted by expiry, so the last match is the one that lasts longest.
      const expiresTooSoon = passesSnap.docs
        .map((doc) => doc.data() as StudentPassDoc)
        .filter((p) => p.remainingCredits >= classType.requiredCredits && p.expiresAt.toMillis() > now.toMillis())
        .pop();
      const expiryLabel = expiresTooSoon?.expiresAt
        .toDate()
        .toLocaleDateString("es-MX", { timeZone: EMAIL_TIME_ZONE, day: "numeric", month: "long" });
      if (!isStaffBooking) {
        throw new HttpsError(
          "failed-precondition",
          expiryLabel
            ? `Tu paquete vence el ${expiryLabel}, antes de esta clase. Elige una clase hasta esa fecha o renueva tu paquete.`
            : "No tienes créditos suficientes o vigentes.",
          { reason: "no_credits" },
        );
      }
      if (!canOverride) {
        throw overridableError(
          expiryLabel
            ? `El paquete del alumno vence el ${expiryLabel}, antes de esta clase.`
            : "El alumno no tiene créditos suficientes o vigentes.",
        );
      }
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
    tx.update(
      scheduleRef,
      claimsReservedSpot
        ? { reservedSpots: reservedSpots.filter((s) => s !== confirmedSpotNumber) }
        : {
            bookedCount: schedule.bookedCount + 1,
            ...(confirmedSpotNumber !== null ? { takenSpots: [...takenSpots, confirmedSpotNumber] } : {}),
          },
    );
    if (claimsReservedSpot && confirmedSpotNumber !== null) {
      tx.delete(spotNoteRef(tenantRef, scheduleId, confirmedSpotNumber));
    }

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
