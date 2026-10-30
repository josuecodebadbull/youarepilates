import { HttpsError, onCall } from "firebase-functions/v2/https";
import type { Query, QueryDocumentSnapshot } from "firebase-admin/firestore";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import { planSeatRelease } from "../bookings/holds";
import type {
  BookingDoc,
  ClassTypeDoc,
  PurchaseIntentDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
  UserDoc,
  WaitlistEntryDoc,
  WaiverSignatureDoc,
} from "../lib/types";

interface CreateStudentProfileInput {
  displayName: string;
  phone?: string;
  email?: string;
}

/**
 * Creates a student the studio can book and sell credits to before they have an account.
 * It's a plain `users` doc with a generated id and `hasAccount: false`; every booking,
 * pass and waitlist entry keys off that id exactly like a real uid, so nothing else needs
 * to know the difference until `linkStudentProfile` moves it onto a real account.
 */
export const createStudentProfile = onCall<CreateStudentProfileInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }

  const displayName = request.data?.displayName?.trim();
  const phone = request.data?.phone?.trim() ?? "";
  const email = request.data?.email?.trim().toLowerCase() ?? "";
  if (!displayName) {
    throw new HttpsError("invalid-argument", "El nombre es requerido.");
  }

  if (email) {
    const duplicate = await adminDb
      .collection("users")
      .where("tenantId", "==", tenantId)
      .where("email", "==", email)
      .limit(1)
      .get();
    if (!duplicate.empty) {
      throw new HttpsError("already-exists", "Ya existe un alumno con ese correo.");
    }
  }

  const ref = adminDb.collection("users").doc();
  const profile: UserDoc = {
    email,
    displayName,
    phone,
    role: "student",
    tenantId,
    validatedBasicClasses: 0,
    hasAccount: false,
  };
  await ref.set(profile);
  return { studentId: ref.id };
});

interface LinkStudentProfileInput {
  profileId: string;
  accountId: string;
}

/** Firestore batches cap at 500 writes; stay well under. */
const BATCH_SIZE = 400;

async function repoint(query: Query, accountId: string): Promise<number> {
  const snap = await query.get();
  for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
    const batch = adminDb.batch();
    snap.docs.slice(i, i + BATCH_SIZE).forEach((doc) => batch.update(doc.ref, { studentId: accountId }));
    await batch.commit();
  }
  return snap.size;
}

/**
 * Merges a hand-made profile into the student's real account once they sign up: their
 * bookings, credits, waitlist spots, waiver signatures, sales and credit adjustments move to the real uid, and the
 * placeholder is deleted. Manual (staff-confirmed) on purpose — linking by email alone
 * would let anyone who signs up with someone else's address inherit their credits.
 * Safe to retry: the profile is deleted last, so a failure midway leaves it in place.
 */
export const linkStudentProfile = onCall<LinkStudentProfileInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  const { profileId, accountId } = request.data ?? ({} as LinkStudentProfileInput);
  if (!profileId || !accountId || profileId === accountId) {
    throw new HttpsError("invalid-argument", "profileId y accountId son requeridos y distintos.");
  }

  const profileRef = adminDb.collection("users").doc(profileId);
  const accountRef = adminDb.collection("users").doc(accountId);
  const [profileSnap, accountSnap] = await Promise.all([profileRef.get(), accountRef.get()]);
  const profile = profileSnap.data() as UserDoc | undefined;
  const account = accountSnap.data() as UserDoc | undefined;

  if (!profile || profile.tenantId !== tenantId || profile.hasAccount !== false) {
    throw new HttpsError("not-found", "El perfil sin cuenta no existe en este estudio.");
  }
  if (!account || account.tenantId !== tenantId || account.role !== "student" || account.hasAccount === false) {
    throw new HttpsError("not-found", "La cuenta del alumno no existe en este estudio.");
  }

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const byProfile = (collection: string) =>
    tenantRef.collection(collection).where("studentId", "==", profileId);

  const [bookings, passes, waitlist, signatures, sales, adjustments] = await Promise.all([
    repoint(byProfile("bookings"), accountId),
    repoint(byProfile("studentPasses"), accountId),
    repoint(byProfile("waitlist"), accountId),
    repoint(byProfile("waiverSignatures"), accountId),
    // Finance ledger and credit-adjustment history follow the student too.
    repoint(byProfile("sales"), accountId),
    repoint(byProfile("creditAdjustments"), accountId),
  ]);

  const update: Partial<UserDoc> = {};
  const carriedClasses = profile.validatedBasicClasses ?? 0;
  if (carriedClasses > 0) {
    update.validatedBasicClasses = (account.validatedBasicClasses ?? 0) + carriedClasses;
  }
  // Keep whatever contact info the real account is missing.
  if (!account.phone && profile.phone) update.phone = profile.phone;
  if (!account.displayName && profile.displayName) update.displayName = profile.displayName;
  if (Object.keys(update).length > 0) await accountRef.update(update);

  await profileRef.delete();
  return { moved: { bookings, passes, waitlist, signatures, sales, adjustments } };
});

interface DeleteStudentInput {
  studentId: string;
}

async function deleteInBatches(docs: QueryDocumentSnapshot[]): Promise<void> {
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = adminDb.batch();
    docs.slice(i, i + BATCH_SIZE).forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
}

interface DeletionClass {
  className: string;
  /** Millis. */
  startAt: number;
}

/** What deleting a student takes with it — shown to staff before they confirm. */
export interface StudentDeletionPreview {
  /** Upcoming confirmed bookings: canceled, the seat goes back on sale (or to the waitlist). */
  bookings: DeletionClass[];
  /** Upcoming seats held while a payment is reviewed: released. */
  heldSeats: DeletionClass[];
  waitlist: DeletionClass[];
  /** Purchase requests still waiting for the studio's review: canceled. */
  pendingPurchases: { packageName: string; price: number }[];
  passes: number;
  /** Unused credits in passes that haven't expired — lost with the passes. */
  unusedCredits: number;
  signatures: number;
  /** Stay for the studio's history and the finance ledger. */
  kept: { pastBookings: number; sales: number };
  hasAccount: boolean;
}

async function requireStudent(tenantId: string, studentId: string | undefined) {
  if (!studentId) {
    throw new HttpsError("invalid-argument", "studentId es requerido.");
  }
  const studentRef = adminDb.collection("users").doc(studentId);
  const student = (await studentRef.get()).data() as UserDoc | undefined;
  if (!student || student.tenantId !== tenantId || student.role !== "student") {
    throw new HttpsError("not-found", "El alumno no existe en este estudio.");
  }
  return { studentRef, student };
}

/** Everything of the student's that a deletion touches. Shared by the preview and the deletion itself. */
async function loadDeletionScope(tenantId: string, studentId: string) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const byStudent = (collection: string) => tenantRef.collection(collection).where("studentId", "==", studentId);

  const [activeBookings, waitlist, passes, signatures, pendingIntents] = await Promise.all([
    byStudent("bookings").where("status", "in", ["confirmed", "pending_payment"]).get(),
    byStudent("waitlist").get(),
    byStudent("studentPasses").get(),
    byStudent("waiverSignatures").get(),
    adminDb
      .collection("purchaseIntents")
      .where("tenantId", "==", tenantId)
      .where("studentId", "==", studentId)
      .where("status", "==", "pending")
      .get(),
  ]);

  const scheduleIds = [
    ...new Set([
      ...activeBookings.docs.map((d) => (d.data() as BookingDoc).scheduleId),
      ...waitlist.docs.map((d) => (d.data() as WaitlistEntryDoc).scheduleId),
    ]),
  ];
  const scheduleSnaps = scheduleIds.length
    ? await adminDb.getAll(...scheduleIds.map((id) => tenantRef.collection("schedules").doc(id)))
    : [];
  const schedules = new Map<string, ScheduleDoc>();
  scheduleSnaps.forEach((snap) => snap.exists && schedules.set(snap.id, snap.data() as ScheduleDoc));

  // Only classes still to come hold a seat worth freeing; a booking of a class that already
  // ran is history and stays as it is.
  const now = Date.now();
  const upcomingBookings = activeBookings.docs.filter((d) => {
    const schedule = schedules.get((d.data() as BookingDoc).scheduleId);
    return schedule?.status === "scheduled" && schedule.endAt.toMillis() > now;
  });

  return { tenantRef, byStudent, upcomingBookings, waitlist, passes, signatures, pendingIntents, schedules };
}

/** Read-only: what `deleteStudent` would cancel, delete and keep for this student. */
export const previewStudentDeletion = onCall<DeleteStudentInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  const studentId = request.data?.studentId;
  const { student } = await requireStudent(tenantId, studentId);
  const scope = await loadDeletionScope(tenantId, studentId);

  const [pastBookings, sales] = await Promise.all([
    scope.byStudent("bookings").count().get(),
    scope.byStudent("sales").count().get(),
  ]);

  const classTypeIds = [...new Set([...scope.schedules.values()].map((s) => s.classTypeId))];
  const classTypeSnaps = classTypeIds.length
    ? await adminDb.getAll(...classTypeIds.map((id) => scope.tenantRef.collection("classTypes").doc(id)))
    : [];
  const classNames = new Map(classTypeSnaps.map((snap) => [snap.id, (snap.data() as ClassTypeDoc | undefined)?.name]));
  const describe = (scheduleId: string): DeletionClass => {
    const schedule = scope.schedules.get(scheduleId);
    return {
      className: (schedule && classNames.get(schedule.classTypeId)) ?? "Clase",
      startAt: schedule?.startAt.toMillis() ?? 0,
    };
  };
  const byStart = (a: DeletionClass, b: DeletionClass) => a.startAt - b.startAt;
  const bookingsWith = (status: BookingDoc["status"]) =>
    scope.upcomingBookings
      .map((d) => d.data() as BookingDoc)
      .filter((b) => b.status === status)
      .map((b) => describe(b.scheduleId))
      .sort(byStart);

  const now = Date.now();
  const unusedCredits = scope.passes.docs
    .map((d) => d.data() as StudentPassDoc)
    .filter((p) => p.expiresAt.toMillis() > now)
    .reduce((sum, p) => sum + p.remainingCredits, 0);

  return {
    bookings: bookingsWith("confirmed"),
    heldSeats: bookingsWith("pending_payment"),
    waitlist: scope.waitlist.docs.map((d) => describe((d.data() as WaitlistEntryDoc).scheduleId)).sort(byStart),
    pendingPurchases: scope.pendingIntents.docs.map((d) => {
      const intent = d.data() as PurchaseIntentDoc;
      return { packageName: intent.packageName, price: intent.price };
    }),
    passes: scope.passes.size,
    unusedCredits,
    signatures: scope.signatures.size,
    kept: { pastBookings: pastBookings.data().count - scope.upcomingBookings.length, sales: sales.data().count },
    hasAccount: student.hasAccount !== false,
  } satisfies StudentDeletionPreview;
});

/**
 * Removes a student the studio no longer wants on its roster, along with everything that
 * would otherwise be left pointing at nobody: upcoming bookings and held seats are canceled
 * (the seat goes to the waitlist or back on sale), waitlist spots are given up, pending
 * purchase requests are canceled, and passes and waiver signatures are deleted. Past
 * bookings, sales and credit adjustments stay for the studio's history and the finance
 * ledger (`finanzas` falls back to a generic label once the student is gone). A real account
 * is also removed from Firebase Auth. Staff see `previewStudentDeletion` before confirming.
 * Safe to retry: the profile is deleted last, so a failure midway leaves it in place.
 */
export const deleteStudent = onCall<DeleteStudentInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  const studentId = request.data?.studentId;
  const { studentRef, student } = await requireStudent(tenantId, studentId);
  const { tenantRef, upcomingBookings, waitlist, passes, signatures, pendingIntents } = await loadDeletionScope(
    tenantId,
    studentId,
  );

  // Waitlist first, so a seat freed below can never be handed back to this same student.
  for (const entryDoc of waitlist.docs) {
    await adminDb.runTransaction(async (tx) => {
      const entrySnap = await tx.get(entryDoc.ref);
      if (!entrySnap.exists) return;
      const scheduleRef = tenantRef.collection("schedules").doc((entrySnap.data() as WaitlistEntryDoc).scheduleId);
      const scheduleSnap = await tx.get(scheduleRef);
      tx.delete(entrySnap.ref);
      if (scheduleSnap.exists) {
        const { waitlistCount } = scheduleSnap.data() as ScheduleDoc;
        tx.update(scheduleRef, { waitlistCount: Math.max(0, waitlistCount - 1) });
      }
    });
  }

  // No credit refund: the passes are deleted right after.
  for (const bookingDoc of upcomingBookings) {
    await adminDb.runTransaction(async (tx) => {
      const bookingSnap = await tx.get(bookingDoc.ref);
      const booking = bookingSnap.data() as BookingDoc | undefined;
      if (booking?.status !== "confirmed" && booking?.status !== "pending_payment") return;
      const release = await planSeatRelease(tx, tenantRef, bookingSnap);
      release();
      if (booking.status === "pending_payment" && booking.holdPurchaseIntentId) {
        tx.update(adminDb.collection("purchaseIntents").doc(booking.holdPurchaseIntentId), {
          holdStatus: "released",
        });
      }
    });
  }

  for (let i = 0; i < pendingIntents.docs.length; i += BATCH_SIZE) {
    const batch = adminDb.batch();
    const resolvedAt = Timestamp.now();
    pendingIntents.docs
      .slice(i, i + BATCH_SIZE)
      .forEach((doc) => batch.update(doc.ref, { status: "canceled", resolvedAt }));
    await batch.commit();
  }

  await deleteInBatches(passes.docs);
  await deleteInBatches(signatures.docs);

  if (student.hasAccount !== false) {
    await adminAuth.deleteUser(studentId).catch((err) => {
      if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
    });
  }

  await studentRef.delete();
  return {
    deleted: true,
    canceledBookings: upcomingBookings.length,
    removedFromWaitlist: waitlist.size,
    canceledPurchases: pendingIntents.size,
  };
});

interface RecordPaperWaiverInput {
  studentId: string;
}

/** Staff records that the student signed the current waiver on paper at the studio. */
export const recordPaperWaiver = onCall<RecordPaperWaiverInput>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  const studentId = request.data?.studentId;
  if (!tenantId || !studentId) {
    throw new HttpsError("invalid-argument", "studentId es requerido.");
  }

  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const [tenantSnap, studentSnap] = await Promise.all([
    tenantRef.get(),
    adminDb.collection("users").doc(studentId).get(),
  ]);
  const student = studentSnap.data() as UserDoc | undefined;
  if (!student || student.tenantId !== tenantId) {
    throw new HttpsError("not-found", "El alumno no pertenece a este estudio.");
  }
  const version = (tenantSnap.data() as TenantDoc).waiver?.version ?? 0;
  if (version === 0) {
    throw new HttpsError("failed-precondition", "Tu estudio no tiene carta responsiva configurada.");
  }

  const existing = await tenantRef
    .collection("waiverSignatures")
    .where("studentId", "==", studentId)
    .where("version", "==", version)
    .limit(1)
    .get();
  if (!existing.empty) return { alreadySigned: true };

  await tenantRef.collection("waiverSignatures").add({
    studentId,
    version,
    fullNameTyped: student.displayName,
    signedAt: Timestamp.now(),
    method: "paper",
    recordedBy: request.auth!.uid,
  } satisfies WaiverSignatureDoc);
  return { alreadySigned: false };
});
