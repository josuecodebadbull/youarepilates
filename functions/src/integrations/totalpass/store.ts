import { adminDb, Timestamp } from "../../lib/admin";
import { decryptSecret } from "../../lib/email";
import type { TotalpassLinkDoc } from "../../lib/types";
import { TOTALPASS_PARTNER_API_KEY, isMockKey } from "./config";
import { TotalpassClient, type TokenCache } from "./client";

/**
 * TotalPass is linked per sede (each has its own place_api_key):
 *   tenants/{t}/integrations/totalpass_{branchId}                 TotalpassLinkDoc (owner-readable)
 *   tenants/{t}/integrations/totalpass_{branchId}/events/{id}     webhook log + dedupe (owner-readable)
 *   tenants/{t}/integrations/totalpass_{branchId}/classes/{sched}  schedule ↔ occurrence (functions only)
 *   integrationSecrets/totalpass_{t}_{branchId}                   encrypted place key + tokens (functions only)
 *   integrationLinks/totalpass_{linkKey}                          webhook ?k= → sede (functions only)
 */

export function linkRef(tenantId: string, branchId: string) {
  return adminDb.collection("tenants").doc(tenantId).collection("integrations").doc(`totalpass_${branchId}`);
}

export function classLinkRef(tenantId: string, branchId: string, scheduleId: string) {
  return linkRef(tenantId, branchId).collection("classes").doc(scheduleId);
}

export function eventLogRef(tenantId: string, branchId: string, eventId: string) {
  const safe = eventId.replace(/[^A-Za-z0-9_:.=-]/g, "_").slice(0, 500);
  return linkRef(tenantId, branchId).collection("events").doc(safe);
}

export function secretsRef(tenantId: string, branchId: string) {
  return adminDb.collection("integrationSecrets").doc(`totalpass_${tenantId}_${branchId}`);
}

export function webhookRouteRef(linkKey: string) {
  return adminDb.collection("integrationLinks").doc(`totalpass_${linkKey}`);
}

export interface TotalpassSecretsDoc {
  placeApiKeyEnc: string;
  linkKey: string;
  tokens: TokenCache;
}

export interface TotalpassClassLinkDoc {
  occurrenceUuid: string | null;
  eventId: number | null;
  /** Start time we published, to spot a reschedule (TotalPass can't move an occurrence). */
  startAtMs: number | null;
  syncedAt: Timestamp | null;
  lastError: string | null;
}

export async function loadLink(tenantId: string, branchId: string): Promise<TotalpassLinkDoc | null> {
  const doc = (await linkRef(tenantId, branchId).get()).data() as TotalpassLinkDoc | undefined;
  return doc?.connected ? doc : null;
}

export function partnerKey(): string {
  try {
    return TOTALPASS_PARTNER_API_KEY.value();
  } catch {
    return "";
  }
}

export function platformIsMock(): boolean {
  return isMockKey(partnerKey());
}

/** A client for this sede, with its cached tokens. Only in functions declared with TOTALPASS_SECRETS. */
export async function clientFor(tenantId: string, branchId: string, link: TotalpassLinkDoc): Promise<TotalpassClient> {
  if (link.env === "mock") return new TotalpassClient("mock", "", "");
  const secrets = (await secretsRef(tenantId, branchId).get()).data() as TotalpassSecretsDoc | undefined;
  if (!secrets) throw new Error("Faltan las credenciales de TotalPass de esta sede.");
  return new TotalpassClient(link.env, partnerKey(), decryptSecret(secrets.placeApiKeyEnc), secrets.tokens ?? {});
}

/** Persist renewed tokens so the next call doesn't authenticate again. */
export async function saveTokens(tenantId: string, branchId: string, client: TotalpassClient) {
  if (client.mock || !client.tokensChanged) return;
  await secretsRef(tenantId, branchId).set({ tokens: client.tokenCache }, { merge: true });
}

export async function recordError(tenantId: string, branchId: string, message: string) {
  await linkRef(tenantId, branchId).set(
    { lastError: { message: message.slice(0, 500), at: Timestamp.now() } },
    { merge: true },
  );
}
