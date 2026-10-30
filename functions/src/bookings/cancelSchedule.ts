import { HttpsError, onCall } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import { EMAIL_SECRETS, detailRows, emailLayout, escapeHtml } from "../lib/email";
import { notify } from "../notifications/notify";
import type { BookingDoc, ClassTypeDoc, ScheduleDoc, StudentPassDoc, UserDoc, WaitlistEntryDoc } from "../lib/types";
import { spotNoteRef } from "./setSpotReservation";
import { describeClass, greeting, loadTenant, studentAppUrl } from "../notifications/emails";

interface CancelScheduleInput {
  scheduleId: string;
  /** Optional note shown to students ("la instructora está enferma"). */
  reason?: string;
}

interface CancelScheduleResult {
  refundedBookings: number;
  removedFromWaitlist: number;
}

/**
 * Staff cancels a whole class: every confirmed booking is canceled with its credits
 * refunded in full (the studio canceled, so no late-cancel penalty), the waitlist is
 * cleared (those students were never charged), and the schedule stops being bookable.
 * Everything happens in one transaction; the "clase cancelada" emails go out after it
 * commits and can never undo it.
 */
export const cancelSchedule = onCall<CancelScheduleInput>({ secrets: EMAIL_SECRETS }, async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  const scheduleId = request.data?.scheduleId;
  if (!scheduleId || typeof scheduleId !== "string") {
    throw new HttpsError("invalid-argument", "scheduleId es requerido.");
  }
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 300) : "";

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const scheduleRef = tenantRef.collection("schedules").doc(scheduleId);

  const outcome = await adminDb.runTransaction(async (tx) => {
    // ── Reads (all before any write, as Firestore transactions require) ──
    const scheduleSnap = await tx.get(scheduleRef);
    if (!scheduleSnap.exists) {
      throw new HttpsError("not-found", "La clase no existe.");
    }
    const schedule = scheduleSnap.data() as ScheduleDoc;
    if (schedule.status !== "scheduled") {
      throw new HttpsError("failed-precondition", "Esta clase ya no está programada.");
    }
    if (schedule.endAt.toMillis() <= Date.now()) {
      throw new HttpsError("failed-precondition", "No puedes cancelar una clase que ya terminó.");
    }

    const [bookingsSnap, heldSnap, waitlistSnap, classTypeSnap] = await Promise.all([
      tx.get(
        tenantRef.collection("bookings").where("scheduleId", "==", scheduleId).where("status", "==", "confirmed"),
      ),
      // Seats held while a payment is reviewed: nothing was charged, just release them.
      tx.get(
        tenantRef
          .collection("bookings")
          .where("scheduleId", "==", scheduleId)
          .where("status", "==", "pending_payment"),
      ),
      tx.get(tenantRef.collection("waitlist").where("scheduleId", "==", scheduleId)),
      tx.get(tenantRef.collection("classTypes").doc(schedule.classTypeId)),
    ]);
    const creditsPerBooking = (classTypeSnap.data() as ClassTypeDoc | undefined)?.requiredCredits ?? 1;

    // Credits to give back per pass (a pass could in theory cover more than one booking).
    const refundByPass = new Map<string, number>();
    for (const bookingDoc of bookingsSnap.docs) {
      const passId = (bookingDoc.data() as BookingDoc).passUsedId;
      if (passId) refundByPass.set(passId, (refundByPass.get(passId) ?? 0) + creditsPerBooking);
    }
    const passSnaps = await Promise.all(
      [...refundByPass.keys()].map((passId) => tx.get(tenantRef.collection("studentPasses").doc(passId))),
    );

    // ── Writes ──
    const now = Timestamp.now();
    for (const passSnap of passSnaps) {
      if (!passSnap.exists) continue;
      const pass = passSnap.data() as StudentPassDoc;
      tx.update(passSnap.ref, {
        remainingCredits: pass.remainingCredits + (refundByPass.get(passSnap.id) ?? 0),
        status: "active",
      });
    }
    for (const bookingDoc of bookingsSnap.docs) {
      tx.update(bookingDoc.ref, { status: "canceled", canceledAt: now, canceledByStudio: true });
    }
    for (const heldDoc of heldSnap.docs) {
      tx.update(heldDoc.ref, { status: "canceled", canceledAt: now, canceledByStudio: true });
      const intentId = (heldDoc.data() as BookingDoc).holdPurchaseIntentId;
      // The purchase stays pending (they may still pay for the credits); only the seat goes.
      if (intentId) tx.update(adminDb.collection("purchaseIntents").doc(intentId), { holdStatus: "released" });
    }
    for (const entryDoc of waitlistSnap.docs) {
      tx.delete(entryDoc.ref);
    }
    for (const spotNumber of schedule.reservedSpots ?? []) {
      tx.delete(spotNoteRef(tenantRef, scheduleId, spotNumber));
    }
    tx.update(scheduleRef, {
      status: "canceled",
      bookedCount: 0,
      waitlistCount: 0,
      takenSpots: [],
      reservedSpots: [],
      canceledAt: now,
      cancelReason: reason || null,
    });

    return {
      schedule,
      bookedStudentIds: bookingsSnap.docs.map((d) => (d.data() as BookingDoc).studentId),
      // "Not charged" group: waitlisted students and seats held pending payment.
      waitlistStudentIds: [
        ...waitlistSnap.docs.map((d) => (d.data() as WaitlistEntryDoc).studentId),
        ...heldSnap.docs.map((d) => (d.data() as BookingDoc).studentId),
      ],
      creditsPerBooking,
    };
  });

  // ── Notifications (best effort, after the commit) ──
  try {
    await notifyStudents({ tenantId, scheduleId, reason, ...outcome });
  } catch (err) {
    logger.error("cancelSchedule: notifications failed", { tenantId, scheduleId, err: String(err) });
  }

  return {
    refundedBookings: outcome.bookedStudentIds.length,
    removedFromWaitlist: outcome.waitlistStudentIds.length,
  } satisfies CancelScheduleResult;
});

async function notifyStudents(params: {
  tenantId: string;
  scheduleId: string;
  reason: string;
  schedule: ScheduleDoc;
  bookedStudentIds: string[];
  waitlistStudentIds: string[];
  creditsPerBooking: number;
}) {
  const { tenantId, scheduleId, reason, schedule, bookedStudentIds, waitlistStudentIds, creditsPerBooking } = params;
  const recipients = [
    ...bookedStudentIds.map((id) => ({ id, wasBooked: true })),
    ...waitlistStudentIds.map((id) => ({ id, wasBooked: false })),
  ];
  if (recipients.length === 0) return;

  const [tenant, info] = await Promise.all([loadTenant(tenantId), describeClass(tenantId, schedule)]);
  if (!tenant) return;
  const details = detailRows([
    ["Clase", info.className],
    ["Día", info.dateLabel],
    ["Hora", info.timeLabel],
    ["Sede", info.branchLabel],
  ]);
  const reasonHtml = reason
    ? `<p style="margin:0 0 4px;padding:12px 14px;background:#FAF9F6;border-radius:12px;color:#3B3E46">${escapeHtml(reason)}</p>`
    : "";

  const users = await adminDb.getAll(...recipients.map((r) => adminDb.collection("users").doc(r.id)));
  await Promise.allSettled(
    recipients.map(({ id, wasBooked }, i) => {
      const student = users[i]?.exists ? (users[i]!.data() as UserDoc) : null;
      const refundText = wasBooked
        ? `Te devolvimos ${creditsPerBooking === 1 ? "tu crédito" : `tus ${creditsPerBooking} créditos`}, ya puedes usarlo en otra clase.`
        : "No se te cobró nada por esta clase.";
      if ((student as { demo?: boolean } | null)?.demo) return Promise.resolve();
      return notify({
        tenantId,
        kind: "class_canceled",
        userId: id,
        key: `class_canceled:${scheduleId}:${id}`,
        title: "Clase cancelada",
        body: `El estudio canceló ${info.className} de ${info.dateLabel.toLowerCase()} ${info.timeLabel}. ${
          wasBooked ? `Te devolvimos ${creditsPerBooking === 1 ? "1 crédito" : `${creditsPerBooking} créditos`}.` : "No se te cobró nada."
        }${reason ? ` Motivo: ${reason}` : ""}`,
        cta: { label: "Reservar otra", path: `/s/${tenant.slug}` },
        refPath: `tenants/${tenantId}/schedules/${scheduleId}`,
        email: {
          replyTo: tenant.profile?.email,
          subject: `Clase cancelada · ${info.className}, ${info.dateLabel.toLowerCase()} ${info.timeLabel}`,
          html: emailLayout({
            studioName: tenant.name,
            title: "Tu clase fue cancelada",
            body: `${greeting(student)}<p style="margin:0 0 10px">${escapeHtml(tenant.name)} canceló esta clase. ${refundText}</p>${reasonHtml}${details}`,
            cta: { label: "Reservar otra clase", url: studentAppUrl(tenant) },
          }),
        },
      });
    }),
  );
}
