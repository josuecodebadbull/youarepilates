// Checks every studio's real reward data against the rules. READ-ONLY: changes nothing.
//
//   node --env-file=.env.local scripts/audit-rewards.cjs
//   node --env-file=.env.local scripts/audit-rewards.cjs you-are-pilates-reformer   (one studio)
//
// What it checks (same rules as functions/src/rewards/rewards.ts):
//   1. Single-class, trial or courtesy passes never get a Flow discount, a club step or the Reto Ritmo.
//   2. Every Flow discount was earned: the previous package that counts hadn't expired yet.
//   3. Club steps follow the chain: +1 when renewed on time, back to 1 when late, 1 after completing.
//   4. Every Reto Ritmo won: last class on or before the goal day.
//   5. Purchase requests waiting in Pagos show the right price to pay.
const admin = require("firebase-admin");

admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }),
});
const db = admin.firestore();
const only = process.argv[2];

const DAY = 24 * 60 * 60 * 1000;
const CDMX = 6 * 60 * 60 * 1000;
const LEGACY_SHIFT = 100 * 365 * DAY;
const endOfDay = (ms) => {
  const l = new Date(ms - CDMX);
  return Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate(), 23, 59, 59, 999) + CDMX;
};
const created = (p) => p.createdAt?.toMillis() ?? p.expiresAt.toMillis() - LEGACY_SHIFT;
const day = (ms) => new Date(ms - CDMX).toISOString().slice(0, 10);
const defaultGoal = (credits, validity) =>
  Math.min(validity, { 4: 15, 8: 25, 12: 40, 16: 50, 18: 50 }[credits] ?? Math.max(1, Math.round(validity / 2)));

const includes = (campaign, id) => !campaign?.packageIds || campaign.packageIds.includes(id);
function flowFor(settings, id, price) {
  if (!includes(settings.flow, id)) return 0;
  if (settings.flow?.discountType === "amount") return Math.max(0, Math.min(price, Math.round(settings.flow.amountByPackage?.[id] ?? 0)));
  return Math.round((price * (settings.flow?.discountPct ?? 0)) / 100);
}
/** Flow for buying `id` at `at`, coming from `prev`. */
function flowOnPurchase(settings, prev, id, price, at) {
  if (!settings.flow?.enabled || !prev || price <= 0 || at > endOfDay(prev.expiresAt.toMillis())) return 0;
  return flowFor(settings, id, price);
}
/** Current configuration applies to every pass: goal in days, or null if its package isn't in the reto. */
function ritmoGoal(settings, p, validity) {
  if (!includes(settings.ritmo, p.packageId)) return null;
  const credits = p.initialCredits - (p.bonusCredits ?? 0);
  return settings.ritmo?.goalMode === "expiry" ? validity : (settings.ritmo?.goalDaysByPackage?.[p.packageId] ?? defaultGoal(credits, validity));
}

function pkgEligible(pkg) {
  return pkg ? (pkg.rewardsEligible ?? pkg.creditAmount > 1) : false;
}
function passEligible(p, pkg) {
  if (p.pricePaid === 0) return false;
  if (p.rewardsEligible !== undefined) return p.rewardsEligible;
  return (pkg ? pkgEligible(pkg) : true) && p.initialCredits - (p.bonusCredits ?? 0) > 1;
}

(async () => {
  let totalIssues = 0;
  for (const t of (await db.collection("tenants").get()).docs) {
    if (only && t.get("slug") !== only) continue;
    const settings = (await t.ref.collection("settings").doc("rewards").get()).data();
    if (!settings) continue;
    const packages = new Map((await t.ref.collection("packages").get()).docs.map((d) => [d.id, d.data()]));
    const names = new Map((await db.collection("users").where("tenantId", "==", t.id).get()).docs.map((d) => [d.id, d.get("displayName") || d.id.slice(0, 6)]));
    const who = (id) => names.get(id) ?? id.slice(0, 6);
    const passes = (await t.ref.collection("studentPasses").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const sales = (await t.ref.collection("sales").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const intents = (await db.collection("purchaseIntents").where("tenantId", "==", t.id).where("status", "==", "pending").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const issues = [];
    const checks = { eligibility: 0, flow: 0, club: 0, ritmo: 0, pending: 0 };
    const byStudent = new Map();
    for (const p of passes) byStudent.set(p.studentId, [...(byStudent.get(p.studentId) ?? []), p]);

    for (const p of passes) {
      const pkg = packages.get(p.packageId);
      const label = `${who(p.studentId)} · ${pkg?.name ?? p.packageId} (${day(created(p))})`;
      const touched = p.clubCycle !== undefined || p.flowDiscount > 0 || p.ritmoEarned;
      if (touched) {
        checks.eligibility++;
        if (!passEligible(p, pkg)) {
          const what = [p.flowDiscount > 0 && `Flow -$${p.flowDiscount}`, p.clubCycle !== undefined && `club ${p.clubCycle}`, p.ritmoEarned && "Reto Ritmo"].filter(Boolean).join(", ");
          issues.push(`[1] ${label}: no participa (clase suelta/prueba/cortesía) pero tiene ${what}`);
        }
      }
      // Previous package that counts, before this one.
      const mine = (byStudent.get(p.studentId) ?? []).filter((q) => q.id !== p.id && created(q) < created(p) && passEligible(q, packages.get(q.packageId)));
      const prev = mine.sort((a, b) => created(b) - created(a))[0];
      const onTime = prev ? created(p) <= endOfDay(prev.expiresAt.toMillis()) : false;

      if (p.flowDiscount > 0 && passEligible(p, pkg)) {
        checks.flow++;
        if (!onTime) issues.push(`[2] ${label}: descuento Flow -$${p.flowDiscount} sin un paquete previo vigente`);
      }
      if (p.clubCycle !== undefined && passEligible(p, pkg) && p.createdAt) {
        checks.club++;
        const cycles = settings.club?.cycles ?? 3;
        const prevCycle = prev?.clubCycle ?? 1;
        const expected = prev && onTime ? (prevCycle >= cycles ? 1 : prevCycle + 1) : 1;
        // Only judge chains whose previous pass also has a club step (older ones predate the club).
        if ((!prev || prev.clubCycle !== undefined) && p.clubCycle !== expected) {
          issues.push(`[3] ${label}: club paso ${p.clubCycle}, debería ser ${expected}`);
        }
      }
      if (p.ritmoEarned && passEligible(p, pkg)) {
        checks.ritmo++;
        const start = p.createdAt?.toMillis() ?? (pkg ? p.expiresAt.toMillis() - pkg.validityDays * DAY : null);
        const validity = start ? Math.round((p.expiresAt.toMillis() - start) / DAY) : 0;
        const goal = ritmoGoal(settings, p, validity);
        const last = p.lastClassAt?.toMillis();
        if (goal === null) {
          issues.push(`[4] ${label}: Reto Ritmo ganado, pero ese paquete no participa en el reto`);
        } else if (!start || !last || last > endOfDay(start + goal * DAY)) {
          issues.push(`[4] ${label}: Reto Ritmo ganado, pero su última clase (${last ? day(last) : "?"}) fue después de la meta (día ${goal})`);
        }
      }
    }

    for (const s of sales.filter((x) => x.flowDiscount > 0)) {
      const p = passes.find((q) => q.id === s.passId);
      if (!p) issues.push(`[2] Venta ${s.id.slice(0, 6)} (${who(s.studentId)}): tiene descuento Flow pero su pase ya no existe`);
    }

    for (const i of intents) {
      checks.pending++;
      const pkg = packages.get(i.packageId);
      const mine = (byStudent.get(i.studentId) ?? []).filter((q) => created(q) < i.createdAt.toMillis() && passEligible(q, packages.get(q.packageId)));
      const prev = mine.sort((a, b) => created(b) - created(a))[0];
      const list = pkg?.price ?? i.listPrice ?? i.price;
      const expected = pkgEligible(pkg) ? flowOnPurchase(settings, prev, i.packageId, list, i.createdAt.toMillis()) : 0;
      if ((i.flowDiscount ?? 0) !== expected) {
        issues.push(`[5] Solicitud pendiente de ${who(i.studentId)} · ${i.packageName}: descuento $${i.flowDiscount ?? 0}, debería ser $${expected} (paga $${list - expected})`);
      }
    }

    totalIssues += issues.length;
    const on = ["ritmo", "flow", "club"].filter((k) => settings[k]?.enabled).join(", ") || "ninguna";
    console.log(`\n=== ${t.get("slug")} · activas: ${on}`);
    console.log(`    revisados: ${checks.eligibility} pases con recompensa · ${checks.flow} descuentos Flow · ${checks.club} pasos de club · ${checks.ritmo} retos ganados · ${checks.pending} solicitudes pendientes`);
    if (issues.length === 0) console.log("    ✔ todo sigue las reglas");
    else issues.forEach((x) => console.log(`    ✖ ${x}`));
  }
  console.log(totalIssues ? `\n${totalIssues} cosa(s) por revisar.` : "\nTodo en orden.");
})().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
