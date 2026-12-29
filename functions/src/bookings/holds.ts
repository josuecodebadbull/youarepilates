import { onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import type { DocumentReference, DocumentSnapshot, Transaction } from "firebase-admin/firestore";

import { adminDb, Timestamp } from "../lib/admin";
import { EMAIL_SECRETS, detailRows, emailLayout, escapeHtml, folioFor, formatMoney } from "../lib/email";
import { notify } from "../notifications/notify";
import type { BookingDoc, ClassTypeDoc, PurchaseIntentDoc, ScheduleDoc, StudentPassDoc } from "../lib/types";
import { greeting, loadTenant, loadUser, sendBookingConfirmedEmail, studentAppUrl } from "../notifications/emails";
import { planWaitlistPromotion } from "../waitlist/promoteWaitlist";
import { passCoversClass } from "./passValidity";

/**
 * Seat holds ("apartados"): a student without credits picks a class and a package; the
 * seat is held as a `pending_payment` booking while the studio reviews the payment.
 * This file resolves them:
 *   - payment confirmed → the booking is charged from the new credits and confirmed
 *   - payment rejected / purchase canceled / hold expired → the seat is released
 *     (and handed to the waitlist, if anyone is waiting)
 */

/** How long a seat stays held at most (it also ends when the class starts). */
export const HOLD_MAX_MS = 24 * 60 * 60 * 1000;

/**
 * Reads everything needed to release a held seat and returns the writes to do it.
 * Call before any other write in the transaction (Firestore: reads before writes).
 */
export async function planSeatRelease(tx: Transaction, tenantRef: DocumentReference, bookingSnap: DocumentSnapshot) {
  const booking = bookingSnap.data() as BookingDoc;
  const scheduleRef = tenantRef.collection("schedules").doc(booking.scheduleId);
  const scheduleSnap = await tx.get(scheduleRef);
  const schedule = scheduleSnap.exists ? (scheduleSnap.data() as ScheduleDoc) : null;

  const takenSpots = (schedule?.takenSpots ?? []).filter((s) => s !== booking.spotNumber);
  const promotion =
    schedule && schedule.status === "scheduled"
      ? await planWaitlistPromotion(tx, tenantRef, scheduleRef, {
          ...schedule,
          bookedCount: Math.max(0, schedule.bookedCount - 1),
          takenSpots,
        })
      : null;

  return () => {
    tx.update(bookingSnap.ref, { status: "canceled", canceledAt: Timestamp.now() });
    if (!schedule) return;
    if (promotion) {
      const final = promotion.apply();
      tx.update(scheduleRef, { bookedCount: final.bookedCount, waitlistCount: final.waitlistCount, takenSpots });
    } else {
      tx.update(scheduleRef, { bookedCount: Math.max(0, schedule.bookedCount - 1), takenSpots });
    }
  };
}

/** Resolves the held seat when the studio decides on (or the student cancels) the purchase. */
export const onPurchaseIntentHoldResolved = onDocumentUpdated(
  { document: "purchaseIntents/{intentId}", secrets: EMAIL_SECRETS, region: "us-central1" },
  async (event) => {
    const before = event.data?.before.data() as PurchaseIntentDoc | undefined;
    const after = event.data?.after.data() as PurchaseIntentDoc | undefined;
    if (!before || !after?.holdBookingId) return;
    if (before.status !== "pending" || after.status === "pending") return;

    const intentRef = event.data!.after.ref;
    const tenantRef = adminDb.collection("tenants").doc(after.tenantId);
    const bookingRef = tenantRef.collection("bookings").doc(after.holdBookingId);

    const outcome = await adminDb.runTransaction(async (tx) => {
      // ── Reads ──
      const bookingSnap = await tx.get(bookingRef);
      if (!bookingSnap.exists) return "gone" as const;
      const booking = bookingSnap.data() as BookingDoc;
      if (booking.status !== "pending_payment") return "gone" as const; // already expired/released

      if (after.status === "paid") {
        const scheduleSnap = await tx.get(tenantRef.collection("schedules").doc(booking.scheduleId));
        const schedule = scheduleSnap.data() as ScheduleDoc | undefined;
        const classTypeSnap = schedule
          ? await tx.get(tenantRef.collection("classTypes").doc(schedule.classTypeId))
          : null;
        const required = (classTypeSnap?.data() as ClassTypeDoc | undefined)?.requiredCredits ?? 1;
        const now = Timestamp.now();
        const passesSnap = await tx.get(
          tenantRef
            .collection("studentPasses")
            .where("studentId", "==", booking.studentId)
            .where("status", "==", "active")
            .orderBy("expiresAt", "asc"),
        );
        const pass = schedule
          ? passesSnap.docs.find((d) => passCoversClass(d.data() as StudentPassDoc, required, schedule.startAt, now))
          : undefined;
        const classStillOn = schedule?.status === "scheduled" && schedule.endAt.toMillis() > now.toMillis();

        if (pass && classStillOn) {
          // ── Writes: charge the credit and confirm the booking ──
          const remaining = (pass.data() as StudentPassDoc).remainingCredits - required;
          tx.update(pass.ref, { remainingCredits: remaining, status: remaining === 0 ? "depleted" : "active" });
          tx.update(bookingRef, { status: "confirmed", passUsedId: pass.id, holdExpiresAt: null });
          tx.update(intentRef, { holdStatus: "confirmed" });
          return "confirmed" as const;
        }
        // Paid, but the credits don't cover the class or the class is gone: release the seat,
        // the student keeps the credits.
      }

      const release = await planSeatRelease(tx, tenantRef, bookingSnap);
      // ── Writes ──
      release();
      tx.update(intentRef, { holdStatus: "released" });
      return "released" as const;
    });

    logger.info("Hold resolved", { intentId: event.params.intentId, outcome });
    if (outcome === "confirmed") {
      const confirmed = (await bookingRef.get()).data() as BookingDoc;
      await sendBookingConfirmedEmail(after.tenantId, bookingRef.id, confirmed, { afterPayment: true });
    } else if (after.status === "paid") {
      // Paid, but the seat couldn't be kept (hold expired first, or the class was canceled):
      // tell them the payment went through and the credits are theirs.
      const [tenant, student] = await Promise.all([loadTenant(after.tenantId), loadUser(after.studentId)]);
      if (tenant && student) {
        await notify({
          tenantId: after.tenantId,
          kind: "payment_confirmed",
          userId: after.studentId,
          key: `payment_confirmed:${event.params.intentId}`,
          title: "¡Pago confirmado!",
          body: `${after.holdLabel ? `Tu lugar en ${after.holdLabel} ya no estaba disponible, pero t` : "T"}us ${after.creditAmount} ${after.creditAmount === 1 ? "crédito quedó activo" : "créditos quedaron activos"}. Reserva otra clase.`,
          cta: { label: "Reservar", path: `/s/${tenant.slug}` },
          refPath: `purchaseIntents/${event.params.intentId}`,
          email: {
            replyTo: tenant.profile?.email,
            subject: `Pago confirmado · ${after.creditAmount} ${after.creditAmount === 1 ? "crédito" : "créditos"} disponibles`,
            html: emailLayout({
              studioName: tenant.name,
              title: "Tu pago está confirmado",
              body: `${greeting(student)}<p style="margin:0">Confirmamos que recibimos tu pago, pero ${
                after.holdLabel ? `el lugar que apartaste en <strong>${escapeHtml(after.holdLabel)}</strong>` : "tu lugar apartado"
              } ya no estaba disponible. Tus créditos quedaron activos para que reserves otra clase.</p>${detailRows([
                ["Paquete", after.packageName],
                ["Créditos", String(after.creditAmount)],
                ["Monto", formatMoney(after.price)],
                ["Folio", folioFor(event.params.intentId)],
              ])}`,
              cta: { label: "Reservar otra clase", url: studentAppUrl(tenant) },
            }),
          },
        });
      }
    }
  },
);

/**
 * Releases holds that ran out of time (24 h, or the class started) so unpaid seats go
 * back on sale. The purchase request itself stays pending: if the studio confirms it
 * later, the student still gets the credits — just not that seat.
 */
export const releaseExpiredHolds = onSchedule({ schedule: "every 15 minutes", region: "us-central1" }, async () => {
  const expired = await adminDb
    .collectionGroup("bookings")
    .where("status", "==", "pending_payment")
    .where("holdExpiresAt", "<=", Timestamp.now())
    .limit(100)
    .get();

  for (const doc of expired.docs) {
    const tenantRef = doc.ref.parent.parent!;
    try {
      await adminDb.runTransaction(async (tx) => {
        const bookingSnap = await tx.get(doc.ref);
        const booking = bookingSnap.data() as BookingDoc | undefined;
        if (booking?.status !== "pending_payment") return;
        const release = await planSeatRelease(tx, tenantRef, bookingSnap);
        release();
        if (booking.holdPurchaseIntentId) {
          tx.update(adminDb.collection("purchaseIntents").doc(booking.holdPurchaseIntentId), {
            holdStatus: "released",
          });
        }
      });
    } catch (err) {
      logger.error("Could not release expired hold", { path: doc.ref.path, err: String(err) });
    }
  }
  if (!expired.empty) logger.info("Expired holds released", { count: expired.size });
});
