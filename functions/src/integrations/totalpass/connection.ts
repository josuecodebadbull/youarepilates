import { randomBytes } from "node:crypto";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../../lib/admin";
import { requireRole } from "../../lib/authz";
import { encryptSecret } from "../../lib/email";
import type { ScheduleDoc, TenantDoc, TotalpassLinkDoc } from "../../lib/types";
import { planAllows } from "../../platform/plans";
import { TOTALPASS_SECRETS, totalpassWebhookUrl, type TotalpassEnv } from "./config";
import { TotalpassClient, TotalpassError } from "./client";
import type { TotalpassEvent } from "./format";
import { handleTotalpassEvent, type HandledTotalpassEvent } from "./handleEvent";
import {
  classLinkRef,
  clientFor,
  linkRef,
  loadLink,
  partnerKey,
  platformIsMock,
  secretsRef,
  webhookRouteRef,
  type TotalpassClassLinkDoc,
  type TotalpassSecretsDoc,
} from "./store";
import { syncScheduleToTotalpass } from "./sync";

/**
 * Admin → Configuración → TotalPass, one connection per sede. The owner pastes the sede's
 * place_api_key (from TotalPass' "Portal de Academias y Aliados → Integraciones"); we check
 * it against TotalPass, register our webhooks for that sede and publish its classes.
 *
 * Environment: `mock` while the platform's partner key is `mock`; otherwise `production`
 * (TotalPass' test units also live there; its staging host isn't reachable with our keys).
 * The platform team (superadmin entering the studio) can still point a sede at staging.
 */

const CALL_OPTIONS = { secrets: TOTALPASS_SECRETS, timeoutSeconds: 300 } as const;
const SYNC_AHEAD_DAYS = 30;

function ownerTenant(request: CallableRequest<unknown>): string {
  const claims = requireRole(request, "tenant_owner");
  if (!claims.tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  return claims.tenantId;
}

async function requirePlanAndBranch(tenantId: string, branchId: unknown): Promise<string> {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenant = (await tenantRef.get()).data() as TenantDoc | undefined;
  if (!tenant) throw new HttpsError("not-found", "El estudio no existe.");
  if (!planAllows(tenant, "aggregators")) {
    throw new HttpsError("failed-precondition", "La conexión con TotalPass está disponible en el plan Premium.");
  }
  if (typeof branchId !== "string" || !branchId) throw new HttpsError("invalid-argument", "Elige la sede.");
  if (!(await tenantRef.collection("branches").doc(branchId).get()).exists) {
    throw new HttpsError("not-found", "Esa sede no existe.");
  }
  return branchId;
}

async function requireLink(tenantId: string, branchId: string): Promise<TotalpassLinkDoc> {
  const link = await loadLink(tenantId, branchId);
  if (!link) throw new HttpsError("failed-precondition", "Primero conecta esta sede con TotalPass.");
  return link;
}

function cleanMaxSpots(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > 200) throw new HttpsError("invalid-argument", "El límite por clase no es válido.");
  return n;
}

function friendly(err: unknown): HttpsError {
  if (err instanceof HttpsError) return err;
  if (err instanceof TotalpassError && err.status === 401) {
    return new HttpsError("permission-denied", "TotalPass no reconoce esa clave. Revisa que la copiaste completa desde su portal.");
  }
  const message = err instanceof Error ? err.message : String(err);
  logger.error("[totalpass] call failed", { message });
  return new HttpsError("unavailable", `TotalPass respondió con un error: ${message.slice(0, 200)}`);
}

/** Publishes the sede's next 30 days of classes. */
async function syncUpcoming(tenantId: string, branchId: string, link: TotalpassLinkDoc) {
  const now = Timestamp.now();
  const snap = await adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("schedules")
    .where("startAt", ">=", now)
    .where("startAt", "<=", Timestamp.fromMillis(now.toMillis() + SYNC_AHEAD_DAYS * 86_400_000))
    .get();
  const counts = { synced: 0, removed: 0, skipped: 0, error: 0 };
  for (const doc of snap.docs) {
    const schedule = doc.data() as ScheduleDoc;
    if (schedule.branchId !== branchId) continue;
    counts[await syncScheduleToTotalpass(tenantId, branchId, doc.id, schedule, link)]++;
  }
  return counts;
}

interface ConnectInput {
  branchId: string;
  placeApiKey?: string;
  maxSpotsPerClass?: number | null;
  /** Superadmin only. */
  env?: TotalpassEnv;
}

export const connectTotalpass = onCall<ConnectInput>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const branchId = await requirePlanAndBranch(tenantId, request.data?.branchId);
  const maxSpotsPerClass = cleanMaxSpots(request.data?.maxSpotsPerClass);
  const current = (await linkRef(tenantId, branchId).get()).data() as TotalpassLinkDoc | undefined;
  const isSuperAdmin = request.auth!.token.role === "superadmin";
  const requested = request.data?.env;

  const env: TotalpassEnv = platformIsMock()
    ? "mock"
    : isSuperAdmin && (requested === "staging" || requested === "production")
      ? requested
      : current?.env && current.env !== "mock"
        ? current.env
        : "production";

  const placeApiKey = (request.data?.placeApiKey ?? "").trim();
  if (env !== "mock" && !placeApiKey) {
    throw new HttpsError("invalid-argument", "Pega la clave de la sede (place_api_key) que generaste en el portal de TotalPass.");
  }

  // Reuse the sede's webhook key so TotalPass keeps posting to the same URL.
  const existingSecrets = (await secretsRef(tenantId, branchId).get()).data() as TotalpassSecretsDoc | undefined;
  const linkKey = existingSecrets?.linkKey ?? randomBytes(18).toString("base64url");
  const client = new TotalpassClient(env, env === "mock" ? "" : partnerKey(), placeApiKey);

  let placeName: string | null;
  let plans: TotalpassLinkDoc["plans"];
  try {
    placeName = (await client.authenticate("booking")).placeName;
    await client.authenticate("checkin");
    plans = await client.plans();
    await client.setSlotConfirmation(true);
    await client.subscribeBookingWebhook(totalpassWebhookUrl(linkKey));
    await client.createCheckinWebhook(totalpassWebhookUrl(linkKey));
  } catch (err) {
    throw friendly(err);
  }

  const planId =
    current?.planId && plans.some((p) => p.id === current.planId)
      ? current.planId
      : plans.length === 1
        ? plans[0]!.id
        : null;
  const link: TotalpassLinkDoc = {
    provider: "totalpass",
    branchId,
    connected: true,
    env,
    placeName,
    plans,
    planId,
    maxSpotsPerClass,
    connectedAt: Timestamp.now(),
    connectedBy: request.auth!.uid,
    lastError: null,
  };

  const batch = adminDb.batch();
  batch.set(linkRef(tenantId, branchId), link, { merge: true });
  batch.set(webhookRouteRef(linkKey), { tenantId, branchId, provider: "totalpass", linkedAt: Timestamp.now() });
  batch.set(secretsRef(tenantId, branchId), {
    placeApiKeyEnc: env === "mock" ? "" : encryptSecret(placeApiKey),
    linkKey,
    tokens: client.tokenCache,
  } satisfies TotalpassSecretsDoc);
  await batch.commit();

  const sync = planId !== null ? await syncUpcoming(tenantId, branchId, link) : null;
  return { env, placeName, plans, planId, sync };
});

export const updateTotalpassSettings = onCall<{ branchId: string; planId?: number | null; maxSpotsPerClass?: number | null }>(
  CALL_OPTIONS,
  async (request) => {
    const tenantId = ownerTenant(request);
    const branchId = await requirePlanAndBranch(tenantId, request.data?.branchId);
    const link = await requireLink(tenantId, branchId);
    const patch: Partial<TotalpassLinkDoc> = {};
    if ("maxSpotsPerClass" in (request.data ?? {})) patch.maxSpotsPerClass = cleanMaxSpots(request.data.maxSpotsPerClass);
    if ("planId" in (request.data ?? {})) {
      const planId = request.data.planId === null ? null : Number(request.data.planId);
      if (planId !== null && !link.plans.some((p) => p.id === planId)) {
        throw new HttpsError("invalid-argument", "Ese plan no está activo en TotalPass para esta sede.");
      }
      patch.planId = planId;
    }
    await linkRef(tenantId, branchId).set(patch, { merge: true });
    const updated = { ...link, ...patch };
    return { sync: updated.planId !== null ? await syncUpcoming(tenantId, branchId, updated) : null };
  },
);

export const syncTotalpassNow = onCall<{ branchId: string }>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const branchId = await requirePlanAndBranch(tenantId, request.data?.branchId);
  const link = await requireLink(tenantId, branchId);
  if (link.planId === null) throw new HttpsError("failed-precondition", "Elige el plan de TotalPass de esta sede.");
  return { sync: await syncUpcoming(tenantId, branchId, link) };
});

/**
 * Unlinks the sede: its upcoming classes are hidden in TotalPass (no new reservations, the
 * existing ones stay valid) and our webhooks are removed.
 */
export const disconnectTotalpass = onCall<{ branchId: string }>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const branchId = typeof request.data?.branchId === "string" ? request.data.branchId : "";
  const link = branchId ? await loadLink(tenantId, branchId) : null;
  if (!link) return { disconnected: false };

  try {
    const client = await clientFor(tenantId, branchId, link);
    const classes = await linkRef(tenantId, branchId).collection("classes").where("occurrenceUuid", "!=", null).get();
    for (const doc of classes.docs) {
      const { occurrenceUuid, startAtMs } = doc.data() as TotalpassClassLinkDoc;
      if (occurrenceUuid && (startAtMs ?? 0) > Date.now()) await client.setOccurrenceStatus(occurrenceUuid, "HIDDEN");
    }
    await client.deleteBookingWebhook().catch(() => undefined);
    await client.deleteCheckinWebhook().catch(() => undefined);
  } catch (err) {
    logger.warn("[totalpass] disconnect cleanup failed", { tenantId, branchId, err: String(err) });
  }

  const secrets = (await secretsRef(tenantId, branchId).get()).data() as TotalpassSecretsDoc | undefined;
  const batch = adminDb.batch();
  if (secrets?.linkKey) batch.delete(webhookRouteRef(secrets.linkKey));
  batch.delete(secretsRef(tenantId, branchId));
  batch.set(linkRef(tenantId, branchId), { connected: false, connectedAt: null }, { merge: true });
  await batch.commit();
  return { disconnected: true };
});

interface SimulateInput {
  branchId: string;
  type: "booking" | "cancel" | "checkin";
  scheduleId?: string;
  slotId?: string;
  memberId?: string;
  memberName?: string;
}

/** Mock mode only: plays a TotalPass webhook through the same handler the real one uses. */
export const simulateTotalpassEvent = onCall<SimulateInput>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const branchId = typeof request.data?.branchId === "string" ? request.data.branchId : "";
  const link = branchId ? await requireLink(tenantId, branchId) : null;
  if (!link) throw new HttpsError("invalid-argument", "Elige la sede.");
  if (link.env !== "mock") throw new HttpsError("failed-precondition", "La simulación solo está disponible en modo de prueba.");

  const data = request.data;
  const nonce = Date.now().toString(36);
  const slotId = data.slotId?.trim() || `sim-slot-${nonce}`;
  const member = { userId: data.memberId?.trim() || `SIM${nonce.toUpperCase()}`, name: data.memberName?.trim() || "Alumno de prueba TotalPass" };

  let event: TotalpassEvent;
  if (data.type === "booking") {
    if (!data.scheduleId) throw new HttpsError("invalid-argument", "Elige una clase.");
    const link = (await classLinkRef(tenantId, branchId, data.scheduleId).get()).data() as TotalpassClassLinkDoc | undefined;
    const schedule = (
      await adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(data.scheduleId).get()
    ).data() as ScheduleDoc | undefined;
    if (!schedule) throw new HttpsError("not-found", "La clase no existe.");
    event = {
      type: "slot",
      eventId: `sim:${slotId}:active:${nonce}`,
      slotId,
      status: "active",
      date: schedule.startAt.toDate().toISOString(),
      occurrenceId: link?.occurrenceUuid ?? null,
      confirmationUrl: `https://booking-api.staging.totalpass.com/partner/slot/confirmSlot/${slotId}`,
      member,
    };
  } else if (data.type === "cancel") {
    if (!data.slotId) throw new HttpsError("invalid-argument", "Falta la reserva a cancelar.");
    event = { type: "slot", eventId: `sim:${slotId}:canceled:${nonce}`, slotId, status: "canceled", date: null, occurrenceId: null, confirmationUrl: null, member };
  } else if (data.type === "checkin") {
    event = {
      type: "checkin",
      eventId: `sim:checkin:${nonce}`,
      endpoint: `https://admin.staging.totalpass.com/api/v1/webhook_confirmations/sim-${nonce}`,
      expiresAt: new Date(Date.now() + 90 * 60_000).toISOString(),
      member,
    };
  } else {
    throw new HttpsError("invalid-argument", "Tipo de evento no válido.");
  }

  const handled: HandledTotalpassEvent = await handleTotalpassEvent(tenantId, branchId, link, event);
  return { ...handled, slotId, memberId: member.userId };
});
