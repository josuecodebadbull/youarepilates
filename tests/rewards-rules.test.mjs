// What the student app SHOWS (src/lib/rewardsRules.ts): the discount in Precios and the
// goal/club in Premios must match what the server will actually apply.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  flowDiscountFor,
  passRewardsEligible,
  previewRenewal,
  studentRewardsModel,
} from "../src/lib/rewardsRules.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

const SETTINGS = {
  ritmo: { enabled: true, name: "Reto Ritmo", bonusCredits: 1, goalDaysByPackage: {} },
  flow: { enabled: true, name: "Flow", discountPct: 5, noticeDays: 5 },
  club: { enabled: true, name: "Club", cycles: 3, reward: "Calcetas", unitCost: 45 },
};
const PACK4 = { id: "pack4", creditAmount: 4, price: 899, validityDays: 30 };
const PACK8 = { id: "pack8", creditAmount: 8, price: 1599, validityDays: 45 };
const PACK12 = { id: "pack12", creditAmount: 12, price: 2099, validityDays: 60 };
const CLASE = { id: "clase", creditAmount: 1, price: 250, validityDays: 30 };

function pass({ pkg = PACK8, daysAgo = 10, remaining = 0, pricePaid, ...extra }) {
  const created = NOW - daysAgo * DAY;
  return {
    id: Math.random().toString(36).slice(2),
    studentId: "s1",
    packageId: pkg.id,
    initialCredits: pkg.creditAmount,
    remainingCredits: remaining,
    expiresAt: ts(created + pkg.validityDays * DAY),
    createdAt: ts(created),
    status: remaining > 0 ? "active" : "depleted",
    pricePaid: pricePaid ?? pkg.price,
    ...extra,
  };
}

const preview = (passes, pkg, settings = SETTINGS) => previewRenewal(settings, passes, pkg, NOW);

test("caso Amelia: con solo una clase de cortesía no ve 5% en ningún paquete", () => {
  const passes = [pass({ pkg: CLASE, daysAgo: 1, remaining: 0, pricePaid: 0 })];
  for (const pkg of [PACK4, PACK8, CLASE]) assert.equal(preview(passes, pkg).discount, 0, pkg.id);
});

test("con un paquete vigente sí ve el 5%, pero no en las clases sueltas", () => {
  const passes = [pass({ pkg: PACK8, daysAgo: 10, remaining: 3 })];
  assert.equal(preview(passes, PACK8).discount, 80);
  assert.equal(preview(passes, PACK4).discount, 45);
  assert.equal(preview(passes, CLASE).discount, 0);
});

test("con el paquete vencido no ve descuento", () => {
  assert.equal(preview([pass({ pkg: PACK4, daysAgo: 40 })], PACK8).discount, 0);
});

test("Premios: una clase de cortesía no muestra reto ni club", () => {
  const m = studentRewardsModel(SETTINGS, [pass({ pkg: CLASE, daysAgo: 1, remaining: 1, pricePaid: 0 })].filter(passRewardsEligible), NOW);
  assert.equal(m.pass, null);
});

test("Premios: un paquete normal sí muestra el reto", () => {
  const m = studentRewardsModel(SETTINGS, [pass({ pkg: PACK8, daysAgo: 5, remaining: 5 })], NOW);
  assert.equal(m.tracksRitmo, true);
  assert.equal(m.used, 3);
  assert.equal(m.goal, 25);
});

// ── Configuración por campaña (la de Brenda) ──

const BRENDA = {
  ritmo: { ...SETTINGS.ritmo, goalMode: "expiry", packageIds: ["pack4", "pack8"] },
  flow: { ...SETTINGS.flow, discountType: "amount", amountByPackage: { pack4: 40, pack8: 60 }, packageIds: ["pack4", "pack8"] },
  club: { ...SETTINGS.club, packageIds: ["pack4", "pack8", "pack12"] },
};

test("la alumna ve $40 y $60 en los packs de 4 y 8, y nada en el de 12", () => {
  const passes = [pass({ pkg: PACK8, daysAgo: 10, remaining: 3 })];
  assert.equal(preview(passes, PACK4, BRENDA).discount, 40);
  assert.equal(preview(passes, PACK8, BRENDA).discount, 60);
  assert.equal(preview(passes, PACK12, BRENDA).discount, 0);
  assert.equal(preview(passes, PACK12, BRENDA).nextClubCycle, 2);
  assert.equal(flowDiscountFor(BRENDA, PACK12), 0);
});

test("Premios: un Pack 12 no muestra reto; uno de 8 tiene toda la vigencia", () => {
  const twelve = studentRewardsModel(BRENDA, [pass({ pkg: PACK12, daysAgo: 5, remaining: 9 })], NOW);
  assert.equal(twelve.tracksRitmo, false);
  const eight = studentRewardsModel(BRENDA, [pass({ pkg: PACK8, daysAgo: 5, remaining: 5 })], NOW);
  assert.equal(eight.tracksRitmo, true);
  assert.equal(eight.goal, 45);
});

test("caso SAC-NICTE: con su Pack 12 ya no ve descuento al renovar el mismo paquete", () => {
  const old12 = [pass({ pkg: PACK12, daysAgo: 3, remaining: 9 })];
  assert.equal(preview(old12, PACK12, BRENDA).discount, 0);
  assert.equal(preview(old12, PACK8, BRENDA).discount, 60);
});
