import { HttpsError, onCall } from "firebase-functions/v2/https";

import { adminAuth, adminDb } from "../lib/admin";
import type { AuthClaims } from "../lib/types";

interface RegisterStudentInput {
  tenantId: string;
  displayName: string;
}

/** Called right after Auth signup from a tenant's student PWA (`/s/[tenantSlug]/login`). */
export const registerStudent = onCall<RegisterStudentInput>(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }

  const { tenantId, displayName } = request.data ?? ({} as RegisterStudentInput);
  if (!tenantId) {
    throw new HttpsError("invalid-argument", "tenantId es requerido.");
  }

  const tenantSnap = await adminDb.collection("tenants").doc(tenantId).get();
  if (!tenantSnap.exists) {
    throw new HttpsError("not-found", "El estudio no existe.");
  }

  const uid = request.auth.uid;
  const claims: AuthClaims = { tenantId, role: "student", branchIds: [] };
  await adminAuth.setCustomUserClaims(uid, claims);

  const authUser = await adminAuth.getUser(uid);
  const name = displayName?.trim();
  // Keep the name on the Auth profile too, so it can always be recovered.
  if (name && authUser.displayName !== name) await adminAuth.updateUser(uid, { displayName: name });

  // Fill in the whole doc here (not only tenantId): onUserCreate runs concurrently and
  // may land before or after this, so neither can rely on the other having run.
  const ref = adminDb.collection("users").doc(uid);
  await adminDb.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() ?? {};
    tx.set(
      ref,
      {
        tenantId,
        role: "student",
        // Only touch displayName when a real one was provided — this function also runs
        // as a "heal my orphaned account" retry (no displayName in hand at that point),
        // and must never blank out a name the student already set.
        ...(name
          ? { displayName: name }
          : !current.displayName && authUser.displayName
            ? { displayName: authUser.displayName }
            : current.displayName === undefined
              ? { displayName: "" }
              : {}),
        ...(current.email ? {} : { email: authUser.email ?? "" }),
        ...(current.phone === undefined ? { phone: authUser.phoneNumber ?? "" } : {}),
        ...(current.validatedBasicClasses === undefined ? { validatedBasicClasses: 0 } : {}),
      },
      { merge: true },
    );
  });

  return { tenantId };
});
