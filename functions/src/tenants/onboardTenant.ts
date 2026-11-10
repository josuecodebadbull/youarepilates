import { HttpsError, onCall } from "firebase-functions/v2/https";
import { PLANS } from "../platform/plans";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { DEFAULT_WAIVER_TEXT } from "../lib/defaultWaiver";
import { DEFAULT_MIN_BOOKING_HOURS, type AuthClaims, type TenantDoc } from "../lib/types";
import { inviteProblem, inviteRef, type StudioInviteDoc } from "../platform/demos";

interface OnboardTenantInput {
  studioName: string;
  /** Required: studios get in by demo only (see platform/demos.ts). */
  inviteCode: string;
}

interface OnboardTenantResult {
  tenantId: string;
  slug: string;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

async function uniqueSlug(base: string): Promise<string> {
  const tenantsRef = adminDb.collection("tenants");
  let candidate = base || "estudio";
  let suffix = 0;

  while (true) {
    const existing = await tenantsRef.where("slug", "==", candidate).limit(1).get();
    if (existing.empty) return candidate;
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
}

/**
 * Tenant signup, by invitation only: the platform team approves a demo request and sends
 * the owner a one-time link (/onboarding?invite=CODE) tied to their email. The caller must already
 * have a Firebase Auth account (created client-side right before this call) — this
 * function turns that bare account into a Tenant Owner: creates the tenant document
 * with sane defaults and re-issues custom claims so the very next ID token carries
 * `role: tenant_owner` and the new `tenantId`.
 */
export const onboardTenant = onCall<OnboardTenantInput>(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }

  const studioName = request.data?.studioName?.trim();
  if (!studioName) {
    throw new HttpsError("invalid-argument", "El nombre del estudio es requerido.");
  }

  const inviteCode = typeof request.data?.inviteCode === "string" ? request.data.inviteCode.trim() : "";
  if (!inviteCode) {
    throw new HttpsError("failed-precondition", "Para crear un estudio necesitas una invitación. Pide tu demo en la página de inicio.");
  }
  const authEmail = (request.auth.token.email as string | undefined) ?? "";
  const invitation = inviteRef(inviteCode);

  const slug = await uniqueSlug(slugify(studioName));
  const tenantRef = adminDb.collection("tenants").doc();

  // Claim the invite first, atomically: two tabs (or a shared link) can't both create a studio.
  await adminDb.runTransaction(async (tx) => {
    const invite = (await tx.get(invitation)).data() as StudioInviteDoc | undefined;
    const problem = inviteProblem(invite, authEmail);
    if (problem) throw new HttpsError("failed-precondition", problem);
    tx.update(invitation, { usedAt: Timestamp.now(), tenantId: tenantRef.id });
    if (invite!.demoRequestId) {
      tx.update(adminDb.collection("demoRequests").doc(invite!.demoRequestId), {
        tenantId: tenantRef.id,
        updatedAt: Timestamp.now(),
      });
    }
  });

  const tenant: TenantDoc = {
    name: studioName,
    slug,
    branding: { logoUrl: null, primaryHex: "#1f2937", secondaryHex: "#6b7280" },
    settings: {
      cancelWindowHours: 2,
      lateCancelPenaltyCredits: 1,
      minBasicClassesForAdvanced: 8,
      minBookingHours: DEFAULT_MIN_BOOKING_HOURS,
    },
    subscriptionStatus: "active",
    platform: { plan: "free", planChangedAt: Timestamp.now() },
    createdAt: Timestamp.now(),
    waiver: { text: DEFAULT_WAIVER_TEXT, version: 1 },
  };

  await tenantRef.set(tenant);
  await adminDb.collection("tenantBilling").doc(tenantRef.id).set({
    plan: "free",
    planName: PLANS.free.name,
    monthlyPrice: 0,
    paidUntil: null,
    updatedAt: Timestamp.now(),
    updatedBy: null,
  });

  const claims: AuthClaims = { tenantId: tenantRef.id, role: "tenant_owner", branchIds: [] };
  await adminAuth.setCustomUserClaims(request.auth.uid, claims);
  await adminDb.collection("users").doc(request.auth.uid).set(
    { role: "tenant_owner", tenantId: tenantRef.id },
    { merge: true },
  );

  return { tenantId: tenantRef.id, slug } satisfies OnboardTenantResult;
});
