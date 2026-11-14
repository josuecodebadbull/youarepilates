/**
 * Pure helpers for TotalPass payloads (unit-tested in tests/totalpass.test.mjs).
 * Dates go to TotalPass as Mexico City wall-clock values ('YYYY-MM-DD', 'hh:mm AM').
 */

const TZ = "America/Mexico_City";

function parts(date: Date): Record<string, string> {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
}

/** 'YYYY-MM-DD' in Mexico City. */
export function tpDate(date: Date): string {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 'hh:mm AM' in Mexico City. */
export function tpTime(date: Date): string {
  const p = parts(date);
  return `${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()}`;
}

/** Seats TotalPass may sell for one class: what's free, capped by the studio's per-class limit. */
export function totalpassSeats(input: {
  capacity: number;
  bookedCount: number;
  /** Seats already held by TotalPass members in this class. */
  partnerBooked: number;
  maxPerClass: number | null | undefined;
}): number {
  const free = Math.max(0, input.capacity - input.bookedCount);
  const room = typeof input.maxPerClass === "number" ? Math.max(0, input.maxPerClass - input.partnerBooked) : free;
  // TotalPass counts its own reservations inside `slots`, and it can't drop below them.
  return input.partnerBooked + Math.min(free, room);
}

// ── Webhooks ──

export interface TotalpassMember {
  userId: string;
  name?: string;
  email?: string;
  phone?: string;
}

export type TotalpassEvent =
  | {
      type: "slot";
      eventId: string;
      slotId: string;
      status: string;
      /** When the class starts (ISO), as TotalPass has it. */
      date: string | null;
      /** TotalPass' id for the class occurrence (to match our schedule). */
      occurrenceId: string | null;
      confirmationUrl: string | null;
      member: TotalpassMember;
    }
  | {
      type: "checkin";
      eventId: string;
      endpoint: string;
      expiresAt: string | null;
      member: TotalpassMember;
    };

function str(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function member(user: Record<string, unknown>): TotalpassMember | null {
  const userId = str(user.code) ?? str(user.id) ?? str(user.document_number);
  if (!userId) return null;
  return { userId, name: str(user.name), email: str(user.email), phone: str(user.phone) };
}

export type ParseResult = { ok: true; event: TotalpassEvent } | { ok: false; reason: string };

/**
 * Two payloads arrive at the same URL:
 *  - check-in: `{ type: "CHECK_IN_CREATED", endpoint, check_in, place, user }`
 *  - booking slot: `{ event, place, user, slot: { id, status, date, seat, confirmation_url } }`
 */
export function parseTotalpassWebhook(payload: unknown): ParseResult {
  const body = obj(payload);
  const user = member(obj(body.user));

  if (str(body.type)?.toUpperCase() === "CHECK_IN_CREATED") {
    const endpoint = str(body.endpoint);
    if (!endpoint) return { ok: false, reason: "check-in without endpoint" };
    if (!user) return { ok: false, reason: "check-in without user" };
    const checkIn = obj(body.check_in);
    return {
      ok: true,
      event: {
        type: "checkin",
        eventId: `checkin:${endpoint.split("/").pop()}`,
        endpoint,
        expiresAt: str(checkIn.expires_at) ?? null,
        member: user,
      },
    };
  }

  const slot = obj(body.slot);
  const slotId = str(slot.id) ?? str(slot._id);
  if (slotId) {
    if (!user) return { ok: false, reason: "slot without user" };
    const status = (str(slot.status) ?? "active").toLowerCase();
    const event = obj(body.event);
    return {
      ok: true,
      event: {
        type: "slot",
        eventId: `slot:${slotId}:${status}`,
        slotId,
        status,
        date: str(slot.date) ?? null,
        occurrenceId: str(event.id) ?? null,
        confirmationUrl: str(slot.confirmation_url) ?? null,
        member: user,
      },
    };
  }
  return { ok: false, reason: `unsupported payload: ${Object.keys(body).join(",") || "empty"}` };
}

/** Slot statuses that mean the member's seat is gone. */
export function isCanceledStatus(status: string): boolean {
  return ["canceled", "cancelled", "denied", "removed", "inactive"].includes(status);
}
