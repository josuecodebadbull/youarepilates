// Subscription date rules (the studio's payment to the platform). The web app and the
// functions each keep a copy; both must behave the same.
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import * as web from "../src/lib/billingRules.ts";

const server = createRequire(import.meta.url)("../functions/lib/platform/billingRules.js");

for (const [name, rules] of [["web", web], ["server", server]]) {
  test(`${name}: a month later keeps the day, and the 31st becomes the month's last day`, () => {
    assert.equal(rules.addMonths("2026-10-02", 1), "2026-11-02");
    assert.equal(rules.addMonths("2026-01-31", 1), "2026-02-28");
    assert.equal(rules.addMonths("2026-11-15", 3), "2027-02-15");
    assert.equal(rules.addMonths("2028-01-31", 1), "2028-02-29");
  });

  test(`${name}: today is a Mexico City day, not UTC`, () => {
    // 03:00 UTC on Oct 3 is still 21:00 of Oct 2 in CDMX.
    assert.equal(rules.todayKey(Date.UTC(2026, 9, 3, 3, 0)), "2026-10-02");
    assert.equal(rules.todayKey(Date.UTC(2026, 9, 3, 6, 0)), "2026-10-03");
  });

  test(`${name}: state — al corriente, por vencer, vencido, sin fecha`, () => {
    const today = "2026-10-02";
    assert.deepEqual(rules.billingState(null, today), { state: "none", days: 0 });
    assert.deepEqual(rules.billingState("2026-10-20", today), { state: "ok", days: 18 });
    assert.deepEqual(rules.billingState("2026-10-07", today), { state: "due_soon", days: 5 });
    assert.deepEqual(rules.billingState("2026-10-02", today), { state: "due_soon", days: 0 });
    assert.deepEqual(rules.billingState("2026-10-01", today), { state: "overdue", days: 1 });
  });

  test(`${name}: paying extends the current period; paying late doesn't move the billing day`, () => {
    const today = "2026-10-02";
    assert.equal(rules.nextPaidUntil("2026-10-15", 1, today), "2026-11-15"); // early
    assert.equal(rules.nextPaidUntil("2026-09-25", 1, today), "2026-10-25"); // a week late
    assert.equal(rules.nextPaidUntil("2026-10-15", 3, today), "2027-01-15"); // several months
  });

  test(`${name}: first payment, or back after more than a month, starts from today`, () => {
    const today = "2026-10-02";
    assert.equal(rules.nextPaidUntil(null, 1, today), "2026-11-02");
    assert.equal(rules.nextPaidUntil("2026-06-10", 1, today), "2026-11-02");
  });

  test(`${name}: only real YYYY-MM-DD days are accepted`, () => {
    assert.equal(rules.isDayKey("2026-10-02"), true);
    assert.equal(rules.isDayKey("2026-13-40"), false);
    assert.equal(rules.isDayKey("02/10/2026"), false);
    assert.equal(rules.isDayKey(null), false);
  });
}
