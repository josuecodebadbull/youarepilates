// When the studio cancels, the credit comes back and there is time to use it.
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { studioRefundUpdate } = require("../functions/lib/bookings/studioRefund.js");
const { Timestamp } = require("../functions/node_modules/firebase-admin/lib/firestore/index.js");

const ts = (iso) => Timestamp.fromDate(new Date(iso));
const now = ts("2026-11-10T10:00:00-06:00");
const WEEK_LATER = new Date("2026-11-17T23:59:59.999-06:00").getTime();

test("paquete vencido o por vencer: devuelve el crédito y da 7 días", () => {
  for (const expires of ["2026-11-05T10:00:00-06:00", "2026-11-12T10:00:00-06:00"]) {
    const r = studioRefundUpdate({ remainingCredits: 0, expiresAt: ts(expires) }, 1, now);
    assert.equal(r.remainingCredits, 1);
    assert.equal(r.status, "active");
    assert.equal(r.expiresAt.toMillis(), WEEK_LATER);
  }
});

test("paquete con vigencia de sobra: devuelve el crédito sin mover la fecha", () => {
  const r = studioRefundUpdate({ remainingCredits: 2, expiresAt: ts("2026-12-10T10:00:00-06:00") }, 2, now);
  assert.equal(r.remainingCredits, 4);
  assert.equal("expiresAt" in r, false);
});
