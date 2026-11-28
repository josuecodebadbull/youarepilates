import { logger } from "firebase-functions/v2";

import { TOKEN_TTL_MS, TOTALPASS_HOSTS, isTotalpassUrl, type TotalpassEnv } from "./config";

/**
 * Client for TotalPass' Booking and Check-in APIs (https://dev.totalpass.com).
 * Both APIs share the keys but authenticate separately, each returning a 24 h JWT.
 * In `mock` every call is logged and answered locally.
 */

export class TotalpassError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string = "",
  ) {
    super(message);
  }
}

export interface TokenCache {
  booking?: { token: string; at: number } | null;
  checkin?: { token: string; at: number } | null;
}

export interface TotalpassPlan {
  id: number;
  name: string;
  code: string;
}

export interface OccurrenceInput {
  title: string;
  responsible: string;
  duration: number;
  slots: number;
  planId: number;
  eventDate: string;
  startTime: string;
  description: string;
  externalReference: string;
}

export interface OccurrenceResult {
  occurrenceUuid: string;
  eventId: number | null;
}

type Api = "booking" | "checkin";

export class TotalpassClient {
  readonly mock: boolean;
  private tokens: TokenCache;
  /** Set when a token was renewed, so the caller can persist it. */
  tokensChanged = false;

  constructor(
    private readonly env: TotalpassEnv,
    private readonly partnerApiKey: string,
    private readonly placeApiKey: string,
    tokens: TokenCache = {},
  ) {
    this.mock = env === "mock";
    this.tokens = { ...tokens };
  }

  get tokenCache(): TokenCache {
    return this.tokens;
  }

  private host(api: Api): string {
    return TOTALPASS_HOSTS[this.env as Exclude<TotalpassEnv, "mock">][api];
  }

  private async raw(method: string, url: string, body?: unknown, token?: string): Promise<{ status: number; text: string }> {
    const first = await this.once(method, url, body, token);
    // TotalPass's gateway sometimes answers 502/503/504 for a moment: try once more. Not for
    // creating an occurrence, where a retry could publish the class twice.
    const creates = method === "POST" && url.endsWith("/partner/event-occurrence");
    if (first.status < 502 || first.status > 504 || creates) return first;
    await new Promise((r) => setTimeout(r, 1500));
    return this.once(method, url, body, token);
  }

  private async once(method: string, url: string, body?: unknown, token?: string): Promise<{ status: number; text: string }> {
    const res = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    return { status: res.status, text: await res.text() };
  }

  /** POST /partner/auth on the given API. Returns the JWT (and the place name, when sent). */
  async authenticate(api: Api): Promise<{ token: string; placeName: string | null }> {
    if (this.mock) {
      const token = `mock-${api}-token`;
      this.tokens[api] = { token, at: Date.now() };
      this.tokensChanged = true;
      return { token, placeName: "Sede de prueba TotalPass" };
    }
    const { status, text } = await this.raw("POST", `${this.host(api)}/partner/auth`, {
      place_api_key: this.placeApiKey,
      partner_api_key: this.partnerApiKey,
    });
    if (status === 401) throw new TotalpassError("TotalPass no reconoce esa clave de la sede (place_api_key).", 401, text);
    if (status >= 300) throw new TotalpassError(`TotalPass auth ${api} → ${status}: ${text.slice(0, 200)}`, status, text);
    const data = JSON.parse(text) as { token?: string; place?: { name?: string } };
    if (!data.token) throw new TotalpassError("TotalPass no devolvió el token.", 502, text);
    this.tokens[api] = { token: data.token, at: Date.now() };
    this.tokensChanged = true;
    return { token: data.token, placeName: data.place?.name ?? null };
  }

  private async token(api: Api): Promise<string> {
    const cached = this.tokens[api];
    if (cached && Date.now() - cached.at < TOKEN_TTL_MS) return cached.token;
    return (await this.authenticate(api)).token;
  }

  /** Authenticated call; on 401 the token is renewed once. */
  private async call<T>(api: Api, method: string, path: string, body?: unknown): Promise<T> {
    if (this.mock) {
      logger.info("[totalpass:mock]", { api, method, path, body });
      return { mock: true } as T;
    }
    let res = await this.raw(method, `${this.host(api)}${path}`, body, await this.token(api));
    if (res.status === 401) {
      this.tokens[api] = null;
      res = await this.raw(method, `${this.host(api)}${path}`, body, await this.token(api));
    }
    if (res.status >= 300) {
      throw new TotalpassError(`TotalPass ${method} ${path} → ${res.status}: ${res.text.slice(0, 300)}`, res.status, res.text);
    }
    return (res.text ? JSON.parse(res.text) : {}) as T;
  }

  // ── Booking API ──

  async plans(): Promise<TotalpassPlan[]> {
    if (this.mock) return [{ id: 1, name: "Plan de prueba", code: "MOCK0001" }];
    const data = await this.call<{ Plans?: TotalpassPlan[]; plans?: TotalpassPlan[] }>("booking", "GET", "/partner/plans");
    return (data.Plans ?? data.plans ?? []).map((p) => ({ id: p.id, name: p.name, code: p.code }));
  }

  /** Reservations need our confirmation within 5 minutes (so a seat sold in LIBRE is never oversold). */
  async setSlotConfirmation(enabled: boolean): Promise<void> {
    await this.call("booking", "PUT", "/partner/places/update-configs", { hasSlotConfirmation: enabled });
  }

  async subscribeBookingWebhook(url: string): Promise<void> {
    await this.call("booking", "POST", "/partner/webhook/subscribe", { webhook_url: url });
  }

  async deleteBookingWebhook(): Promise<void> {
    await this.call("booking", "DELETE", "/partner/webhook");
  }

  async createOccurrence(input: OccurrenceInput): Promise<OccurrenceResult> {
    if (this.mock) {
      logger.info("[totalpass:mock] create occurrence", input);
      return { occurrenceUuid: `mock-occ-${input.externalReference}-${Date.now().toString(36)}`, eventId: null };
    }
    const data = await this.call<{ eventOccurrenceUuid?: string; eventId?: number }>(
      "booking",
      "POST",
      "/partner/event-occurrence",
      { ...input, timezone: "es-MX", status: "ACTIVE" },
    );
    if (!data.eventOccurrenceUuid) throw new TotalpassError("TotalPass no devolvió el id de la clase.", 502);
    return { occurrenceUuid: data.eventOccurrenceUuid, eventId: data.eventId ?? null };
  }

  async updateOccurrence(
    uuid: string,
    input: Pick<OccurrenceInput, "title" | "responsible" | "duration" | "description" | "externalReference">,
  ): Promise<void> {
    await this.call("booking", "PUT", `/partner/event-occurrence/${uuid}`, input);
  }

  async updateOccurrenceSlots(uuid: string, slots: number): Promise<void> {
    await this.call("booking", "PUT", `/partner/event-occurrence/${uuid}/slot`, { slots });
  }

  /** INACTIVE hides the class and deletes its TotalPass reservations (class canceled). */
  async setOccurrenceStatus(uuid: string, status: "ACTIVE" | "INACTIVE" | "HIDDEN"): Promise<void> {
    await this.call("booking", "POST", "/partner/event-occurrence/status", {
      occurrencesToUpdate: [{ occurrenceUuid: uuid, status }],
    });
  }

  /** The reservation as TotalPass has it (we never trust an unsigned webhook on its own). */
  async getSlot(slotId: string): Promise<Record<string, unknown> | null> {
    if (this.mock) return { _id: slotId, status: "active" };
    const data = await this.call<unknown>("booking", "GET", `/partner/slot?id=${encodeURIComponent(slotId)}`);
    const list = Array.isArray(data) ? data : [data];
    return (list.find((s) => s && typeof s === "object") as Record<string, unknown> | undefined) ?? null;
  }

  async confirmSlot(slotId: string, accepted: boolean, reason?: string): Promise<void> {
    await this.call("booking", "PUT", `/partner/slot/confirmSlot/${encodeURIComponent(slotId)}`, {
      state: accepted ? "confirmed" : "denied",
      ...(accepted ? {} : { reason: reason ?? "reason_not_provided" }),
    });
  }

  /** The studio canceled a TotalPass member's booking. */
  async cancelSlot(slotId: string): Promise<void> {
    try {
      await this.call("booking", "DELETE", `/partner/slot/${encodeURIComponent(slotId)}`);
    } catch (err) {
      if (err instanceof TotalpassError && (err.status === 400 || err.status === 404)) return; // already gone
      throw err;
    }
  }

  // ── Check-in API ──

  async createCheckinWebhook(url: string): Promise<void> {
    try {
      await this.call("checkin", "POST", "/partner/webhook/create", { webhook_url: url, webhook_type: "CHECKIN" });
    } catch (err) {
      // Already registered for this sede: point it at our URL instead.
      if (err instanceof TotalpassError && err.status < 500) {
        await this.call("checkin", "PUT", "/partner/webhook/update", { webhook_url: url, webhook_type: "CHECKIN" });
        return;
      }
      throw err;
    }
  }

  async deleteCheckinWebhook(): Promise<void> {
    await this.call("checkin", "DELETE", "/partner/webhook/delete/CHECKIN");
  }

  /**
   * Validates a check-in by POSTing to the `endpoint` TotalPass sent. 422 means it was
   * already validated by the front desk (or expired): not an error for us.
   */
  async validateCheckIn(endpoint: string): Promise<"validated" | "already_validated_or_expired"> {
    if (!isTotalpassUrl(endpoint)) throw new TotalpassError("El enlace de validación no es de TotalPass.", 400);
    if (this.mock) {
      logger.info("[totalpass:mock] validate check-in", { endpoint });
      return "validated";
    }
    const { status, text } = await this.raw("POST", endpoint);
    if (status === 422) return "already_validated_or_expired";
    if (status >= 300) throw new TotalpassError(`TotalPass check-in → ${status}: ${text.slice(0, 200)}`, status, text);
    return "validated";
  }
}
