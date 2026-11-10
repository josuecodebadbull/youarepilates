import { adminDb, Timestamp } from "../lib/admin";
import type { BookingDoc, IntegrationProvider, ScheduleDoc, TenantDoc, UserDoc } from "../lib/types";
import { planWaitlistPromotion } from "../waitlist/promoteWaitlist";

/**
 * Bookings made from a partner app (Wellhub, TotalPass). Provider-agnostic: the partner
 * already charged its member, so these never touch the studio's credits, packages or
 * rewards (`passUsedId` stays ""). They share the class's seats with the studio's own
 * bookings, so seats are claimed in the same kind of transaction as bookClassSession.
 */

export interface ExternalMember {
  provider: IntegrationProvider;
  userId: string;
  name?: string;
  email?: string;
  phone?: string;
}

const USER_FIELD = { wellhub: "wellhubUserId", totalpass: "totalpassUserId" } as const;

/** One profile per partner member and studio; the id is deterministic so retries never duplicate it. */
export function externalStudentId(tenantId: string, member: Pick<ExternalMember, "provider" | "userId">): string {
  const safe = member.userId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 100);
  return `${member.provider}_${tenantId}_${safe}`;
}

/** The studio's profile for this member, created as an accountless student the first time. */
export async function ensureExternalStudent(tenantId: string, member: ExternalMember): Promise<string> {
  const id = externalStudentId(tenantId, member);
  const ref = adminDb.collection("users").doc(id);
  await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      // Keep contact details fresh, but never overwrite what the studio typed with blanks.
      const current = snap.data() as UserDoc;
      const patch: Partial<UserDoc> = {};
      if (member.name && !current.displayName) patch.displayName = member.name;
      if (member.email && !current.email) patch.email = member.email.toLowerCase();
      if (member.phone && !current.phone) patch.phone = member.phone;
      if (Object.keys(patch).length) tx.update(ref, patch);
      return;
    }
    const profile: UserDoc = {
      email: (member.email ?? "").toLowerCase(),
      displayName: member.name?.trim() || `Alumno ${member.provider === "wellhub" ? "Wellhub" : "TotalPass"}`,
      phone: member.phone ?? "",
      role: "student",
      tenantId,
      validatedBasicClasses: 0,
      hasAccount: false,
      [USER_FIELD[member.provider]]: member.userId,
    };
    tx.set(ref, profile);
  });
  return id;
}

export type ExternalBookingOutcome =
  | { accepted: true; bookingId: string; alreadyExisted: boolean }
  | { accepted: false; reason: "class_not_found" | "class_not_bookable" | "class_full" | "studio_inactive" };

function bookingsByExternalId(tenantId: string, provider: IntegrationProvider, externalBookingId: string) {
  return adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("bookings")
    .where("external.provider", "==", provider)
    .where("external.bookingId", "==", externalBookingId)
    .limit(1);
}

/**
 * Claims a seat for a partner booking, or says why not (the caller answers the partner).
 * Idempotent: the same partner booking id twice returns the existing booking.
 * No waitlist: partners expect a yes or no right away.
 */
export async function acceptExternalBooking(input: {
  tenantId: string;
  scheduleId: string;
  member: ExternalMember;
  externalBookingId: string;
  /** The studio's limit of seats this partner may take per class (null = any free seat). */
  maxPerClass?: number | null;
}): Promise<ExternalBookingOutcome> {
  const { tenantId, scheduleId, member, externalBookingId, maxPerClass } = input;
  const studentId = await ensureExternalStudent(tenantId, member);
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const scheduleRef = tenantRef.collection("schedules").doc(scheduleId);

  return adminDb.runTransaction<ExternalBookingOutcome>(async (tx) => {
    const [existingSnap, scheduleSnap, tenantSnap] = await Promise.all([
      tx.get(bookingsByExternalId(tenantId, member.provider, externalBookingId)),
      tx.get(scheduleRef),
      tx.get(tenantRef),
    ]);
    const existing = existingSnap.docs[0];
    if (existing) {
      const status = (existing.data() as BookingDoc).status;
      if (status === "confirmed" || status === "attended") {
        return { accepted: true, bookingId: existing.id, alreadyExisted: true };
      }
    }

    const tenant = tenantSnap.data() as TenantDoc | undefined;
    if (!tenant || tenant.subscriptionStatus === "canceled") {
      return { accepted: false, reason: "studio_inactive" };
    }
    if (!scheduleSnap.exists) return { accepted: false, reason: "class_not_found" };
    const schedule = scheduleSnap.data() as ScheduleDoc;
    if (schedule.status !== "scheduled" || schedule.startAt.toMillis() <= Date.now()) {
      return { accepted: false, reason: "class_not_bookable" };
    }
    if (schedule.bookedCount >= schedule.capacity) return { accepted: false, reason: "class_full" };
    if (typeof maxPerClass === "number") {
      const partnerSeats = await tx.get(
        tenantRef
          .collection("bookings")
          .where("scheduleId", "==", scheduleId)
          .where("source", "==", member.provider)
          .where("status", "in", ["confirmed", "attended"]),
      );
      if (partnerSeats.size >= maxPerClass) return { accepted: false, reason: "class_full" };
    }

    const now = Timestamp.now();
    const bookingRef = tenantRef.collection("bookings").doc();
    tx.set(bookingRef, {
      scheduleId,
      studentId,
      spotNumber: null,
      status: "confirmed",
      passUsedId: "",
      createdAt: now,
      canceledAt: null,
      source: member.provider,
      external: { provider: member.provider, bookingId: externalBookingId, userId: member.userId },
    } satisfies BookingDoc);
    tx.update(scheduleRef, { bookedCount: schedule.bookedCount + 1 });
    return { accepted: true, bookingId: bookingRef.id, alreadyExisted: false };
  });
}

/**
 * The member canceled from the partner app: frees the seat and promotes the waitlist.
 * Penalties are the partner's business (it already decides whether its member loses
 * the visit), so there's no credit to refund or keep. Idempotent.
 */
export async function cancelExternalBooking(input: {
  tenantId: string;
  provider: IntegrationProvider;
  externalBookingId: string;
}): Promise<{ found: boolean; bookingId?: string }> {
  const { tenantId, provider, externalBookingId } = input;
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  return adminDb.runTransaction(async (tx) => {
    const found = (await tx.get(bookingsByExternalId(tenantId, provider, externalBookingId))).docs[0];
    if (!found) return { found: false };
    const booking = found.data() as BookingDoc;
    if (booking.status !== "confirmed") return { found: true, bookingId: found.id };

    const scheduleRef = tenantRef.collection("schedules").doc(booking.scheduleId);
    const scheduleSnap = await tx.get(scheduleRef);
    const schedule = scheduleSnap.data() as ScheduleDoc | undefined;
    const takenSpots =
      schedule && booking.spotNumber !== null
        ? (schedule.takenSpots ?? []).filter((s) => s !== booking.spotNumber)
        : (schedule?.takenSpots ?? []);
    const promotion = schedule
      ? await planWaitlistPromotion(tx, tenantRef, scheduleRef, {
          ...schedule,
          bookedCount: Math.max(0, schedule.bookedCount - 1),
          takenSpots,
        })
      : null;

    tx.update(found.ref, { status: "canceled", canceledAt: Timestamp.now(), canceledBy: provider });
    if (schedule && promotion) {
      const final = promotion.apply();
      tx.update(scheduleRef, { bookedCount: final.bookedCount, waitlistCount: final.waitlistCount, takenSpots });
    }
    return { found: true, bookingId: found.id };
  });
}

/** The member checked in from the partner app and the partner accepted our validation. */
export async function markExternalCheckIn(input: {
  tenantId: string;
  provider: IntegrationProvider;
  bookingId: string;
}): Promise<void> {
  const ref = adminDb.collection("tenants").doc(input.tenantId).collection("bookings").doc(input.bookingId);
  await ref.update({ status: "attended", "external.checkInValidatedAt": Timestamp.now() });
}

/**
 * The member's confirmed partner booking for a class starting around now (check-ins open
 * 30 min before and close 30 min after the class, per Wellhub's rules).
 */
export async function findBookingForCheckIn(input: {
  tenantId: string;
  provider: IntegrationProvider;
  userId: string;
  externalBookingId?: string;
}): Promise<{ bookingId: string; booking: BookingDoc } | null> {
  const { tenantId, provider, userId, externalBookingId } = input;
  const bookings = adminDb.collection("tenants").doc(tenantId).collection("bookings");

  if (externalBookingId) {
    const snap = await bookingsByExternalId(tenantId, provider, externalBookingId).get();
    const doc = snap.docs[0];
    return doc ? { bookingId: doc.id, booking: doc.data() as BookingDoc } : null;
  }

  const snap = await bookings
    .where("external.provider", "==", provider)
    .where("external.userId", "==", userId)
    .where("status", "==", "confirmed")
    .get();
  const now = Date.now();
  const windowMs = 30 * 60_000;
  for (const doc of snap.docs) {
    const booking = doc.data() as BookingDoc;
    const scheduleSnap = await adminDb
      .collection("tenants")
      .doc(tenantId)
      .collection("schedules")
      .doc(booking.scheduleId)
      .get();
    const schedule = scheduleSnap.data() as ScheduleDoc | undefined;
    if (!schedule) continue;
    if (now >= schedule.startAt.toMillis() - windowMs && now <= schedule.endAt.toMillis() + windowMs) {
      return { bookingId: doc.id, booking };
    }
  }
  return null;
}
