import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import type { PlatformPaymentDoc, TenantBillingDoc, TenantDoc } from "../lib/types";
import { notify } from "../notifications/notify";
import { audit } from "./platform";
import { applyPayment } from "./billing";
import { nextPaidUntil, todayKey } from "./billingRules";
import { PLANS } from "./plans";

/**
 * The studio's monthly subscription charged to a card through Mercado Pago (preapproval
 * "sin plan asociado"):
 *   1. Owner taps "Pagar con tarjeta" → `startCardSubscription` creates the preapproval and
 *      returns Mercado Pago's checkout link (`init_point`); she enters her card there.
 *   2. Mercado Pago charges every month and notifies `mercadopagoSubscriptionWebhook`.
 *      Each approved charge becomes an approved platformPayment and extends `paidUntil`
 *      one month (same rules as a transfer).
 *   3. `cancelCardSubscription` stops future charges.
 *
 * Notifications aren't trusted: the webhook only takes an id and re-reads it from the API
 * with our token, so a forged call can't mark anything as paid.
 *
 * Token (the platform's own Mercado Pago account, test or production):
 *   firebase functions:secrets:set MERCADOPAGO_PLATFORM_TOKEN
 */

export const MERCADOPAGO_PLATFORM_TOKEN = defineSecret("MERCADOPAGO_PLATFORM_TOKEN");

const API = "https://api.mercadopago.com";
const SITE_URL = "https://estudiolibre.com";
const SUBSCRIPTION_PATH = "/admin/suscripcion";
const OPTIONS = { region: "us-central1", secrets: [MERCADOPAGO_PLATFORM_TOKEN] };

const billingRef = (tenantId: string) => adminDb.collection("tenantBilling").doc(tenantId);

interface Preapproval {
  id: string;
  status: string;
  external_reference?: string | null;
  payer_email?: string | null;
  init_point?: string;
  auto_recurring?: { transaction_amount?: number };
}

interface AuthorizedPayment {
  id: number | string;
  preapproval_id: string;
  status: string;
  transaction_amount: number;
  payment?: { id?: number | string; status?: string; status_detail?: string } | null;
}

async function mp<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const token = MERCADOPAGO_PLATFORM_TOKEN.value();
  if (!token || token.trim().toLowerCase() === "mock") {
    throw new HttpsError("failed-precondition", "El cobro con tarjeta todavía no está disponible.");
  }
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token.trim()}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    logger.error("[mp-subscriptions] API error", { method, path, status: res.status, body: text.slice(0, 600) });
    throw new MpApiError(res.status, text);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

class MpApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Mercado Pago ${status}`);
  }
}

function longDate(key: string) {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Owner: start (or restart) the monthly card charge. Returns Mercado Pago's checkout link. */
export const startCardSubscription = onCall<{ payerEmail?: string }>(OPTIONS, async (request) => {
  const claims = requireRole(request, "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");

  const [tenantSnap, billingSnap] = await Promise.all([
    adminDb.collection("tenants").doc(tenantId).get(),
    billingRef(tenantId).get(),
  ]);
  if (!tenantSnap.exists) throw new HttpsError("not-found", "El estudio no existe.");
  const tenant = tenantSnap.data() as TenantDoc;
  const billing = (billingSnap.data() as TenantBillingDoc | undefined) ?? null;

  const plan = billing?.plan ?? tenant.platform?.plan ?? null;
  if (plan && !PLANS[plan].billed) {
    throw new HttpsError("failed-precondition", "Tu plan no tiene mensualidad.");
  }
  const amount = Math.round(billing?.monthlyPrice || (plan ? PLANS[plan].price : 0));
  if (!amount || amount <= 0) {
    throw new HttpsError("failed-precondition", "Aún no tenemos tu mensualidad definida. Escríbenos y la configuramos.");
  }
  if (billing?.mp?.status === "authorized") {
    throw new HttpsError("already-exists", "Ya tienes el cobro automático con tarjeta activo.");
  }

  const fallbackEmail = request.auth?.token.email ?? "";
  const payerEmail = (typeof request.data?.payerEmail === "string" ? request.data.payerEmail : fallbackEmail)
    .trim()
    .toLowerCase();
  if (!EMAIL_RE.test(payerEmail)) {
    throw new HttpsError("invalid-argument", "Escribe el correo de tu cuenta de Mercado Pago.");
  }

  const planName = plan ? PLANS[plan].name : billing?.planName || "Mensual";
  let preapproval: Preapproval;
  try {
    preapproval = await mp<Preapproval>("POST", "/preapproval", {
      reason: `LIBRE ${planName} · ${tenant.name}`.slice(0, 120),
      external_reference: tenantId,
      payer_email: payerEmail,
      back_url: `${SITE_URL}${SUBSCRIPTION_PATH}?mp=retorno`,
      status: "pending",
      auto_recurring: {
        frequency: 1,
        frequency_type: "months",
        transaction_amount: amount,
        currency_id: "MXN",
      },
    });
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    if (err instanceof MpApiError && err.status === 400 && /payer|email|test user|real/i.test(err.body)) {
      throw new HttpsError(
        "invalid-argument",
        "Mercado Pago no aceptó ese correo. Usa el correo con el que entras a tu cuenta de Mercado Pago.",
      );
    }
    throw new HttpsError("unavailable", "Mercado Pago no respondió. Intenta de nuevo en unos minutos.");
  }
  if (!preapproval.init_point) {
    throw new HttpsError("unavailable", "Mercado Pago no devolvió el enlace de pago. Intenta de nuevo.");
  }

  await billingRef(tenantId).set(
    {
      mp: { preapprovalId: preapproval.id, status: preapproval.status, amount, payerEmail, updatedAt: Timestamp.now() },
    },
    { merge: true },
  );
  return { url: preapproval.init_point };
});

/** Stops a preapproval in Mercado Pago. Never throws (used when deleting a studio). */
export async function cancelPreapprovalQuietly(preapprovalId: string) {
  try {
    await mp("PUT", `/preapproval/${encodeURIComponent(preapprovalId)}`, { status: "cancelled" });
    return true;
  } catch (err) {
    logger.warn("[mp-subscriptions] could not cancel preapproval", { preapprovalId, err: String(err) });
    return false;
  }
}

/** Owner: stop the monthly card charge. What's already paid stays paid. */
export const cancelCardSubscription = onCall(OPTIONS, async (request) => {
  const claims = requireRole(request, "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  const billing = (await billingRef(tenantId).get()).data() as TenantBillingDoc | undefined;
  const id = billing?.mp?.preapprovalId;
  if (!id) throw new HttpsError("failed-precondition", "No tienes cobro con tarjeta activo.");
  try {
    await mp("PUT", `/preapproval/${encodeURIComponent(id)}`, { status: "cancelled" });
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    // 404: it lives in another Mercado Pago account (e.g. a test one) — nothing left to charge there.
    if (!(err instanceof MpApiError && err.status === 404)) {
      throw new HttpsError("unavailable", "Mercado Pago no respondió. Intenta de nuevo en unos minutos.");
    }
  }
  await billingRef(tenantId).set({ mp: { status: "cancelled", updatedAt: Timestamp.now() } }, { merge: true });
  await audit(request.auth!.uid, "mp_subscription_cancelled", tenantId, { preapprovalId: id });
  return { ok: true };
});

/** Mirrors the preapproval's status onto tenantBilling (only for the studio's current one). */
async function syncPreapproval(preapprovalId: string) {
  const pre = await mp<Preapproval>("GET", `/preapproval/${encodeURIComponent(preapprovalId)}`);
  const tenantId = pre.external_reference;
  if (!tenantId) return null;
  const ref = billingRef(tenantId);
  const current = (await ref.get()).data() as TenantBillingDoc | undefined;
  if (current?.mp?.preapprovalId && current.mp.preapprovalId !== pre.id) {
    return { tenantId, pre }; // an older, abandoned checkout: don't overwrite the current one
  }
  const previous = current?.mp?.status;
  await ref.set({ mp: { preapprovalId: pre.id, status: pre.status, updatedAt: Timestamp.now() } }, { merge: true });
  if (previous !== pre.status) {
    await audit(null, "mp_subscription_status", tenantId, { preapprovalId: pre.id, from: previous ?? null, to: pre.status });
    if (pre.status === "authorized") {
      await notify({
        tenantId,
        kind: "subscription",
        key: `subscription:mp:authorized:${pre.id}`,
        title: "Cobro con tarjeta activado",
        body: "Tu mensualidad se cobrará sola cada mes. Ya no necesitas subir comprobantes.",
        cta: { label: "Ver suscripción", path: SUBSCRIPTION_PATH },
      });
    }
  }
  return { tenantId, pre };
}

/** One monthly charge: if approved, it's a payment of one month (idempotent per charge). */
async function handleAuthorizedPayment(authorizedPaymentId: string) {
  const charge = await mp<AuthorizedPayment>("GET", `/authorized_payments/${encodeURIComponent(authorizedPaymentId)}`);
  const synced = await syncPreapproval(charge.preapproval_id);
  if (!synced) return;
  const { tenantId } = synced;

  if (charge.payment?.status !== "approved") {
    logger.info("[mp-subscriptions] charge not approved", {
      tenantId,
      chargeId: charge.id,
      status: charge.status,
      paymentStatus: charge.payment?.status ?? null,
      detail: charge.payment?.status_detail ?? null,
    });
    if (charge.payment?.status === "rejected") {
      await notify({
        tenantId,
        kind: "subscription",
        key: `subscription:mp:rejected:${charge.id}`,
        title: "No se pudo cobrar tu mensualidad",
        body: "Mercado Pago rechazó el cargo a tu tarjeta. Lo reintentará en unos días; revisa tu tarjeta o paga por transferencia.",
        cta: { label: "Ver suscripción", path: SUBSCRIPTION_PATH },
      });
    }
    return;
  }

  const paymentRef = adminDb.collection("platformPayments").doc(`mp_${charge.id}`);
  const result = await adminDb.runTransaction(async (tx) => {
    const [existing, billingSnap] = await Promise.all([tx.get(paymentRef), tx.get(billingRef(tenantId))]);
    if (existing.exists) return null; // webhook retry
    const billing = billingSnap.data() as TenantBillingDoc | undefined;
    const paidUntil = nextPaidUntil(billing?.paidUntil ?? null, 1, todayKey());
    const applied = await applyPayment(tx, tenantId, paidUntil, "mercadopago");
    const now = Timestamp.now();
    const payment: PlatformPaymentDoc = {
      tenantId,
      tenantName: applied.tenant.name,
      amount: Number(charge.transaction_amount) || 0,
      months: 1,
      method: "mercadopago",
      status: "approved",
      receiptPath: null,
      note: `Mercado Pago · cargo ${charge.id}${charge.payment?.id ? ` · pago ${charge.payment.id}` : ""}`,
      source: "platform",
      createdAt: now,
      createdBy: "mercadopago",
      createdByName: "Mercado Pago",
      reviewedAt: now,
      reviewedBy: "mercadopago",
      rejectReason: null,
      paidUntil,
    };
    tx.set(paymentRef, payment);
    applied.write();
    return { paidUntil, amount: payment.amount, reactivated: applied.reactivated };
  });
  if (!result) return;

  await audit(null, "payment_recorded", tenantId, { method: "mercadopago", chargeId: String(charge.id), ...result });
  await notify({
    tenantId,
    kind: "subscription",
    key: `subscription:approved:mp_${charge.id}`,
    title: "Recibimos tu pago",
    body: `Cobramos $${result.amount.toLocaleString("es-MX")} a tu tarjeta. Tu suscripción queda pagada hasta el ${longDate(result.paidUntil)}.`,
    cta: { label: "Ver suscripción", path: SUBSCRIPTION_PATH },
  });
}

/**
 * Mercado Pago → us. Configure it in the app's "Webhooks" with the events
 * "Planes y suscripciones" (subscription_preapproval + subscription_authorized_payment).
 * Always answers 200 for things we ignore so Mercado Pago doesn't retry forever.
 */
export const mercadopagoSubscriptionWebhook = onRequest(OPTIONS, async (req, res) => {
  if (req.method !== "POST") {
    res.status(200).send("ok");
    return;
  }
  const body = (req.body ?? {}) as { type?: string; topic?: string; data?: { id?: string | number } };
  const type = String(body.type ?? body.topic ?? req.query.type ?? req.query.topic ?? "");
  const id = String(body.data?.id ?? req.query["data.id"] ?? req.query.id ?? "");
  logger.info("[mp-subscriptions] webhook", { type, hasId: Boolean(id) });
  if (!id) {
    res.status(200).send("ignored");
    return;
  }
  try {
    if (type === "subscription_preapproval" || type === "preapproval") {
      await syncPreapproval(id);
    } else if (type === "subscription_authorized_payment" || type === "authorized_payment") {
      await handleAuthorizedPayment(id);
    }
    res.status(200).send("ok");
  } catch (err) {
    // 404 = an id from another account/environment: ignore. Anything else: let MP retry.
    if (err instanceof MpApiError && err.status === 404) {
      res.status(200).send("ignored");
      return;
    }
    logger.error("[mp-subscriptions] webhook failed", { type, id, err: String(err) });
    res.status(500).send("error");
  }
});
