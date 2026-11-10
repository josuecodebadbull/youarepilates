// Wellhub webhook: signature check and payload parsing (pure parts of functions/src/integrations/wellhub).
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { signBody, verifySignature } = require("../functions/lib/integrations/wellhub/signature.js");
const { parseWellhubEvent } = require("../functions/lib/integrations/wellhub/events.js");
const { externalStudentId } = require("../functions/lib/integrations/externalBookings.js");

const SECRET = "test-secret";

test("signature: accepts the right HMAC (bare or sha256=) and rejects anything else", () => {
  const body = Buffer.from('{"event_type":"booking-requested"}');
  const sig = signBody(body, SECRET);
  assert.equal(verifySignature(body, sig, SECRET), true);
  assert.equal(verifySignature(body, `sha256=${sig.toUpperCase()}`, SECRET), true);
  assert.equal(verifySignature(Buffer.from('{"event_type":"x"}'), sig, SECRET), false);
  assert.equal(verifySignature(body, sig, "other-secret"), false);
  assert.equal(verifySignature(body, undefined, SECRET), false);
  assert.equal(verifySignature(body, "not-hex", SECRET), false);
  assert.equal(verifySignature(body, sig, ""), false);
});

const bookingPayload = {
  event_type: "booking-requested",
  event_data: {
    user: { unique_token: "wh-777", name: "Ana López", email: "ana@example.com" },
    slot: { gym_id: 4321, booking_number: "BK-1", reference: "sched_abc" },
    timestamp: 1767225600,
  },
};

test("events: booking request maps gym, member, booking number and our class reference", () => {
  const parsed = parseWellhubEvent(bookingPayload);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.event, {
    type: "booking_requested",
    eventId: "booking_requested:4321:BK-1:1767225600",
    gymId: "4321",
    externalBookingId: "BK-1",
    scheduleId: "sched_abc",
    member: { userId: "wh-777", name: "Ana López", email: "ana@example.com", phone: undefined },
  });
});

test("events: cancellation and check-in", () => {
  const cancel = parseWellhubEvent({ ...bookingPayload, event_type: "booking-canceled", event_id: "e-9" });
  assert.equal(cancel.ok && cancel.event.type, "booking_canceled");
  assert.equal(cancel.ok && cancel.event.eventId, "e-9");

  const checkin = parseWellhubEvent({
    event_type: "checkin",
    event_data: { user: { gympass_id: "wh-777" }, gym: { id: "4321" } },
  });
  assert.equal(checkin.ok, true);
  assert.equal(checkin.event.type, "checkin");
  assert.equal(checkin.event.externalBookingId, undefined);
});

test("events: rejects what we can't act on", () => {
  assert.equal(parseWellhubEvent(null).ok, false);
  assert.equal(parseWellhubEvent({ event_type: "something-else" }).ok, false);
  const noGym = structuredClone(bookingPayload);
  delete noGym.event_data.slot.gym_id;
  assert.equal(parseWellhubEvent(noGym).ok, false);
  const noRef = structuredClone(bookingPayload);
  delete noRef.event_data.slot.reference;
  assert.deepEqual(parseWellhubEvent(noRef), { ok: false, reason: "missing class reference" });
});

test("members get one stable, safe profile id per studio", () => {
  assert.equal(externalStudentId("t1", { provider: "wellhub", userId: "wh/7 7" }), "wellhub_t1_wh_7_7");
  assert.notEqual(
    externalStudentId("t1", { provider: "wellhub", userId: "x" }),
    externalStudentId("t2", { provider: "wellhub", userId: "x" }),
  );
});
