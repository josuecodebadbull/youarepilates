import { HttpsError, onCall } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { getStorage } from "firebase-admin/storage";
import type { Query } from "firebase-admin/firestore";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { requireSuperAdmin } from "../lib/authz";
import type { PlatformPaymentDoc, TenantBillingDoc, TenantDoc } from "../lib/types";
import { audit } from "./platform";
import { MERCADOPAGO_PLATFORM_TOKEN, cancelPreapprovalQuietly } from "./mpSubscriptions";

/**
 * Platform team clean-up: delete a studio with everything in it, a demo request, or a
 * subscription payment (e.g. test ones). Nothing here can be undone.
 */

async function deleteQuery(query: Query) {
  const snap = await query.get();
  if (snap.empty) return 0;
  const writer = adminDb.bulkWriter();
  snap.docs.forEach((doc) => void writer.delete(doc.ref));
  await writer.close();
  return snap.size;
}

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/** Deletes a studio: its data, files, people's accounts, billing and integrations. */
export const deleteTenant = onCall<{ tenantId: string; confirmName: string }>(
  { region: "us-central1", secrets: [MERCADOPAGO_PLATFORM_TOKEN], timeoutSeconds: 540, memory: "512MiB" },
  async (request) => {
    const uid = requireSuperAdmin(request);
    const { tenantId, confirmName } = request.data ?? ({} as { tenantId: string; confirmName: string });
    if (!tenantId || typeof tenantId !== "string") throw new HttpsError("invalid-argument", "tenantId es requerido.");
    const tenantRef = adminDb.collection("tenants").doc(tenantId);
    const snap = await tenantRef.get();
    if (!snap.exists) throw new HttpsError("not-found", "El estudio no existe.");
    const tenant = snap.data() as TenantDoc;
    if (typeof confirmName !== "string" || normalize(confirmName) !== normalize(tenant.name)) {
      throw new HttpsError("invalid-argument", "Escribe el nombre exacto del estudio para confirmar.");
    }

    // Stop a card subscription first, so nobody keeps getting charged for a studio that's gone.
    const billing = (await adminDb.collection("tenantBilling").doc(tenantId).get()).data() as TenantBillingDoc | undefined;
    if (billing?.mp?.preapprovalId && billing.mp.status !== "cancelled") {
      await cancelPreapprovalQuietly(billing.mp.preapprovalId);
    }

    // People of this studio: their login accounts go too. A superadmin that "entered" it just leaves.
    const users = await adminDb.collection("users").where("tenantId", "==", tenantId).get();
    let accounts = 0;
    for (const doc of users.docs) {
      if (doc.get("role") === "superadmin") {
        await doc.ref.update({ tenantId: null });
        await adminAuth.setCustomUserClaims(doc.id, { role: "superadmin", tenantId: null, branchIds: [] }).catch(() => undefined);
        continue;
      }
      await adminAuth.deleteUser(doc.id).catch((err: { code?: string }) => {
        if (err?.code !== "auth/user-not-found") throw err;
      });
      await adminDb.recursiveDelete(doc.ref);
      accounts += 1;
    }

    await adminDb.recursiveDelete(tenantRef);
    await Promise.all([
      adminDb.collection("tenantBilling").doc(tenantId).delete(),
      adminDb.collection("emailCredentials").doc(tenantId).delete(),
      deleteQuery(adminDb.collection("purchaseIntents").where("tenantId", "==", tenantId)),
      deleteQuery(adminDb.collection("platformPayments").where("tenantId", "==", tenantId)),
      deleteQuery(adminDb.collection("emailLog").where("tenantId", "==", tenantId)),
      deleteQuery(adminDb.collection("integrationLinks").where("tenantId", "==", tenantId)),
      deleteQuery(adminDb.collection("studioInvites").where("tenantId", "==", tenantId)),
    ]);
    const secrets = await adminDb.collection("integrationSecrets").listDocuments();
    await Promise.all(secrets.filter((ref) => ref.id.includes(`_${tenantId}`)).map((ref) => ref.delete()));

    // The demo request that led to it stays (history), but no longer points to a studio.
    const demos = await adminDb.collection("demoRequests").where("tenantId", "==", tenantId).get();
    await Promise.all(demos.docs.map((d) => d.ref.update({ tenantId: null, updatedAt: Timestamp.now() })));

    try {
      await getStorage().bucket().deleteFiles({ prefix: `tenants/${tenantId}/` });
    } catch (err) {
      logger.warn("[deleteTenant] storage clean-up failed", { tenantId, err: String(err) });
    }

    await audit(uid, "tenant_deleted", null, { tenantId, name: tenant.name, slug: tenant.slug, accounts });
    return { ok: true, accounts };
  },
);

/** Deletes a demo request (and its unused invite link). */
export const deleteDemoRequest = onCall<{ requestId: string }>({ region: "us-central1" }, async (request) => {
  const uid = requireSuperAdmin(request);
  const requestId = request.data?.requestId;
  if (!requestId || typeof requestId !== "string") throw new HttpsError("invalid-argument", "requestId es requerido.");
  const ref = adminDb.collection("demoRequests").doc(requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "La solicitud no existe.");
  const invites = await adminDb.collection("studioInvites").where("demoRequestId", "==", requestId).get();
  await Promise.all(invites.docs.filter((d) => !d.get("usedAt")).map((d) => d.ref.delete()));
  await ref.delete();
  await audit(uid, "demo_deleted", (snap.get("tenantId") as string | null) ?? null, {
    studioName: snap.get("studioName") ?? "",
    email: snap.get("email") ?? "",
  });
  return { ok: true };
});

/**
 * Deletes a subscription payment record (e.g. a test one). It does NOT move the studio's
 * "pagado hasta" date back — correct it by hand if needed.
 */
export const deletePlatformPayment = onCall<{ paymentId: string }>({ region: "us-central1" }, async (request) => {
  const uid = requireSuperAdmin(request);
  const paymentId = request.data?.paymentId;
  if (!paymentId || typeof paymentId !== "string") throw new HttpsError("invalid-argument", "paymentId es requerido.");
  const ref = adminDb.collection("platformPayments").doc(paymentId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "El pago no existe.");
  const payment = snap.data() as PlatformPaymentDoc;
  await ref.delete();
  await audit(uid, "payment_deleted", payment.tenantId, {
    amount: payment.amount,
    method: payment.method,
    status: payment.status,
    paidUntil: payment.paidUntil,
  });
  return { ok: true };
});
