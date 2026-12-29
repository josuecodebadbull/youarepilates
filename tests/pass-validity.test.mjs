// A package only pays for classes up to its expiry date, even when booking ahead.
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { passCoversClass } = require("../functions/lib/bookings/passValidity.js");
const { Timestamp } = require("../functions/node_modules/firebase-admin/lib/firestore/index.js");

const ts = (iso) => Timestamp.fromDate(new Date(iso));
const now = ts("2026-11-01T10:00:00-06:00");
const pass = (expires, remainingCredits = 5) => ({ remainingCredits, expiresAt: ts(expires) });

test("clase antes del vencimiento: se puede", () => {
  assert.equal(passCoversClass(pass("2026-11-10T15:00:00-06:00"), 1, ts("2026-11-09T19:00:00-06:00"), now), true);
});

test("clase el mismo día del vencimiento, aunque sea más tarde: se puede", () => {
  assert.equal(passCoversClass(pass("2026-11-10T15:00:00-06:00"), 1, ts("2026-11-10T20:00:00-06:00"), now), true);
});

test("clase al día siguiente del vencimiento: no se puede", () => {
  assert.equal(passCoversClass(pass("2026-11-10T15:00:00-06:00"), 1, ts("2026-11-11T07:00:00-06:00"), now), false);
  assert.equal(passCoversClass(pass("2026-11-10T23:59:59-06:00"), 1, ts("2026-11-11T00:00:00-06:00"), now), false);
});

test("paquete ya vencido o sin créditos suficientes: no se puede", () => {
  assert.equal(passCoversClass(pass("2026-10-31T15:00:00-06:00"), 1, ts("2026-10-30T10:00:00-06:00"), now), false);
  assert.equal(passCoversClass(pass("2026-11-10T15:00:00-06:00", 1), 2, ts("2026-11-09T19:00:00-06:00"), now), false);
});
