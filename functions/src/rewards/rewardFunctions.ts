import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import type {
  BookingDoc,
  PackageDoc,
  PaymentMethod,
  PurchaseIntentDoc,
  RewardEventDoc,
  RewardsSettingsDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
} from "../lib/types";
import {
  endOfDayCdmx,
  flowPriceFor,
  normalizeRewards,
  packageRewardsEligible,
  passRewardsEligible,
  passRitmoGoal,
  planPassCreation,
  rewardsForPlan,
  rewardsRef,
  type NewPassResult,
} from "./rewards";

const METHODS: PaymentMethod[] = ["cash", "transfer", "card", "courtesy"];
const DAY_MS = 24 * 60 * 60 * 1000;

function staffTenant(request: Parameters<typeof requireRole>[0]) {
  const claims = requireRole(request, "staff", "tenant_owner");
  if (!claims.tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  return claims.tenantId;
}

/**
 * Staff confirms an app purchase request: creates the pass (with any Flow discount,
 * Ritmo bonus and Club position), the finance ledger entry, and marks the request paid —
 * one transaction. Replaces the old client-side batch so rewards can't be skipped or faked.
 */
export const confirmPurchase = onCall<{ intentId: string; method?: PaymentMethod }>(async (request) => {
  const tenantId = staffTenant(request);
  const intentId = request.data?.intentId;
  const method = METHODS.includes(request.data?.method as PaymentMethod) ? request.data!.method! : "transfer";
  if (!intentId || typeof intentId !== "string") {
    throw new HttpsError("invalid-argument", "intentId es requerido.");
  }
  const intentRef = adminDb.collection("purchaseIntents").doc(intentId);
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  const result = await adminDb.runTransaction(async (tx) => {
    // ── Reads ──
    const intentSnap = await tx.get(intentRef);
    const intent = intentSnap.data() as PurchaseIntentDoc | undefined;
    if (!intent || intent.tenantId !== tenantId) {
      throw new HttpsError("not-found", "La compra no existe.");
    }
    if (intent.status !== "pending") {
      throw new HttpsError("failed-precondition", "Esta compra ya fue resuelta.");
    }
    // The list price comes from the package, not from the request the student wrote.
    const pkgSnap = await tx.get(tenantRef.collection("packages").doc(intent.packageId));
    const pkg = pkgSnap.data() as PackageDoc | undefined;
    const plan = await planPassCreation(tx, {
      tenantRef,
      studentId: intent.studentId,
      packageId: intent.packageId,
      packageName: intent.packageName,
      credits: intent.creditAmount,
      validityDays: intent.validityDays,
      listPrice: intent.listPrice ?? pkg?.price ?? intent.price,
      method,
      source: "app",
      branchId: null,
      purchaseIntentId: intentId,
      soldBy: request.auth!.uid,
      purchasedAt: intent.createdAt,
      rewardsEligible: packageRewardsEligible(pkg),
    });

    // ── Writes ──
    const created = plan.apply();
    tx.update(intentRef, {
      status: "paid",
      resolvedAt: Timestamp.now(),
      saleId: created.saleId,
      passId: created.passId,
      paymentMethod: method,
      listPrice: created.listPrice,
      flowDiscount: created.flowDiscount,
      ...(method === "courtesy" ? {} : { price: created.amount }),
    });
    return created;
  });
  return result satisfies NewPassResult;
});

interface SellPackageInput {
  studentId: string;
  /** A package id, or "manual" for a custom pass. */
  packageId: string;
  /** Custom passes only. */
  custom?: { credits: number; validityDays: number };
  method: PaymentMethod;
  branchId?: string | null;
  /** Only when the front desk typed a different amount than the suggested one. */
  amount?: number | null;
}

/** Front-desk sale (or courtesy): the pass, its ledger entry and any rewards, atomically. */
export const sellPackage = onCall<SellPackageInput>(async (request) => {
  const tenantId = staffTenant(request);
  const data = request.data ?? ({} as SellPackageInput);
  if (!data.studentId || !data.packageId || !METHODS.includes(data.method)) {
    throw new HttpsError("invalid-argument", "Faltan datos de la venta.");
  }
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  return adminDb.runTransaction(async (tx) => {
    const studentSnap = await tx.get(adminDb.collection("users").doc(data.studentId));
    if (studentSnap.get("tenantId") !== tenantId || studentSnap.get("role") !== "student") {
      throw new HttpsError("not-found", "El alumno no pertenece a este estudio.");
    }

    let packageName: string;
    let credits: number;
    let validityDays: number;
    let listPrice: number;
    let rewardsEligible: boolean;
    if (data.packageId === "manual") {
      credits = Math.round(Number(data.custom?.credits));
      validityDays = Math.round(Number(data.custom?.validityDays));
      if (!(credits >= 1 && credits <= 500) || !(validityDays >= 1 && validityDays <= 730)) {
        throw new HttpsError("invalid-argument", "Créditos o vigencia fuera de rango.");
      }
      packageName = `Pase personalizado (${credits})`;
      listPrice = 0;
      rewardsEligible = false;
    } else {
      const pkg = (await tx.get(tenantRef.collection("packages").doc(data.packageId))).data() as PackageDoc | undefined;
      if (!pkg) throw new HttpsError("not-found", "El paquete no existe.");
      ({ name: packageName, creditAmount: credits, validityDays, price: listPrice } = pkg);
      rewardsEligible = packageRewardsEligible(pkg);
    }
    const override = data.amount === null || data.amount === undefined ? null : Number(data.amount);
    if (override !== null && !(override >= 0)) {
      throw new HttpsError("invalid-argument", "El monto no es válido.");
    }

    const plan = await planPassCreation(tx, {
      tenantRef,
      studentId: data.studentId,
      packageId: data.packageId,
      packageName,
      credits,
      validityDays,
      // A custom pass has no list price: what was charged is the price.
      listPrice: data.packageId === "manual" ? (override ?? 0) : listPrice,
      method: data.method,
      source: "counter",
      branchId: data.branchId ?? null,
      purchaseIntentId: null,
      soldBy: request.auth!.uid,
      purchasedAt: Timestamp.now(),
      amountOverride: override,
      rewardsEligible,
    });
    return plan.apply() satisfies NewPassResult;
  });
});

/**
 * Sets the real price on an app purchase request as soon as it's made (list price from
 * the package, minus Flow if the student is renewing on time), so the checkout shows the
 * right amount to transfer. Never trusts the price the client wrote.
 */
export const onPurchaseIntentCreated = onDocumentCreated(
  { document: "purchaseIntents/{intentId}", region: "us-central1" },
  async (event) => {
    const intent = event.data?.data() as PurchaseIntentDoc | undefined;
    if (!intent || intent.status !== "pending" || intent.listPrice !== undefined) return;
    const tenantRef = adminDb.collection("tenants").doc(intent.tenantId);
    const pkg = (await tenantRef.collection("packages").doc(intent.packageId).get()).data() as PackageDoc | undefined;
    const listPrice = pkg?.price ?? intent.price;
    const { discount, price } = await flowPriceFor(
      tenantRef,
      intent.studentId,
      intent.packageId,
      listPrice,
      intent.createdAt.toMillis(),
      packageRewardsEligible(pkg),
    );
    await event.data!.ref.update({ listPrice, flowDiscount: discount, price });
  },
);

/**
 * Reto Ritmo is decided when a pass runs out: if its last class was on or before the goal
 * day, it earns the bonus for the next pass (applied right away if that pass already
 * exists). A refund that brings credits back undoes it, unless the bonus was already given.
 */
export const onStudentPassUpdated = onDocumentUpdated(
  { document: "tenants/{tenantId}/studentPasses/{passId}", region: "us-central1" },
  async (event) => {
    const before = event.data?.before.data() as StudentPassDoc | undefined;
    const after = event.data?.after.data() as StudentPassDoc | undefined;
    if (!before || !after) return;
    const { tenantId, passId } = event.params as { tenantId: string; passId: string };
    const tenantRef = adminDb.collection("tenants").doc(tenantId);
    const passRef = event.data!.after.ref;
    const earnedEventRef = tenantRef.collection("rewardEvents").doc(`ritmo_earned_${passId}`);

    // Credits came back (a cancellation refund or a staff correction).
    if (before.remainingCredits === 0 && after.remainingCredits > 0) {
      const update: Partial<StudentPassDoc> = { depletedAt: null, lastClassAt: null };
      if (after.ritmoEarned && !after.ritmoAppliedPassId) {
        update.ritmoEarned = false;
        update.ritmoBonus = 0;
        await earnedEventRef.delete().catch(() => undefined);
      }
      await passRef.update(update);
      return;
    }
    if (!(before.remainingCredits > 0 && after.remainingCredits === 0)) return;

    const [settingsSnap, tenantSnap] = await Promise.all([rewardsRef(tenantRef).get(), tenantRef.get()]);
    const settings = rewardsForPlan(
      normalizeRewards(settingsSnap.data() as Partial<RewardsSettingsDoc> | undefined),
      tenantSnap.data() as TenantDoc | undefined,
    );
    const now = Timestamp.now();

    // When the pass was really used up: the start of the last class charged to it.
    const bookings = await tenantRef.collection("bookings").where("passUsedId", "==", passId).get();
    const charged = bookings.docs
      .map((d) => d.data() as BookingDoc)
      .filter((b) => b.status !== "canceled" && b.status !== "pending_payment");
    const schedules = charged.length
      ? await adminDb.getAll(...charged.map((b) => tenantRef.collection("schedules").doc(b.scheduleId)))
      : [];
    const starts = schedules.filter((s) => s.exists).map((s) => (s.data() as ScheduleDoc).startAt.toMillis());
    const lastClassAt = starts.length ? Math.max(...starts) : now.toMillis();

    const update: Partial<StudentPassDoc> = { depletedAt: now, lastClassAt: Timestamp.fromMillis(lastClassAt) };
    // Passes sold before purchase dates were stored: estimate the start from the package's
    // validity (expiry − validity). Same rule as the Premios screen (src/lib/rewards.ts).
    let created = after.createdAt?.toMillis();
    if (created === undefined) {
      const pkg = (await tenantRef.collection("packages").doc(after.packageId).get()).data() as PackageDoc | undefined;
      if (pkg?.validityDays) created = after.expiresAt.toMillis() - pkg.validityDays * DAY_MS;
    }
    if (settings.ritmo.enabled && created && !after.ritmoEarned) {
      const validity = Math.round((after.expiresAt.toMillis() - created) / DAY_MS);
      // The goal the pass was bought with (or, for older passes, the reto they were sold with).
      const goalDays = passRitmoGoal(settings, after, validity);
      if (goalDays !== null && lastClassAt <= endOfDayCdmx(created + goalDays * DAY_MS)) {
        update.ritmoEarned = true;
        update.ritmoBonus = settings.ritmo.bonusCredits;
      }
    }
    await passRef.update(update);
    if (!update.ritmoEarned) return;

    await earnedEventRef.set({
      studentId: after.studentId,
      passId,
      kind: "ritmo_earned",
      value: settings.ritmo.bonusCredits,
      at: now,
      label: settings.ritmo.name,
      seenAt: null,
    } satisfies RewardEventDoc);

    // Already bought the next package? Give the bonus to it now.
    const newer = (await tenantRef.collection("studentPasses").where("studentId", "==", after.studentId).get()).docs
      .filter((d) => d.id !== passId && ((d.data() as StudentPassDoc).createdAt?.toMillis() ?? 0) > created!)
      .filter((d) => (d.data() as StudentPassDoc).expiresAt.toMillis() > Date.now())
      .filter((d) => passRewardsEligible(d.data() as StudentPassDoc))
      .sort((a, b) => (a.data().createdAt?.toMillis() ?? 0) - (b.data().createdAt?.toMillis() ?? 0))[0];
    if (!newer) return;
    await adminDb.runTransaction(async (tx) => {
      const [self, target] = await Promise.all([tx.get(passRef), tx.get(newer.ref)]);
      const selfData = self.data() as StudentPassDoc;
      const targetData = target.data() as StudentPassDoc;
      if (!selfData.ritmoEarned || selfData.ritmoAppliedPassId) return;
      const bonus = selfData.ritmoBonus ?? 0;
      tx.update(target.ref, {
        initialCredits: targetData.initialCredits + bonus,
        remainingCredits: targetData.remainingCredits + bonus,
        bonusCredits: (targetData.bonusCredits ?? 0) + bonus,
        status: "active",
      });
      tx.update(passRef, { ritmoAppliedPassId: target.id });
      tx.set(tenantRef.collection("rewardEvents").doc(), {
        studentId: after.studentId,
        passId: target.id,
        kind: "ritmo_applied",
        value: bonus,
        at: Timestamp.now(),
        label: settings.ritmo.name,
        seenAt: null,
      } satisfies RewardEventDoc);
    });
    logger.info("Ritmo bonus applied to the next pass", { tenantId, passId, to: newer.id });
  },
);

/** Reception handed over the Club prize. */
export const markClubDelivered = onCall<{ eventId: string }>(async (request) => {
  const tenantId = staffTenant(request);
  const eventId = request.data?.eventId;
  if (!eventId || typeof eventId !== "string") {
    throw new HttpsError("invalid-argument", "eventId es requerido.");
  }
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const ref = tenantRef.collection("rewardEvents").doc(eventId);
  await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const ev = snap.data() as RewardEventDoc | undefined;
    if (!ev || ev.kind !== "club_completed") throw new HttpsError("not-found", "Ese premio no existe.");
    if (ev.deliveredAt) return;
    const now = Timestamp.now();
    tx.update(ref, { deliveredAt: now, deliveredBy: request.auth!.uid });
    tx.set(tenantRef.collection("rewardEvents").doc(), {
      studentId: ev.studentId,
      passId: ev.passId,
      kind: "club_delivered",
      value: ev.value,
      at: now,
      label: ev.label,
      seenAt: now,
    } satisfies RewardEventDoc);
  });
  return { ok: true };
});
