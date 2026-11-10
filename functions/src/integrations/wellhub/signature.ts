import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Checks a webhook really came from Wellhub: HMAC-SHA256 of the raw request body with the
 * shared webhook secret, compared in constant time. Accepts a bare hex digest or a
 * `sha256=<hex>` value. Pure, so it's unit-tested (tests/wellhub.test.mjs).
 *
 * PROVISIONAL: confirm algorithm/encoding with Wellhub's docs.
 */
export function signBody(rawBody: Buffer | string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifySignature(rawBody: Buffer | string, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const given = signature.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = signBody(rawBody, secret);
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}
