/**
 * Turns Wellhub webhook payloads into the few events the studio cares about. Pure, so
 * it's unit-tested (tests/wellhub.test.mjs).
 *
 * PROVISIONAL: event names and field paths follow Wellhub's public overview; when the
 * partner docs arrive, adjust `EVENT_TYPES` and the `pick(...)` paths below — nothing
 * else in the integration reads raw payloads.
 */

export type WellhubEvent =
  | {
      type: "booking_requested";
      eventId: string;
      gymId: string;
      externalBookingId: string;
      /** Our schedule id: we send it to Wellhub as the class's external reference. */
      scheduleId: string;
      member: WellhubMember;
    }
  | { type: "booking_canceled"; eventId: string; gymId: string; externalBookingId: string; member: WellhubMember }
  | { type: "checkin"; eventId: string; gymId: string; externalBookingId?: string; member: WellhubMember };

export interface WellhubMember {
  userId: string;
  name?: string;
  email?: string;
  phone?: string;
}

export type ParseResult = { ok: true; event: WellhubEvent } | { ok: false; reason: string };

const EVENT_TYPES: Record<string, WellhubEvent["type"]> = {
  "booking-requested": "booking_requested",
  booking_requested: "booking_requested",
  "booking-canceled": "booking_canceled",
  "booking-cancelled": "booking_canceled",
  booking_canceled: "booking_canceled",
  "booking-late-canceled": "booking_canceled",
  checkin: "checkin",
  "check-in": "checkin",
  "checkin-booking-occurred": "checkin",
};

function pick(source: unknown, ...paths: string[]): string | undefined {
  for (const path of paths) {
    let value: unknown = source;
    for (const key of path.split(".")) {
      value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
    }
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

export function parseWellhubEvent(payload: unknown): ParseResult {
  if (!payload || typeof payload !== "object") return { ok: false, reason: "empty payload" };
  const rawType = pick(payload, "event_type", "type", "event")?.toLowerCase();
  const type = rawType ? EVENT_TYPES[rawType] : undefined;
  if (!type) return { ok: false, reason: `unsupported event: ${rawType ?? "none"}` };

  const data = (payload as Record<string, unknown>).event_data ?? (payload as Record<string, unknown>).data ?? payload;
  const gymId = pick(data, "gym.id", "gym_id", "slot.gym_id") ?? pick(payload, "gym_id");
  const userId = pick(data, "user.unique_token", "user.gympass_id", "user.id", "gympass_id", "user_id");
  if (!gymId) return { ok: false, reason: "missing gym id" };
  if (!userId) return { ok: false, reason: "missing member id" };

  const member: WellhubMember = {
    userId,
    name: pick(data, "user.name", "user.full_name"),
    email: pick(data, "user.email"),
    phone: pick(data, "user.phone", "user.phone_number"),
  };
  const externalBookingId = pick(data, "slot.booking_number", "booking.booking_number", "booking_number", "booking.id");
  const eventId =
    pick(payload, "event_id", "id") ?? `${type}:${gymId}:${externalBookingId ?? userId}:${pick(data, "timestamp") ?? ""}`;

  if (type === "checkin") return { ok: true, event: { type, eventId, gymId, externalBookingId, member } };
  if (!externalBookingId) return { ok: false, reason: "missing booking number" };
  if (type === "booking_canceled") return { ok: true, event: { type, eventId, gymId, externalBookingId, member } };

  const scheduleId = pick(data, "slot.reference", "slot.class_reference", "class.reference", "class_reference");
  if (!scheduleId) return { ok: false, reason: "missing class reference" };
  return { ok: true, event: { type, eventId, gymId, externalBookingId, scheduleId, member } };
}
