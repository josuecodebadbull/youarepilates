import type {
  CollectionReference,
  DocumentReference,
  DocumentSnapshot,
  QueryDocumentSnapshot,
  Transaction,
} from "firebase-admin/firestore";

import { passCoversClass } from "../bookings/passValidity";
import { Timestamp } from "../lib/admin";
import type { BookingDoc, ScheduleDoc, StudentPassDoc, WaitlistEntryDoc } from "../lib/types";

export interface PromotionResult {
  /** bookedCount/waitlistCount after the seat was freed AND any promotions — write these once. */
  bookedCount: number;
  waitlistCount: number;
}

export interface PlannedPromotion {
  /** Performs the writes. Call it after every other read of the transaction is done. */
  apply: () => PromotionResult;
}

/**
 * Plans filling a freed seat from the waitlist (lowest `position` first), charging the
 * credit the same way `bookClassSession` does. A candidate with no valid pass left is
 * dropped from the queue and the next one is tried, up to a small bound — enough for
 * MVP traffic without a separate queue worker.
 *
 * Firestore transactions require every read to happen before any write, so this is
 * split in two: `planWaitlistPromotion` does ALL the reads (call it before your own
 * writes), and the returned `apply()` does all the writes. `schedule` must already
 * reflect the freed seat (bookedCount decremented). The caller writes the returned
 * bookedCount/waitlistCount to the schedule once.
 */
export async function planWaitlistPromotion(
  tx: Transaction,
  tenantRef: DocumentReference,
  scheduleRef: DocumentReference,
  schedule: ScheduleDoc,
): Promise<PlannedPromotion> {
  const unchanged: PlannedPromotion = {
    apply: () => ({ bookedCount: schedule.bookedCount, waitlistCount: schedule.waitlistCount }),
  };
  if (schedule.waitlistCount <= 0 || schedule.bookedCount >= schedule.capacity) return unchanged;

  const classTypeSnap = await tx.get(tenantRef.collection("classTypes").doc(schedule.classTypeId));
  if (!classTypeSnap.exists) return unchanged;
  const requiredCredits = (classTypeSnap.data() as { requiredCredits: number }).requiredCredits;

  const waitlistCollection = tenantRef.collection("waitlist") as CollectionReference<WaitlistEntryDoc>;
  const candidatesSnap = await tx.get(
    waitlistCollection.where("scheduleId", "==", scheduleRef.id).orderBy("position", "asc").limit(5),
  );

  // ── Reads: each candidate's passes, in queue order, until one can be promoted ──
  const now = Timestamp.now();
  const candidates: { entry: QueryDocumentSnapshot<WaitlistEntryDoc>; pass: DocumentSnapshot | undefined }[] = [];
  for (const entryDoc of candidatesSnap.docs) {
    const passesSnap = await tx.get(
      tenantRef
        .collection("studentPasses")
        .where("studentId", "==", entryDoc.data().studentId)
        .where("status", "==", "active")
        .orderBy("expiresAt", "asc"),
    );
    const validPass = passesSnap.docs.find((doc) =>
      passCoversClass(doc.data() as StudentPassDoc, requiredCredits, schedule.startAt, now),
    );
    candidates.push({ entry: entryDoc, pass: validPass });
    if (validPass) break; // one freed seat → one promotion
  }

  return {
    apply: () => {
      let remainingCapacity = schedule.capacity - schedule.bookedCount;
      let waitlistDelta = 0;
      for (const { entry, pass } of candidates) {
        if (remainingCapacity <= 0) break;
        if (!pass) {
          // No usable credits anymore — drop them from the queue and try the next one.
          tx.delete(entry.ref);
          waitlistDelta -= 1;
          continue;
        }
        const passData = pass.data() as StudentPassDoc;
        const remainingCredits = passData.remainingCredits - requiredCredits;
        tx.update(pass.ref, { remainingCredits, status: remainingCredits === 0 ? "depleted" : "active" });
        tx.set(tenantRef.collection("bookings").doc(), {
          scheduleId: scheduleRef.id,
          studentId: entry.data().studentId,
          spotNumber: null,
          status: "confirmed",
          passUsedId: pass.id,
          createdAt: now,
          canceledAt: null,
          promotedFromWaitlist: true,
        } satisfies BookingDoc);
        tx.delete(entry.ref);
        remainingCapacity -= 1;
        waitlistDelta -= 1;
        // The "¡Se liberó tu lugar!" email goes out from onBookingCreated (notifications/emails.ts).
      }
      return {
        bookedCount: schedule.capacity - remainingCapacity,
        waitlistCount: Math.max(0, schedule.waitlistCount + waitlistDelta),
      };
    },
  };
}
