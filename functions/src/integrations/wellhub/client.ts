import { logger } from "firebase-functions/v2";

import { WELLHUB_BASE_URLS, isMockToken, type WellhubEnv } from "./config";

/**
 * Thin client for Wellhub's partner APIs. In `mock` (no real token yet, or the studio is
 * linked in mock mode) every call is logged and answered locally, so the whole flow can be
 * exercised before Wellhub hands over credentials.
 *
 * PROVISIONAL: every path and body here must be checked against Wellhub's partner docs.
 */

export interface WellhubClass {
  /** Our schedule id, sent as the class's reference so booking webhooks point back to it. */
  reference: string;
  name: string;
  description: string;
  startsAt: string;
  lengthMinutes: number;
  totalCapacity: number;
  availableSpots: number;
  instructor?: string;
  room?: string;
}

export class WellhubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class WellhubClient {
  readonly mock: boolean;

  constructor(
    private readonly token: string | undefined,
    private readonly env: WellhubEnv,
    private readonly gymId: string,
  ) {
    this.mock = env === "mock" || isMockToken(token);
  }

  private async call<T>(api: "booking" | "access", method: string, path: string, body?: unknown): Promise<T> {
    if (this.mock) {
      logger.info("[wellhub:mock]", { method, api, path, gymId: this.gymId, body });
      return { mock: true, id: `mock_${Date.now().toString(36)}` } as T;
    }
    const base = WELLHUB_BASE_URLS[this.env as Exclude<WellhubEnv, "mock">][api];
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new WellhubError(`Wellhub ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`, res.status);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  // ── Booking API: the class inventory Wellhub members can book ──

  /** Creates or updates the class; returns Wellhub's id for it. PROVISIONAL path/body. */
  async upsertClass(existingId: string | null, cls: WellhubClass): Promise<string> {
    const body = {
      reference: cls.reference,
      name: cls.name,
      description: cls.description,
      occur_date: cls.startsAt,
      length_in_minutes: cls.lengthMinutes,
      total_capacity: cls.totalCapacity,
      total_booked: cls.totalCapacity - cls.availableSpots,
      instructors: cls.instructor ? [{ name: cls.instructor }] : [],
      room: cls.room,
    };
    if (existingId) {
      await this.call("booking", "PUT", `/gyms/${this.gymId}/slots/${existingId}`, body);
      return existingId;
    }
    const created = await this.call<{ id?: string | number; slot_id?: string | number }>(
      "booking",
      "POST",
      `/gyms/${this.gymId}/slots`,
      body,
    );
    const id = created.id ?? created.slot_id;
    if (id === undefined) throw new WellhubError("Wellhub no devolvió el id de la clase.", 502);
    return String(id);
  }

  async deleteClass(externalId: string): Promise<void> {
    await this.call("booking", "DELETE", `/gyms/${this.gymId}/slots/${externalId}`);
  }

  /** Answer to a booking request (must happen within 15 minutes). PROVISIONAL path/body. */
  async answerBooking(externalBookingId: string, accepted: boolean, reason?: string): Promise<void> {
    await this.call("booking", "PATCH", `/gyms/${this.gymId}/bookings/${externalBookingId}`, {
      status: accepted ? "RESERVED" : "REJECTED",
      ...(reason ? { reason } : {}),
    });
  }

  /** The studio canceled a Wellhub member's booking (e.g. from the panel). */
  async cancelBooking(externalBookingId: string, reason: string): Promise<void> {
    await this.call("booking", "PATCH", `/gyms/${this.gymId}/bookings/${externalBookingId}`, {
      status: "CANCELED",
      reason,
    });
  }

  // ── Access Control API: confirm the member actually came in ──

  /** Validates a member's check-in (within 20 minutes or Wellhub doesn't pay it). PROVISIONAL. */
  async validateCheckIn(memberId: string): Promise<void> {
    await this.call("access", "POST", `/validate`, { gympass_id: memberId, gym_id: this.gymId });
  }
}
