"use client";

import { useEffect, useRef, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { auth, db, functions } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";

/**
 * Re-attaches a signed-in student whose account ended up without its studio. An old race
 * between onUserCreate and registerStudent could leave either the custom claims or the
 * user doc (the one the admin's Alumnos list reads) with `tenantId: null`. Runs on every
 * visit, not only at login — students with a saved session never see the login page.
 * Only repairs accounts of THIS studio or with no studio; never moves someone elsewhere.
 */
export function AccountHealer() {
  const { user, claims } = useAuth();
  const { tenantId } = useTenant();
  const [docTenantId, setDocTenantId] = useState<string | null | undefined>(undefined);
  const tried = useRef(false);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(doc(db, "users", uid), (snap) =>
      setDocTenantId(snap.exists() ? ((snap.data().tenantId as string | null | undefined) ?? null) : null),
    );
  }, [uid]);

  useEffect(() => {
    if (!user || !claims || docTenantId === undefined || tried.current) return;
    if (claims.role !== "student") return;
    const claimsDetached = claims.tenantId === null;
    const docDetached = claims.tenantId === tenantId && docTenantId === null;
    if (!claimsDetached && !docDetached) return;
    tried.current = true;
    httpsCallable(functions, "registerStudent")({ tenantId })
      .then(() => auth.currentUser?.getIdToken(true))
      .catch(() => {
        tried.current = false; // try again on the next visit
      });
  }, [user, claims, docTenantId, tenantId]);

  return null;
}
