import { onRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";

import { TOTALPASS_SECRETS } from "./config";
import { parseTotalpassWebhook } from "./format";
import { handleTotalpassEvent } from "./handleEvent";
import { loadLink, webhookRouteRef } from "./store";

/**
 * Receives TotalPass' booking (slot) and check-in webhooks. Each sede is registered with
 * its own URL `…/totalpassWebhook?k=<random key>`: the key routes the event to the sede
 * and, since TotalPass doesn't sign webhooks, an unknown key is rejected outright.
 * Reservations must be answered within 5 minutes, so they're handled inside the request.
 */
export const totalpassWebhook = onRequest(
  { secrets: TOTALPASS_SECRETS, timeoutSeconds: 60, minInstances: 0 },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("method not allowed");
      return;
    }
    const key = typeof req.query.k === "string" ? req.query.k : "";
    const route = key ? ((await webhookRouteRef(key).get()).data() as { tenantId?: string; branchId?: string } | undefined) : undefined;
    if (!route?.tenantId || !route.branchId) {
      res.status(404).send("unknown webhook");
      return;
    }
    const link = await loadLink(route.tenantId, route.branchId);
    if (!link || link.env === "mock") {
      res.status(200).json({ ignored: "sede not connected" });
      return;
    }

    const parsed = parseTotalpassWebhook(req.body);
    if (!parsed.ok) {
      logger.info("[totalpass] ignored webhook", { reason: parsed.reason });
      res.status(200).json({ ignored: parsed.reason });
      return;
    }
    try {
      res.status(200).json(await handleTotalpassEvent(route.tenantId, route.branchId, link, parsed.event));
    } catch {
      res.status(500).json({ error: "temporary failure" });
    }
  },
);
