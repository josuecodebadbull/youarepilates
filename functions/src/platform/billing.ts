import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import type { Transaction } from "firebase-admin/firestore";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { requireRole, requireSuperAdmin } from "../lib/authz";
import type {
  PlatformPaymentDoc,
  PlatformPaymentMethod,
  TenantBillingDoc,
  TenantDoc,
} from "../lib/types";
import { notify } from "../notifications/notify";
import { audit } from "./platform";
import { addDays, billingState, isDayKey, todayKey } from "./billingRules";
import { PLANS, isPlanId, tenantPlan, type PlanId } from "./plans";

/**
 * The studio's subscription to YouArePilates, paid by bank transfer:
 *   1. The owner transfers and uploads the receipt from Admin → Suscripción (a `pending` payment).
 *   2. The platform team reviews it in /superadmin/pagos: approving extends `paidUntil` and
 *      reactivates the studio; rejecting tells the owner why.
 * A daily job warns before the due date and flags overdue studios as "pago pendiente"
 * (a banner only — suspending stays a manual decision).
 *
 * Every write goes through here (Admin SDK): clients only read, and upload the receipt file.
 */

const METHODS: PlatformPaymentMethod[] = ["transfer", "cash", "other"];
const SUBSCRIPTION_PATH = "/admin/suscripcion";
/** Days before the due date the owner gets a reminder. */
const REMINDER_DAYS = 3;

const billingRef = (tenantId: string) => adminDb.collection("tenantBilling").doc(tenantId);
const paymentsRef = adminDb.collection("platformPayments");

function longDate(key: string) {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function money(amount: number) {
  return `$${amount.toLocaleString("es-MX")}`;
}

function parseAmount(value: unknown): number {
  const amount = Math.round(Number(value) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
    throw new HttpsError("invalid-argument", "Escribe el monto que se pagó.");
  }
  return amount;
}

function parseMonths(value: unknown): number {
  const months = Number(value);
  if (!Number.isInteger(months) || months < 1 || months > 24) {
    throw new HttpsError("invalid-argument", "Los meses deben ser entre 1 y 24.");
  }
  return months;
}

function parsePaidUntil(value: unknown): string {
  if (!isDayKey(value)) {
    throw new HttpsError("invalid-argument", "Indica hasta qué fecha queda pagado.");
  }
  return value;
}

/**
 * Applies an accepted payment inside a transaction: the studio is covered until
 * `paidUntil` and, if that's today or later, back to "activo". Reads must come first.
 */
export async function applyPayment(tx: Transaction, tenantId: string, paidUntil: string, by: string) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantSnap = await tx.get(tenantRef);
  if (!tenantSnap.exists) throw new HttpsError("not-found", "El estudio no existe.");
  const tenant = tenantSnap.data() as TenantDoc;
  const reactivated = (tenant.subscriptionStatus ?? "active") !== "active" && paidUntil >= todayKey();
  return {
    tenant,
    reactivated,
    write() {
      const now = Timestamp.now();
      tx.set(billingRef(tenantId), { paidUntil, updatedAt: now, updatedBy: by }, { merge: true });
      if (reactivated) {
        tx.update(tenantRef, { subscriptionStatus: "active", statusNote: null, statusChangedAt: now });
      }
    },
  };
}

/** Owner: "ya pagué" — registers the transfer with the receipt she just uploaded. */
export const submitSubscriptionPayment = onCall<{
  receiptPath: string;
  amount: number;
  months: number;
  note?: string;
}>(async (request) => {
  const claims = requireRole(request, "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");

  const { receiptPath } = request.data ?? ({} as { receiptPath: string });
  if (typeof receiptPath !== "string" || !receiptPath.startsWith(`tenants/${tenantId}/platformReceipts/`)) {
    throw new HttpsError("invalid-argument", "Sube tu comprobante de pago.");
  }
  const amount = parseAmount(request.data.amount);
  const months = parseMonths(request.data.months);
  const note = typeof request.data.note === "string" ? request.data.note.trim().slice(0, 300) : "";

  const [tenantSnap, user] = await Promise.all([
    adminDb.collection("tenants").doc(tenantId).get(),
    adminAuth.getUser(request.auth!.uid),
  ]);
  if (!tenantSnap.exists) throw new HttpsError("not-found", "El estudio no existe.");

  const payment: PlatformPaymentDoc = {
    tenantId,
    tenantName: (tenantSnap.data() as TenantDoc).name,
    amount,
    months,
    method: "transfer",
    status: "pending",
    receiptPath,
    note,
    source: "studio",
    createdAt: Timestamp.now(),
    createdBy: user.uid,
    createdByName: user.displayName || user.email || "",
    reviewedAt: null,
    reviewedBy: null,
    rejectReason: null,
    paidUntil: null,
  };
  const ref = await paymentsRef.add(payment);
  return { id: ref.id };
});

/** Platform team: approve (extends the paid period) or reject a receipt. */
export const reviewSubscriptionPayment = onCall<{
  paymentId: string;
  approve: boolean;
  paidUntil?: string;
  amount?: number;
  reason?: string;
}>(async (request) => {
  const uid = requireSuperAdmin(request);
  const { paymentId, approve } = request.data ?? ({} as { paymentId: string; approve: boolean });
  if (!paymentId || typeof paymentId !== "string") {
    throw new HttpsError("invalid-argument", "paymentId es requerido.");
  }
  const reason = typeof request.data.reason === "string" ? request.data.reason.trim().slice(0, 300) : "";
  if (!approve && !reason) {
    throw new HttpsError("invalid-argument", "Escribe el motivo para que el estudio sepa qué corregir.");
  }
  const paidUntil = approve ? parsePaidUntil(request.data.paidUntil) : null;
  const correctedAmount = approve && request.data.amount !== undefined ? parseAmount(request.data.amount) : null;

  const ref = paymentsRef.doc(paymentId);
  const result = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "El pago no existe.");
    const payment = snap.data() as PlatformPaymentDoc;
    if (payment.status !== "pending") {
      throw new HttpsError("failed-precondition", "Este pago ya fue revisado.");
    }
    const amount = correctedAmount ?? payment.amount;
    const review = { reviewedAt: Timestamp.now(), reviewedBy: uid };
    if (!paidUntil) {
      tx.update(ref, { ...review, status: "rejected", rejectReason: reason });
      return { payment, amount, reactivated: false };
    }
    const applied = await applyPayment(tx, payment.tenantId, paidUntil, uid);
    tx.update(ref, { ...review, status: "approved", amount, paidUntil });
    applied.write();
    return { payment, amount, reactivated: applied.reactivated };
  });

  const { payment, amount } = result;
  if (paidUntil) {
    await audit(uid, "payment_approved", payment.tenantId, { amount, paidUntil, reactivated: result.reactivated });
    await notify({
      tenantId: payment.tenantId,
      kind: "subscription",
      key: `subscription:approved:${paymentId}`,
      title: "Recibimos tu pago",
      body: `Tu suscripción queda pagada hasta el ${longDate(paidUntil)}. ¡Gracias!`,
      cta: { label: "Ver suscripción", path: SUBSCRIPTION_PATH },
    });
  } else {
    await audit(uid, "payment_rejected", payment.tenantId, { amount, reason });
    await notify({
      tenantId: payment.tenantId,
      kind: "subscription",
      key: `subscription:rejected:${paymentId}`,
      title: "No pudimos validar tu comprobante",
      body: `${reason} Sube uno nuevo desde Suscripción.`,
      cta: { label: "Subir comprobante", path: SUBSCRIPTION_PATH },
    });
  }
  return { ok: true };
});

/** Platform team: a payment that didn't come through the app (cash, a transfer sent by WhatsApp…). */
export const recordSubscriptionPayment = onCall<{
  tenantId: string;
  amount: number;
  months: number;
  method: PlatformPaymentMethod;
  paidUntil: string;
  note?: string;
}>(async (request) => {
  const uid = requireSuperAdmin(request);
  const { tenantId, method } = request.data ?? ({} as { tenantId: string; method: PlatformPaymentMethod });
  if (!tenantId || typeof tenantId !== "string" || !METHODS.includes(method)) {
    throw new HttpsError("invalid-argument", "Estudio y forma de pago son requeridos.");
  }
  const amount = parseAmount(request.data.amount);
  const months = parseMonths(request.data.months);
  const paidUntil = parsePaidUntil(request.data.paidUntil);
  const note = typeof request.data.note === "string" ? request.data.note.trim().slice(0, 300) : "";
  const actor = await adminAuth.getUser(uid);

  const ref = paymentsRef.doc();
  const reactivated = await adminDb.runTransaction(async (tx) => {
    const applied = await applyPayment(tx, tenantId, paidUntil, uid);
    const now = Timestamp.now();
    const payment: PlatformPaymentDoc = {
      tenantId,
      tenantName: applied.tenant.name,
      amount,
      months,
      method,
      status: "approved",
      receiptPath: null,
      note,
      source: "platform",
      createdAt: now,
      createdBy: uid,
      createdByName: actor.displayName || actor.email || "",
      reviewedAt: now,
      reviewedBy: uid,
      rejectReason: null,
      paidUntil,
    };
    tx.set(ref, payment);
    applied.write();
    return applied.reactivated;
  });

  await audit(uid, "payment_recorded", tenantId, { amount, method, paidUntil, reactivated });
  await notify({
    tenantId,
    kind: "subscription",
    key: `subscription:approved:${ref.id}`,
    title: "Registramos tu pago",
    body: `${money(amount)} · tu suscripción queda pagada hasta el ${longDate(paidUntil)}.`,
    cta: { label: "Ver suscripción", path: SUBSCRIPTION_PATH },
  });
  return { id: ref.id };
});

/** Platform team: the studio's plan (name, monthly price) and, to correct it by hand, its paid-until date. */
export const saveTenantBilling = onCall<{
  tenantId: string;
  /** The plan (unlocks features). Omitted = keep the current one. */
  plan?: PlanId;
  planName: string;
  monthlyPrice: number;
  paidUntil: string | null;
}>(async (request) => {
  const uid = requireSuperAdmin(request);
  const { tenantId } = request.data ?? ({} as { tenantId: string });
  if (!tenantId || typeof tenantId !== "string") {
    throw new HttpsError("invalid-argument", "tenantId es requerido.");
  }
  const planName = typeof request.data.planName === "string" ? request.data.planName.trim().slice(0, 60) : "";
  const monthlyPrice = Math.round(Number(request.data.monthlyPrice));
  if (!Number.isFinite(monthlyPrice) || monthlyPrice < 0 || monthlyPrice > 1_000_000) {
    throw new HttpsError("invalid-argument", "La mensualidad debe ser un monto válido.");
  }
  const plan = request.data.plan;
  if (plan !== undefined && !isPlanId(plan)) {
    throw new HttpsError("invalid-argument", "Plan no válido.");
  }
  // Plans without a monthly fee (Gratis) have no due date: never reminded or flagged.
  const paidUntil = plan && !PLANS[plan].billed ? null : request.data.paidUntil ? parsePaidUntil(request.data.paidUntil) : null;
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantSnap = await tenantRef.get();
  if (!tenantSnap.exists) {
    throw new HttpsError("not-found", "El estudio no existe.");
  }
  const previousPlan = tenantPlan(tenantSnap.data() as TenantDoc);

  const now = Timestamp.now();
  const billing: TenantBillingDoc = {
    ...(plan ? { plan } : previousPlan ? { plan: previousPlan } : {}),
    planName: planName || (plan ? PLANS[plan].name : "Mensual"),
    monthlyPrice,
    paidUntil,
    updatedAt: now,
    updatedBy: uid,
  };
  await billingRef(tenantId).set(billing);
  if (plan && plan !== previousPlan) {
    await tenantRef.update({ platform: { plan, planChangedAt: now } });
  }
  await audit(uid, "billing_updated", tenantId, {
    planName: billing.planName,
    monthlyPrice,
    paidUntil,
    ...(plan && plan !== previousPlan ? { plan, previousPlan } : {}),
  });
  return { ok: true };
});

/**
 * Every morning: remind the owner a few days before the due date, and flag studios whose
 * period ended as "pago pendiente". A studio with a receipt waiting for review is left
 * alone — it already paid, the delay is ours.
 */
export const billingTick = onSchedule(
  { schedule: "every day 09:00", timeZone: "America/Mexico_City", region: "us-central1" },
  async () => {
    const today = todayKey();
    const [billings, pending] = await Promise.all([
      adminDb.collection("tenantBilling").get(),
      paymentsRef.where("status", "==", "pending").get(),
    ]);
    const waitingReview = new Set(pending.docs.map((d) => d.get("tenantId") as string));

    for (const doc of billings.docs) {
      const { paidUntil, plan, mp } = doc.data() as TenantBillingDoc;
      // Gratis doesn't pay a fee: never reminded, never flagged.
      if (!paidUntil || (plan && !PLANS[plan].billed)) continue;
      const tenantId = doc.id;
      // Card subscription active: Mercado Pago charges on its own, no "transfer" reminder.
      const autoCharge = mp?.status === "authorized";
      try {
        if (!autoCharge && paidUntil === addDays(today, REMINDER_DAYS)) {
          await notify({
            tenantId,
            kind: "subscription",
            key: `subscription:due:${paidUntil}`,
            title: "Tu suscripción vence pronto",
            body: `Vence el ${longDate(paidUntil)}. Transfiere y sube tu comprobante para seguir sin interrupciones.`,
            cta: { label: "Pagar suscripción", path: SUBSCRIPTION_PATH },
          });
        }
        if (billingState(paidUntil, today).state !== "overdue" || waitingReview.has(tenantId)) continue;

        // Founders: same reminder, but their studio is never suspended — say so.
        const safe = plan ? !PLANS[plan].suspendable : false;
        const tenantRef = adminDb.collection("tenants").doc(tenantId);
        const flagged = await adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(tenantRef);
          if (!snap.exists || ((snap.data() as TenantDoc).subscriptionStatus ?? "active") !== "active") return false;
          tx.update(tenantRef, {
            subscriptionStatus: "past_due",
            statusNote: safe
              ? `Tu mensualidad venció el ${longDate(paidUntil)}. Tu estudio sigue funcionando normal; págala cuando puedas en Suscripción.`
              : `Tu suscripción venció el ${longDate(paidUntil)}. Sube tu comprobante en Suscripción.`,
            statusChangedAt: Timestamp.now(),
          });
          return true;
        });
        if (!flagged) continue;
        await audit(null, "status_changed", tenantId, { from: "active", to: "past_due", note: `Venció el ${paidUntil}` });
        await notify({
          tenantId,
          kind: "subscription",
          key: `subscription:overdue:${paidUntil}`,
          title: "Tu suscripción venció",
          body: safe
            ? `Venció el ${longDate(paidUntil)}. Tu estudio sigue funcionando normal; págala cuando puedas desde Suscripción.`
            : `Venció el ${longDate(paidUntil)}. Sube tu comprobante de pago para evitar la suspensión.`,
          cta: { label: "Pagar suscripción", path: SUBSCRIPTION_PATH },
        });
      } catch (err) {
        logger.error("billingTick failed for tenant", { tenantId, err: String(err) });
      }
    }
  },
);
