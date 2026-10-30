// Makes an existing account a platform superadmin (or removes it with --remove).
//
//   node --env-file=.env.local scripts/set-superadmin.cjs tu@correo.com
//   node --env-file=.env.local scripts/set-superadmin.cjs tu@correo.com --remove
//
// Uses the Admin SDK service account from .env.local (FIREBASE_PROJECT_ID,
// FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY). The person must sign out and back in
// (or wait up to an hour) for the new role to reach their session.
//
// Use a dedicated account: a studio owner turned superadmin stops being that studio's
// owner (they can still open it with "Entrar al panel").
const admin = require("firebase-admin");

const email = process.argv[2];
const remove = process.argv.includes("--remove");
if (!email || !email.includes("@")) {
  console.error("Uso: node --env-file=.env.local scripts/set-superadmin.cjs correo@ejemplo.com [--remove]");
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }),
});

(async () => {
  const user = await admin.auth().getUserByEmail(email);
  const current = user.customClaims ?? {};
  if (remove) {
    if (current.role !== "superadmin") {
      console.log(`${email} no es superadmin; nada que hacer.`);
      return;
    }
    await admin.auth().setCustomUserClaims(user.uid, { role: "student", tenantId: null, branchIds: [] });
    await admin.firestore().collection("users").doc(user.uid).set({ role: "student", tenantId: null }, { merge: true });
    console.log(`Listo: ${email} ya no es superadmin.`);
    return;
  }
  if (current.role && current.role !== "student" && current.role !== "superadmin") {
    console.log(`Aviso: ${email} era ${current.role} del estudio ${current.tenantId}; deja de serlo.`);
  }
  await admin.auth().setCustomUserClaims(user.uid, { role: "superadmin", tenantId: null, branchIds: [] });
  await admin.firestore().collection("users").doc(user.uid).set({ role: "superadmin", tenantId: null }, { merge: true });
  console.log(`Listo: ${email} es superadmin. Cierra sesión, vuelve a entrar y abre /superadmin.`);
})().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
