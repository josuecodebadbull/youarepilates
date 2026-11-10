import { adminDb, Timestamp } from "../../lib/admin";
import type { IntegrationDoc } from "../../lib/types";
import { WELLHUB_API_TOKEN } from "./config";
import { WellhubClient } from "./client";

/**
 * Where the Wellhub link lives:
 *   tenants/{t}/integrations/wellhub             IntegrationDoc (owner-readable, functions-only writes)
 *   tenants/{t}/integrations/wellhub/events/{id} webhook log + dedupe (owner-readable)
 *   tenants/{t}/integrations/wellhub/classes/{scheduleId}  our class ↔ Wellhub slot (functions only)
 *   integrationLinks/wellhub_{gymId}             gym id → tenant, to route webhooks (functions only)
 */

export function wellhubRef(tenantId: string) {
  return adminDb.collection("tenants").doc(tenantId).collection("integrations").doc("wellhub");
}

export function wellhubClassRef(tenantId: string, scheduleId: string) {
  return wellhubRef(tenantId).collection("classes").doc(scheduleId);
}

export function wellhubEventRef(tenantId: string, eventId: string) {
  const safe = eventId.replace(/[^A-Za-z0-9_:.-]/g, "_").slice(0, 500);
  return wellhubRef(tenantId).collection("events").doc(safe);
}

export function gymLinkRef(gymId: string) {
  return adminDb.collection("integrationLinks").doc(`wellhub_${gymId}`);
}

export interface WellhubClassLinkDoc {
  externalId: string | null;
  syncedAt: Timestamp | null;
  lastError: string | null;
}

export async function loadWellhub(tenantId: string): Promise<IntegrationDoc | null> {
  const doc = (await wellhubRef(tenantId).get()).data() as IntegrationDoc | undefined;
  return doc?.connected ? doc : null;
}

export async function tenantForGym(gymId: string): Promise<string | null> {
  const link = (await gymLinkRef(gymId).get()).data() as { tenantId?: string } | undefined;
  return link?.tenantId ?? null;
}

/** Only call from functions declared with `secrets: WELLHUB_SECRETS`. */
export function clientFor(integration: IntegrationDoc): WellhubClient {
  let token: string | undefined;
  try {
    token = WELLHUB_API_TOKEN.value();
  } catch {
    token = undefined;
  }
  return new WellhubClient(token, integration.env, integration.externalGymId);
}

export async function recordError(tenantId: string, message: string) {
  await wellhubRef(tenantId).set({ lastError: { message: message.slice(0, 500), at: Timestamp.now() } }, { merge: true });
}
