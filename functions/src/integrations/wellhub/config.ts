import { defineSecret } from "firebase-functions/params";

/**
 * Wellhub (ex-Gympass) partner integration — platform-level settings.
 *
 * YouArePilates is the integrator (the "CMS"): Wellhub issues ONE token for the
 * platform that covers both its Booking API and Access Control API, and each studio is
 * identified by its own Wellhub gym id (stored per tenant in tenants/{t}/integrations/wellhub).
 *
 * Until Wellhub hands over credentials, set both secrets to the literal value `mock`:
 *   firebase functions:secrets:set WELLHUB_API_TOKEN       # → mock
 *   firebase functions:secrets:set WELLHUB_WEBHOOK_SECRET  # → mock
 * With `mock`, nothing leaves the platform: calls are logged and webhooks can be simulated.
 *
 * ⚠️ PROVISIONAL: Wellhub's technical docs are only shared with approved partners. The
 * base URLs, paths, header names and payload fields below follow the public overview
 * and must be checked against the docs they send (search this folder for "PROVISIONAL").
 */

export const WELLHUB_API_TOKEN = defineSecret("WELLHUB_API_TOKEN");
export const WELLHUB_WEBHOOK_SECRET = defineSecret("WELLHUB_WEBHOOK_SECRET");
export const WELLHUB_SECRETS = [WELLHUB_API_TOKEN, WELLHUB_WEBHOOK_SECRET];

export type WellhubEnv = "mock" | "sandbox" | "production";

/** PROVISIONAL: replace with the URLs from Wellhub's partner docs. */
export const WELLHUB_BASE_URLS: Record<Exclude<WellhubEnv, "mock">, { booking: string; access: string }> = {
  sandbox: {
    booking: "https://apitesting.partners.gympass.com/booking/v1",
    access: "https://apitesting.partners.gympass.com/access/v1",
  },
  production: {
    booking: "https://api.partners.gympass.com/booking/v1",
    access: "https://api.partners.gympass.com/access/v1",
  },
};

/** PROVISIONAL: header Wellhub signs webhooks with (HMAC-SHA256 of the raw body, hex). */
export const WELLHUB_SIGNATURE_HEADERS = ["x-gympass-signature", "x-wellhub-signature"];

/** Wellhub auto-rejects a booking request we don't answer in 15 minutes. */
export const BOOKING_ANSWER_DEADLINE_MS = 15 * 60_000;

/** Wellhub only lists classes of 30 minutes or more. */
export const MIN_CLASS_MINUTES = 30;

export function isMockToken(token: string | undefined): boolean {
  return !token || token.trim().toLowerCase() === "mock";
}
