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
    // Every call is logged (shape only, never the member's personal data) so we can see
    // exactly what TotalPass sends, including the ones we ignore.
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const slot = body.slot && typeof body.slot === "object" ? (body.slot as Record<string, unknown>) : {};
    const trace = {
      method: req.method,
      hasKey: typeof req.query.k === "string" && req.query.k.length > 0,
      contentType: req.get("content-type") ?? null,
      bodyKeys: Object.keys(body),
      type: typeof body.type === "string" ? body.type : null,
      slotKeys: Object.keys(slot),
      slotStatus: typeof slot.status === "string" ? slot.status : null,
      userAgent: req.get("user-agent") ?? null,
    };
    logger.info("[totalpass] webhook received", trace);

    if (req.method !== "POST") {
      res.status(405).send("method not allowed");
      return;
    }
    const key = typeof req.query.k === "string" ? req.query.k : "";
    const route = key ? ((await webhookRouteRef(key).get()).data() as { tenantId?: string; branchId?: string } | undefined) : undefined;
    if (!route?.tenantId || !route.branchId) {
      logger.warn("[totalpass] webhook with unknown key", { hasKey: trace.hasKey });
      res.status(404).send("unknown webhook");
      return;
    }
    const link = await loadLink(route.tenantId, route.branchId);
    if (!link || link.env === "mock") {
      logger.warn("[totalpass] webhook for a sede not connected", { tenantId: route.tenantId, branchId: route.branchId });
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
      const handled = await handleTotalpassEvent(route.tenantId, route.branchId, link, parsed.event);
      logger.info("[totalpass] webhook handled", {
        tenantId: route.tenantId,
        branchId: route.branchId,
        type: parsed.event.type,
        result: handled.result,
        duplicate: handled.duplicate ?? false,
      });
      res.status(200).json(handled);
    } catch {
      res.status(500).json({ error: "temporary failure" });
    }
  },
);
