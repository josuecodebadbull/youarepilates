// Reward rules as the SERVER applies them when a package is sold (functions/src/rewards).
// Runs the real compiled code against an in-memory stand-in for Firestore — no network.
//   npm run test:rewards   (builds functions first)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const rewards = require("../functions/lib/rewards/rewards.js");
const { Timestamp } = require("../functions/node_modules/firebase-admin/lib/firestore/index.js");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

const SETTINGS = {
  ritmo: { enabled: true, name: "Reto Ritmo", bonusCredits: 1, goalDaysByPackage: {} },
  flow: { enabled: true, name: "Flow", discountPct: 5, noticeDays: 5 },
  club: { enabled: true, name: "Club", cycles: 3, reward: "Calcetas", unitCost: 45 },
};

const PACKS = {
  pack4: { id: "pack4", name: "Pack 4", creditAmount: 4, price: 899, validityDays: 30 },
  pack8: { id: "pack8", name: "Pack 8", creditAmount: 8, price: 1599, validityDays: 45 },
  pack12: { id: "pack12", name: "Pack 12", creditAmount: 12, price: 2099, validityDays: 60 },
  clase: { id: "clase", name: "Clase general", creditAmount: 1, price: 250, validityDays: 30 },
  prueba: { id: "prueba", name: "Clase prueba", creditAmount: 1, price: 99, validityDays: 30 },
};

/** A pass the student already has. */
function pass({ id, pkg = PACKS.pack8, daysAgo = 10, remaining = 0, pricePaid, ...extra }) {
  const created = NOW - daysAgo * DAY;
  return {
    id: id ?? `p${Math.random().toString(36).slice(2, 8)}`,
    studentId: "s1",
    packageId: pkg.id,
    initialCredits: pkg.creditAmount,
    remainingCredits: remaining,
    expiresAt: Timestamp.fromMillis(created + pkg.validityDays * DAY),
    createdAt: Timestamp.fromMillis(created),
    status: remaining > 0 ? "active" : "depleted",
    pricePaid: pricePaid ?? pkg.price,
    ...extra,
  };
}

/** Sells `pkg` to a student who already has `passes`; returns what the server did. */
async function sell({ passes = [], pkg, method = "transfer", settings = SETTINGS, at = NOW, amountOverride = null, tenant }) {
  const writes = [];
  let n = 0;
  const ref = (path) => ({ path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`) });
  const col = (path) => ({
    path,
    doc: (id) => ref(`${path}/${id ?? `new${++n}`}`),
    where: (_field, _op, value) => ({ query: true, path, value }),
  });
  const tenantRef = ref("tenants/t1");
  const tx = {
    get: async (target) => {
      if (target.query) {
        return {
          docs: passes
            .filter((p) => p.studentId === target.value)
            .map((p) => ({ id: p.id, ref: ref(`${target.path}/${p.id}`), data: () => p })),
        };
      }
      if (target.path.endsWith("settings/rewards")) return { exists: true, data: () => settings };
      if (target.path === "tenants/t1") return { exists: !!tenant, data: () => tenant };
      return { exists: false, data: () => undefined };
    },
    set: (r, data) => writes.push({ op: "set", path: r.path, data }),
    update: (r, data) => writes.push({ op: "update", path: r.path, data }),
  };
  const plan = await rewards.planPassCreation(tx, {
    tenantRef,
    studentId: "s1",
    packageId: pkg.id,
    packageName: pkg.name,
    credits: pkg.creditAmount,
    validityDays: pkg.validityDays,
    listPrice: pkg.price,
    method,
    source: "counter",
    branchId: null,
    purchaseIntentId: null,
    soldBy: "staff",
    purchasedAt: Timestamp.fromMillis(at),
    amountOverride,
    rewardsEligible: rewards.packageRewardsEligible(pkg),
  });
  const result = plan.apply();
  const newPass = writes.find((w) => w.op === "set" && w.path.includes("studentPasses")).data;
  const events = writes.filter((w) => w.path.includes("rewardEvents")).map((w) => w.data.kind);
  return { ...result, newPass, events, writes };
}

// ── Eligibility ──

test("paquetes de 1 clase no participan salvo que el dueño los active", () => {
  assert.equal(rewards.packageRewardsEligible(PACKS.clase), false);
  assert.equal(rewards.packageRewardsEligible(PACKS.pack4), true);
  assert.equal(rewards.packageRewardsEligible({ ...PACKS.clase, rewardsEligible: true }), true);
  assert.equal(rewards.packageRewardsEligible({ ...PACKS.pack8, rewardsEligible: false }), false);
});

test("un pase de cortesía ($0) o de 1 clase no cuenta", () => {
  assert.equal(rewards.passRewardsEligible(pass({ pkg: PACKS.pack8, pricePaid: 0 })), false);
  assert.equal(rewards.passRewardsEligible(pass({ pkg: PACKS.clase })), false);
  assert.equal(rewards.passRewardsEligible(pass({ pkg: PACKS.pack8 })), true);
});

// ── Flow ──

test("primera compra: sin descuento, club en 1", async () => {
  const r = await sell({ pkg: PACKS.pack8 });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.amount, 1599);
  assert.equal(r.clubCycle, 1);
});

test("renueva antes de que venza: 5% y club avanza", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 20, clubCycle: 1 })], pkg: PACKS.pack8 });
  assert.equal(r.flowDiscount, 80);
  assert.equal(r.amount, 1519);
  assert.equal(r.clubCycle, 2);
  assert.ok(r.events.includes("flow_discount"));
});

test("renueva cuando ya venció: sin descuento y el club vuelve a 1", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.pack4, daysAgo: 40, clubCycle: 2 })], pkg: PACKS.pack4 });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.clubCycle, 1);
  assert.ok(r.events.includes("club_reset"));
});

test("caso Amelia: solo tiene una clase de cortesía y compra un paquete → sin 5%", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.clase, daysAgo: 1, pricePaid: 0 })], pkg: PACKS.pack4 });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.amount, 899);
  assert.equal(r.clubCycle, 1);
});

test("solo tuvo una clase de prueba pagada y compra un paquete → sin 5%", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.prueba, daysAgo: 3 })], pkg: PACKS.pack8 });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.clubCycle, 1);
});

test("una clase suelta en medio no rompe ni avanza la racha", async () => {
  const r = await sell({
    passes: [pass({ pkg: PACKS.pack8, daysAgo: 20, clubCycle: 1 }), pass({ pkg: PACKS.clase, daysAgo: 2 })],
    pkg: PACKS.pack8,
  });
  assert.equal(r.flowDiscount, 80);
  assert.equal(r.clubCycle, 2);
});

test("comprar una clase suelta: sin descuento, sin club, marcada como no participa", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 2 })], pkg: PACKS.clase });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.amount, 250);
  assert.equal(r.clubCycle, null);
  assert.equal(r.newPass.rewardsEligible, false);
});

test("una cortesía de paquete completo no da descuento ni avanza el club", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 1 })], pkg: PACKS.pack8, method: "courtesy" });
  assert.equal(r.amount, 0);
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.clubCycle, null);
});

test("pagado con tarjeta: precio completo, sin Flow, sin club, sin gastar el bonus de Ritmo", async () => {
  const won = pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 1, ritmoEarned: true, ritmoBonus: 1 });
  const r = await sell({ passes: [won], pkg: PACKS.pack8, method: "card" });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.amount, PACKS.pack8.price);
  assert.equal(r.clubCycle, null);
  assert.equal(r.bonusCredits, 0); // the bonus waits for a cash/transfer package
  assert.equal(r.newPass.rewardsEligible, false);
  assert.deepEqual(r.events, []);
});

test("efectivo y transferencia sí participan", async () => {
  for (const method of ["cash", "transfer"]) {
    const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 1 })], pkg: PACKS.pack8, method });
    assert.ok(r.flowDiscount > 0, method);
    assert.equal(r.clubCycle, 2, method);
  }
});

test("un paquete pagado con tarjeta en medio no rompe ni avanza la racha", async () => {
  const transfer = pass({ id: "p1", pkg: PACKS.pack8, daysAgo: 20, clubCycle: 2 });
  const card = pass({ id: "p2", pkg: PACKS.pack8, daysAgo: 5, rewardsEligible: false });
  const r = await sell({ passes: [transfer, card], pkg: PACKS.pack8 });
  assert.equal(r.clubCycle, 3);
});

test("plan Gratis: sin recompensas aunque las campañas estén encendidas", async () => {
  const r = await sell({
    passes: [pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 1 })],
    pkg: PACKS.pack8,
    tenant: { platform: { plan: "free" } },
  });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.clubCycle, null);
});

test("plan Pro / Fundadora / sin plan: las recompensas sí aplican", async () => {
  for (const tenant of [{ platform: { plan: "pro" } }, { platform: { plan: "founder" } }, {}, undefined]) {
    const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5, clubCycle: 1 })], pkg: PACKS.pack8, tenant });
    assert.ok(r.flowDiscount > 0, JSON.stringify(tenant));
    assert.equal(r.clubCycle, 2);
  }
});

test("con Flow apagado no hay descuento aunque renueve a tiempo", async () => {
  const settings = { ...SETTINGS, flow: { ...SETTINGS.flow, enabled: false } };
  const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5 })], pkg: PACKS.pack8, settings });
  assert.equal(r.flowDiscount, 0);
});

// ── Club ──

test("el tercer paquete seguido completa el club y el siguiente empieza en 1", async () => {
  const third = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 10, clubCycle: 2 })], pkg: PACKS.pack8 });
  assert.equal(third.clubCycle, 3);
  assert.ok(third.events.includes("club_completed"));
  const fourth = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 10, clubCycle: 3 })], pkg: PACKS.pack8 });
  assert.equal(fourth.clubCycle, 1);
});

// ── Ritmo bonus ──

test("el bonus ganado se suma al siguiente paquete", async () => {
  const won = pass({ pkg: PACKS.pack8, daysAgo: 20, ritmoEarned: true, ritmoBonus: 1 });
  const r = await sell({ passes: [won], pkg: PACKS.pack8 });
  assert.equal(r.bonusCredits, 1);
  assert.equal(r.newPass.initialCredits, 9);
  assert.ok(r.events.includes("ritmo_applied"));
});

test("el bonus no se gasta en una clase suelta: espera al siguiente paquete", async () => {
  const won = pass({ pkg: PACKS.pack8, daysAgo: 20, ritmoEarned: true, ritmoBonus: 1 });
  const r = await sell({ passes: [won], pkg: PACKS.clase });
  assert.equal(r.bonusCredits, 0);
  assert.equal(r.newPass.initialCredits, 1);
});

test("el monto que escribe recepción se respeta", async () => {
  const r = await sell({ passes: [pass({ pkg: PACKS.pack8, daysAgo: 5 })], pkg: PACKS.pack8, amountOverride: 1500 });
  assert.equal(r.amount, 1500);
});

// ── Configuración por campaña (la de Brenda): Ritmo y Flow solo en packs de 4 y 8, con
//    descuento en pesos; Club en todos los paquetes. ──

const BRENDA = {
  ritmo: { ...SETTINGS.ritmo, goalMode: "expiry", packageIds: ["pack4", "pack8"] },
  flow: { ...SETTINGS.flow, discountType: "amount", amountByPackage: { pack4: 40, pack8: 60 }, packageIds: ["pack4", "pack8"] },
  club: { ...SETTINGS.club, packageIds: ["pack4", "pack8", "pack12"] },
};
/** A pass the student already has (any pass: the current configuration applies to all). */
const current = (args) => pass(args);

test("Flow en pesos: $40 en el pack de 4 y $60 en el de 8", async () => {
  const prev = [current({ pkg: PACKS.pack4, daysAgo: 10, clubCycle: 1 })];
  const four = await sell({ passes: prev, pkg: PACKS.pack4, settings: BRENDA });
  assert.equal(four.flowDiscount, 40);
  assert.equal(four.amount, 859);
  const eight = await sell({ passes: prev, pkg: PACKS.pack8, settings: BRENDA });
  assert.equal(eight.flowDiscount, 60);
  assert.equal(eight.amount, 1539);
});

test("un paquete fuera de Flow no tiene descuento, pero sí avanza en el Club", async () => {
  const r = await sell({ passes: [current({ pkg: PACKS.pack8, daysAgo: 10, clubCycle: 1 })], pkg: PACKS.pack12, settings: BRENDA });
  assert.equal(r.flowDiscount, 0);
  assert.equal(r.amount, 2099);
  assert.equal(r.clubCycle, 2);
});

test("Club: se gana al tercer paquete seguido (2 renovaciones)", async () => {
  const r = await sell({ passes: [current({ pkg: PACKS.pack12, daysAgo: 10, clubCycle: 2 })], pkg: PACKS.pack4, settings: BRENDA });
  assert.equal(r.clubCycle, 3);
  assert.ok(r.events.includes("club_completed"));
});

test("Ritmo: la meta es toda la vigencia en packs de 4 y 8; el de 12 no participa", () => {
  assert.equal(rewards.passRitmoGoal(BRENDA, pass({ pkg: PACKS.pack4, daysAgo: 2, remaining: 3 }), 30), 30);
  assert.equal(rewards.passRitmoGoal(BRENDA, pass({ pkg: PACKS.pack8, daysAgo: 2, remaining: 6 }), 45), 45);
  assert.equal(rewards.passRitmoGoal(BRENDA, pass({ pkg: PACKS.pack12, daysAgo: 5, remaining: 9 }), 60), null);
});

test("las reglas actuales aplican a todas: quien ya tenía un Pack 12 (caso SAC-NICTE) queda sin Ritmo ni Flow", async () => {
  const old12 = pass({ pkg: PACKS.pack12, daysAgo: 3, remaining: 9 });
  assert.equal(rewards.passRitmoGoal(BRENDA, old12, 60), null);
  const renew12 = await sell({ passes: [old12], pkg: PACKS.pack12, settings: BRENDA });
  assert.equal(renew12.flowDiscount, 0);
  assert.equal(renew12.clubCycle, 2); // el Club sí aplica a todos los paquetes
  const renew8 = await sell({ passes: [old12], pkg: PACKS.pack8, settings: BRENDA });
  assert.equal(renew8.flowDiscount, 60); // si renueva con un pack de 8, ese sí tiene Flow
});
