import { onRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";

import { WELLHUB_SECRETS, WELLHUB_SIGNATURE_HEADERS, WELLHUB_WEBHOOK_SECRET, isMockToken } from "./config";
import { parseWellhubEvent } from "./events";
import { handleWellhubEvent } from "./handleEvent";
import { verifySignature } from "./signature";
import { loadWellhub, tenantForGym } from "./store";

/**
 * Receives Wellhub's booking and check-in webhooks (the URL we register with Wellhub):
 *   https://us-central1-<project>.cloudfunctions.net/wellhubWebhook
 *
 * - Rejects anything not signed with WELLHUB_WEBHOOK_SECRET (while it's `mock`, every
 *   request is rejected — use the "simular" button in Admin → Configuración instead).
 * - Routes by gym id to the studio that linked it.
 * - Booking requests are answered inside this request: Wellhub auto-rejects after 15 min.
 * - 2xx = handled or deliberately ignored; 5xx = let Wellhub retry.
 */
export const wellhubWebhook = onRequest(
  // Once real studios are connected, consider minInstances: 1 so a cold start never eats
  // into Wellhub's answer window (it costs a few dollars a month idle).
  { secrets: WELLHUB_SECRETS, timeoutSeconds: 60, minInstances: 0 },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("method not allowed");
      return;
    }

    const secret = WELLHUB_WEBHOOK_SECRET.value();
    if (isMockToken(secret)) {
      res.status(503).send("wellhub webhook not configured");
      return;
    }
    const signature = WELLHUB_SIGNATURE_HEADERS.map((h) => req.get(h)).find(Boolean);
    if (!verifySignature(req.rawBody, signature, secret)) {
      logger.warn("[wellhub] bad signature");
      res.status(401).send("invalid signature");
      return;
    }

    const parsed = parseWellhubEvent(req.body);
    if (!parsed.ok) {
      logger.info("[wellhub] ignored event", { reason: parsed.reason });
      res.status(200).json({ ignored: parsed.reason });
      return;
    }
    const { event } = parsed;

    const tenantId = await tenantForGym(event.gymId);
    const integration = tenantId ? await loadWellhub(tenantId) : null;
    // A link still in mock hasn't been verified by the platform team: real events don't reach it.
    if (!tenantId || !integration || integration.env === "mock") {
      logger.warn("[wellhub] event for an unlinked gym", { gymId: event.gymId, type: event.type });
      res.status(200).json({ ignored: "gym not linked" });
      return;
    }

    try {
      const handled = await handleWellhubEvent(tenantId, integration, event);
      res.status(200).json(handled);
    } catch {
      res.status(500).json({ error: "temporary failure" });
    }
  },
);
