import * as functionsV1 from "firebase-functions/v1";

import { adminDb } from "../lib/admin";

/**
 * Runs right after Firebase Auth creates a new account (email/password or social) and
 * makes sure the user doc has its base fields.
 *
 * It races with `registerStudent` / `onboardTenant`, which the signup page calls right
 * away — so it must only FILL IN what's missing, never overwrite. (It used to set
 * `tenantId: null`, `displayName: ""` and reset the custom claims; when it landed second
 * it silently detached new students from their studio.) It no longer touches custom
 * claims at all: a user with no claims is already treated as "student, no studio".
 */
export const onUserCreate = functionsV1.auth.user().onCreate(async (user) => {
  const ref = adminDb.collection("users").doc(user.uid);
  await adminDb.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() ?? {};
    const missing: Record<string, unknown> = {};
    if (current.email === undefined) missing.email = user.email ?? "";
    if (current.displayName === undefined) missing.displayName = user.displayName ?? "";
    if (current.phone === undefined) missing.phone = user.phoneNumber ?? "";
    if (current.role === undefined) missing.role = "student";
    if (current.tenantId === undefined) missing.tenantId = null;
    if (current.validatedBasicClasses === undefined) missing.validatedBasicClasses = 0;
    if (Object.keys(missing).length > 0) tx.set(ref, missing, { merge: true });
  });
});
