// TotalPass: payload formats and webhook parsing (pure parts of functions/src/integrations/totalpass).
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { tpDate, tpTime, totalpassSeats, parseTotalpassWebhook, isCanceledStatus } = require(
  "../functions/lib/integrations/totalpass/format.js",
);
const { isTotalpassUrl, isMockKey } = require("../functions/lib/integrations/totalpass/config.js");

test("dates go out as Mexico City wall clock", () => {
  // 2026-11-20 01:30 UTC = 2026-11-19 19:30 in CDMX (UTC-6, no DST).
  const d = new Date("2026-11-20T01:30:00Z");
  assert.equal(tpDate(d), "2026-11-19");
  assert.equal(tpTime(d), "07:30 PM");
  assert.equal(tpTime(new Date("2026-11-19T15:05:00Z")), "09:05 AM");
  assert.equal(tpTime(new Date("2026-11-19T18:00:00Z")), "12:00 PM");
});

test("seats: free seats, capped per class, never below TotalPass' own reservations", () => {
  assert.equal(totalpassSeats({ capacity: 10, bookedCount: 4, partnerBooked: 0, maxPerClass: null }), 6);
  assert.equal(totalpassSeats({ capacity: 10, bookedCount: 4, partnerBooked: 1, maxPerClass: 2 }), 2);
  assert.equal(totalpassSeats({ capacity: 10, bookedCount: 10, partnerBooked: 2, maxPerClass: 2 }), 2);
  assert.equal(totalpassSeats({ capacity: 10, bookedCount: 10, partnerBooked: 0, maxPerClass: 3 }), 0);
  assert.equal(totalpassSeats({ capacity: 10, bookedCount: 5, partnerBooked: 3, maxPerClass: 2 }), 3);
});

test("only TotalPass' own https hosts are ever POSTed to", () => {
  assert.equal(isTotalpassUrl("https://admin.staging.totalpass.com/api/v1/webhook_confirmations/abc"), true);
  assert.equal(isTotalpassUrl("https://totalpass.com/x"), true);
  assert.equal(isTotalpassUrl("http://admin.totalpass.com/x"), false);
  assert.equal(isTotalpassUrl("https://totalpass.com.evil.io/x"), false);
  assert.equal(isTotalpassUrl("https://eviltotalpass.com/x"), false);
  assert.equal(isTotalpassUrl("not a url"), false);
  assert.equal(isMockKey("mock"), true);
  assert.equal(isMockKey(""), true);
  assert.equal(isMockKey("0c31a687-4056"), false);
});

test("check-in webhook (documented payload)", () => {
  const parsed = parseTotalpassWebhook({
    type: "CHECK_IN_CREATED",
    endpoint: "https://admin.staging.totalpass.com/api/v1/webhook_confirmations/TXIefq1R0==",
    check_in: { started_at: "2024-08-07T17:54:16.271-03:00", plan_code: "59TADO9F", expires_at: "2024-08-07T19:24:16.271-03:00" },
    place: { place: "5e70", name: "Batatinha", code: "59TADO9F" },
    user: { name: "Cleveland Wolf", email: "c@w.com", phone: "6399907-8947", document_number: "668", document_type: "cpf", code: "EQ2B3FBK" },
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.event, {
    type: "checkin",
    eventId: "checkin:TXIefq1R0==",
    endpoint: "https://admin.staging.totalpass.com/api/v1/webhook_confirmations/TXIefq1R0==",
    expiresAt: "2024-08-07T19:24:16.271-03:00",
    member: { userId: "EQ2B3FBK", name: "Cleveland Wolf", email: "c@w.com", phone: "6399907-8947" },
  });
});

test("booking (slot) webhook (documented payload)", () => {
  const parsed = parseTotalpassWebhook({
    event: { id: "40dc2acc-f418", title: "Yoga" },
    place: { place: "9c83", name: "TUDO JEANS" },
    user: { name: "Pedro Santos", email: "p@s.com", phone: "(11) 98222-4623", code: "S2MXBABC" },
    slot: {
      id: "677fc3d1",
      status: "active",
      date: "2025-01-10T20:30:00.000Z",
      seat: null,
      confirmation_url: "https://booking-api.totalpass.com/partner/slot/confirmSlot/677fc3d1",
    },
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.event.type, "slot");
  assert.equal(parsed.event.slotId, "677fc3d1");
  assert.equal(parsed.event.status, "active");
  assert.equal(parsed.event.occurrenceId, "40dc2acc-f418");
  assert.equal(parsed.event.member.userId, "S2MXBABC");
  assert.equal(parsed.event.eventId, "slot:677fc3d1:active");

  const canceled = parseTotalpassWebhook({ user: { code: "X" }, slot: { id: "1", status: "CANCELED" } });
  assert.equal(canceled.ok && canceled.event.status, "canceled");
  assert.equal(isCanceledStatus("canceled"), true);
  assert.equal(isCanceledStatus("active"), false);
});

test("rejects what we can't act on", () => {
  assert.equal(parseTotalpassWebhook(null).ok, false);
  assert.equal(parseTotalpassWebhook({ type: "CHECK_IN_CREATED", user: { code: "A" } }).ok, false);
  assert.equal(parseTotalpassWebhook({ slot: { id: "1" } }).ok, false);
  assert.equal(parseTotalpassWebhook({ hello: "world" }).ok, false);
});
