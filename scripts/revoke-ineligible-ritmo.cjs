// Undoes "Reto Ritmo" bonuses won with passes that shouldn't count (single-class, trial or
// courtesy passes), as long as the bonus hasn't been used on a later package yet.
//
//   node --env-file=.env.local scripts/revoke-ineligible-ritmo.cjs            (only shows)
//   node --env-file=.env.local scripts/revoke-ineligible-ritmo.cjs --apply    (fixes)
const admin = require("firebase-admin");
const apply = process.argv.includes("--apply");
admin.initializeApp({ credential: admin.credential.cert({
  projectId: process.env.FIREBASE_PROJECT_ID, clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n") }) });
const db = admin.firestore();

(async () => {
  let found = 0;
  for (const t of (await db.collection("tenants").get()).docs) {
    const packages = new Map((await t.ref.collection("packages").get()).docs.map((d) => [d.id, d.data()]));
    const earned = await t.ref.collection("studentPasses").where("ritmoEarned", "==", true).get();
    for (const doc of earned.docs) {
      const p = doc.data();
      const pkg = packages.get(p.packageId);
      const pkgEligible = pkg ? (pkg.rewardsEligible ?? pkg.creditAmount > 1) : false;
      const eligible = p.pricePaid !== 0 && (p.rewardsEligible ?? pkgEligible) && p.initialCredits - (p.bonusCredits ?? 0) > 1;
      if (eligible) continue;
      const user = (await db.collection("users").doc(p.studentId).get()).data();
      const used = !!p.ritmoAppliedPassId;
      found++;
      console.log(`${t.data().slug} · ${user?.displayName ?? p.studentId} · ${pkg?.name ?? p.packageId} ($${p.pricePaid}) · ${used ? "YA SE USÓ el bonus: no se toca" : apply ? "REVERTIDO" : "se revertiría"}`);
      if (!apply || used) continue;
      await doc.ref.update({ ritmoEarned: false, ritmoBonus: 0 });
      await t.ref.collection("rewardEvents").doc(`ritmo_earned_${doc.id}`).delete().catch(() => undefined);
    }
  }
  console.log(found ? (apply ? "Listo." : "Nada cambió. Corre con --apply para aplicarlo.") : "No hay bonus mal ganados.");
})().catch((e) => { console.error("Error:", e.message); process.exit(1); });
