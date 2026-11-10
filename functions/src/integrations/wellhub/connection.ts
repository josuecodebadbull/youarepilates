import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";

import { adminDb, Timestamp } from "../../lib/admin";
import { requireRole } from "../../lib/authz";
import type { IntegrationDoc, ScheduleDoc, TenantDoc } from "../../lib/types";
import { planAllows } from "../../platform/plans";
import { WELLHUB_SECRETS, type WellhubEnv } from "./config";
import type { WellhubEvent } from "./events";
import { handleWellhubEvent, type HandledEvent } from "./handleEvent";
import { gymLinkRef, loadWellhub, wellhubRef } from "./store";
import { syncScheduleToWellhub } from "./sync";

/**
 * Admin → Configuración → Wellhub. The owner links the studio with its Wellhub gym id.
 * Sandbox/production can only be chosen by the platform team (superadmin entering the
 * studio): they depend on credentials Wellhub issues to YouArePilates, not to the studio.
 */

const CALL_OPTIONS = { secrets: WELLHUB_SECRETS, timeoutSeconds: 120 } as const;
const GYM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SYNC_AHEAD_DAYS = 30;

function ownerTenant(request: CallableRequest<unknown>): string {
  const claims = requireRole(request, "tenant_owner");
  if (!claims.tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  return claims.tenantId;
}

async function requirePlan(tenantId: string) {
  const tenant = (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc | undefined;
  if (!tenant) throw new HttpsError("not-found", "El estudio no existe.");
  if (!planAllows(tenant, "aggregators")) {
    throw new HttpsError("failed-precondition", "La conexión con Wellhub está disponible en el plan Premium.");
  }
}

async function requireConnected(tenantId: string): Promise<IntegrationDoc> {
  const integration = await loadWellhub(tenantId);
  if (!integration) throw new HttpsError("failed-precondition", "Primero conecta tu estudio con Wellhub.");
  return integration;
}

/** Pushes the next 30 days of classes (on connect, and from "Sincronizar ahora"). */
async function syncUpcoming(tenantId: string, integration: IntegrationDoc) {
  const now = Timestamp.now();
  const until = Timestamp.fromMillis(now.toMillis() + SYNC_AHEAD_DAYS * 86_400_000);
  const snap = await adminDb
    .collection("tenants")
    .doc(tenantId)
    .collection("schedules")
    .where("startAt", ">=", now)
    .where("startAt", "<=", until)
    .get();
  const counts = { synced: 0, removed: 0, skipped: 0, error: 0 };
  for (const doc of snap.docs) {
    counts[await syncScheduleToWellhub(tenantId, doc.id, doc.data() as ScheduleDoc, integration)]++;
  }
  return counts;
}

interface ConnectInput {
  gymId: string;
  /** Superadmin only; owners always link in "mock" until the platform has credentials. */
  env?: WellhubEnv;
  maxSpotsPerClass?: number | null;
}

export const connectWellhub = onCall<ConnectInput>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  await requirePlan(tenantId);
  const gymId = String(request.data?.gymId ?? "").trim();
  if (!GYM_ID_RE.test(gymId)) throw new HttpsError("invalid-argument", "El ID de Wellhub no es válido.");

  const isSuperAdmin = request.auth!.token.role === "superadmin";
  const current = (await wellhubRef(tenantId).get()).data() as IntegrationDoc | undefined;
  const requested = request.data?.env;
  // Real webhooks are routed by gym id, so only the platform team (who checked the id with
  // Wellhub) can take a link out of mock. An owner changing the id drops it back to mock.
  const sameGym = current?.connected && current.externalGymId === gymId;
  const env: WellhubEnv =
    isSuperAdmin && (requested === "sandbox" || requested === "production" || requested === "mock")
      ? requested
      : sameGym
        ? (current?.env ?? "mock")
        : "mock";
  const maxSpotsPerClass = cleanMaxSpots(request.data?.maxSpotsPerClass);

  const integration: IntegrationDoc = {
    provider: "wellhub",
    connected: true,
    externalGymId: gymId,
    env,
    maxSpotsPerClass,
    connectedAt: Timestamp.now(),
    connectedBy: request.auth!.uid,
    lastError: null,
  };

  await adminDb.runTransaction(async (tx) => {
    const link = (await tx.get(gymLinkRef(gymId))).data() as { tenantId?: string } | undefined;
    if (link?.tenantId && link.tenantId !== tenantId) {
      throw new HttpsError("already-exists", "Ese ID de Wellhub ya está conectado a otro estudio.");
    }
    if (current?.connected && current.externalGymId !== gymId) tx.delete(gymLinkRef(current.externalGymId));
    tx.set(gymLinkRef(gymId), { tenantId, provider: "wellhub", gymId, linkedAt: Timestamp.now() });
    tx.set(wellhubRef(tenantId), integration, { merge: true });
  });

  const sync = await syncUpcoming(tenantId, integration);
  return { env, sync };
});

function cleanMaxSpots(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > 200) throw new HttpsError("invalid-argument", "El límite por clase no es válido.");
  return n;
}

export const updateWellhubSettings = onCall<{ maxSpotsPerClass?: number | null }>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const integration = await requireConnected(tenantId);
  const maxSpotsPerClass = cleanMaxSpots(request.data?.maxSpotsPerClass);
  await wellhubRef(tenantId).set({ maxSpotsPerClass }, { merge: true });
  const sync = await syncUpcoming(tenantId, { ...integration, maxSpotsPerClass });
  return { sync };
});

export const syncWellhubNow = onCall(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  await requirePlan(tenantId);
  const integration = await requireConnected(tenantId);
  return { sync: await syncUpcoming(tenantId, integration) };
});

/**
 * Unlinks the studio. Classes already listed on Wellhub are left as they are on purpose:
 * removing them would cancel members' bookings there. Existing bookings stay in the panel.
 */
export const disconnectWellhub = onCall(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const current = (await wellhubRef(tenantId).get()).data() as IntegrationDoc | undefined;
  if (!current?.connected) return { disconnected: false };
  await adminDb.runTransaction(async (tx) => {
    tx.delete(gymLinkRef(current.externalGymId));
    tx.set(wellhubRef(tenantId), { connected: false, connectedAt: null }, { merge: true });
  });
  return { disconnected: true };
});

interface SimulateInput {
  type: WellhubEvent["type"];
  scheduleId?: string;
  memberName?: string;
  /** Reuse to cancel / check in the booking a previous simulation made. */
  externalBookingId?: string;
  memberId?: string;
}

/**
 * Mock mode only: plays a Wellhub event through the exact same handler the webhook uses,
 * so the studio can see a Wellhub booking, cancellation or check-in end to end before
 * real credentials exist.
 */
export const simulateWellhubEvent = onCall<SimulateInput>(CALL_OPTIONS, async (request) => {
  const tenantId = ownerTenant(request);
  const integration = await requireConnected(tenantId);
  if (integration.env !== "mock") {
    throw new HttpsError("failed-precondition", "La simulación solo está disponible en modo de prueba.");
  }
  const data = request.data ?? ({} as SimulateInput);
  const nonce = Date.now().toString(36);
  const memberId = data.memberId?.trim() || `sim-member-${nonce}`;
  const externalBookingId = data.externalBookingId?.trim() || `sim-booking-${nonce}`;
  const member = { userId: memberId, name: data.memberName?.trim() || "Alumno de prueba Wellhub" };
  const base = { eventId: `sim:${data.type}:${externalBookingId}:${nonce}`, gymId: integration.externalGymId, member };

  let event: WellhubEvent;
  if (data.type === "booking_requested") {
    if (!data.scheduleId) throw new HttpsError("invalid-argument", "Elige una clase.");
    event = { ...base, type: "booking_requested", externalBookingId, scheduleId: data.scheduleId };
  } else if (data.type === "booking_canceled") {
    if (!data.externalBookingId) throw new HttpsError("invalid-argument", "Falta la reserva a cancelar.");
    event = { ...base, type: "booking_canceled", externalBookingId };
  } else if (data.type === "checkin") {
    event = { ...base, type: "checkin", externalBookingId: data.externalBookingId };
  } else {
    throw new HttpsError("invalid-argument", "Tipo de evento no válido.");
  }

  const handled: HandledEvent = await handleWellhubEvent(tenantId, integration, event);
  return { ...handled, externalBookingId, memberId };
});
