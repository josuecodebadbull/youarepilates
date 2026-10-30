// Packages paid by CARD that are still active stop counting for rewards (new rule: only
// cash and transfer count). Sold before the rule existed, they were counted.
//
//   node --env-file=.env.local scripts/exclude-card-passes.cjs you-are-pilates-reformer          (shows what would change)
//   node --env-file=.env.local scripts/exclude-card-passes.cjs you-are-pilates-reformer --apply  (does it)
//
// For each one: rewardsEligible = false and its Club step is removed, so it neither earns the
// Reto Ritmo nor counts as "renewed on time" for the next package. What it already received
// (a Flow discount or Ritmo bonus credits) is kept — that was already given.
const admin = require("firebase-admin");

admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }),
});
const db = admin.firestore();
const slug = process.argv[2];
const apply = process.argv.includes("--apply");

(async () => {
  if (!slug || slug.startsWith("--")) throw new Error("Indica el estudio, p. ej. you-are-pilates-reformer");
  const tenant = (await db.collection("tenants").where("slug", "==", slug).limit(1).get()).docs[0];
  if (!tenant) throw new Error(`No existe el estudio ${slug}`);

  const sales = await tenant.ref.collection("sales").where("method", "==", "card").get();
  let changed = 0;
  for (const sale of sales.docs) {
    const passRef = tenant.ref.collection("studentPasses").doc(sale.get("passId"));
    const pass = await passRef.get();
    if (!pass.exists || pass.get("status") !== "active") continue;
    const user = await db.collection("users").doc(pass.get("studentId")).get();
    const name = user.get("displayName") || pass.get("studentId").slice(0, 6);
    const kept = [
      pass.get("flowDiscount") > 0 && `ya recibió Flow −$${pass.get("flowDiscount")} (se respeta)`,
      pass.get("bonusCredits") > 0 && `ya recibió ${pass.get("bonusCredits")} clase(s) bonus (se respeta)`,
    ].filter(Boolean);
    const already = pass.get("rewardsEligible") === false && pass.get("clubCycle") === undefined;
    console.log(
      `${already ? "·" : "→"} ${name} · ${sale.get("packageName")} · vendido ${sale.get("soldAt").toDate().toISOString().slice(0, 10)}` +
        (pass.get("clubCycle") !== undefined ? ` · club paso ${pass.get("clubCycle")} → sin club` : "") +
        (kept.length ? ` · ${kept.join(", ")}` : "") +
        (already ? " · ya no contaba" : ""),
    );
    if (already) continue;
    changed++;
    if (apply) {
      await passRef.update({ rewardsEligible: false, clubCycle: admin.firestore.FieldValue.delete() });
    }
  }
  console.log(
    changed === 0
      ? "\nNada que cambiar."
      : apply
        ? `\nListo: ${changed} paquete(s) pagados con tarjeta ya no cuentan para recompensas.`
        : `\n${changed} paquete(s) cambiarían. Corre de nuevo con --apply para aplicarlo.`,
  );
})().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
