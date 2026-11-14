import { defineSecret } from "firebase-functions/params";

import { EMAIL_ENCRYPTION_KEY } from "../../lib/email";

/**
 * TotalPass partner integration — platform-level settings.
 * Docs: https://dev.totalpass.com (Booking API + Check-in API).
 *
 * - `partner_api_key` identifies LIBRE as the ERP (issued by TotalPass after the
 *   "Acuerdo de Adhesión"). Platform secret; never shown to studios.
 * - `place_api_key` identifies ONE sede. The studio generates it in TotalPass' "Portal de
 *   Academias y Aliados → Integraciones" and pastes it in Admin → Configuración. Stored
 *   encrypted (EMAIL_ENCRYPTION_KEY) and never sent back to the browser.
 *
 * Until TotalPass issues the partner key, set the secret to `mock`:
 *   firebase functions:secrets:set TOTALPASS_PARTNER_API_KEY   # → mock
 */
export const TOTALPASS_PARTNER_API_KEY = defineSecret("TOTALPASS_PARTNER_API_KEY");
export const TOTALPASS_SECRETS = [TOTALPASS_PARTNER_API_KEY, EMAIL_ENCRYPTION_KEY];

export type TotalpassEnv = "mock" | "staging" | "production";

export const TOTALPASS_HOSTS: Record<Exclude<TotalpassEnv, "mock">, { booking: string; checkin: string }> = {
  staging: { booking: "https://booking-api.staging.totalpass.com", checkin: "https://gym-service-api.staging.totalpass.com" },
  production: { booking: "https://booking-api.totalpass.com", checkin: "https://gym-service-api.totalpass.com" },
};

/** TotalPass tokens last 24 h; renew a bit early. */
export const TOKEN_TTL_MS = 23 * 3_600_000;

/** Check-ins must be validated within 90 minutes or TotalPass expires them. */
export const CHECKIN_WINDOW_MS = 90 * 60_000;

/** Webhooks aren't signed: we only ever POST to TotalPass' own hosts. */
export function isTotalpassUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (hostname === "totalpass.com" || hostname.endsWith(".totalpass.com"));
  } catch {
    return false;
  }
}

export function isMockKey(key: string | undefined): boolean {
  return !key || key.trim().toLowerCase() === "mock";
}

/** The public URL TotalPass posts to; `k` routes (and authenticates) the sede. */
export function totalpassWebhookUrl(linkKey: string): string {
  const project = process.env.GCLOUD_PROJECT ?? JSON.parse(process.env.FIREBASE_CONFIG ?? "{}").projectId;
  return `https://us-central1-${project}.cloudfunctions.net/totalpassWebhook?k=${encodeURIComponent(linkKey)}`;
}
