import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";

import type { AuthClaims, UserRole } from "./types";

/** Pulls tenantId/role/branchIds off the verified ID token and asserts the caller is one of `roles`. */
export function requireRole<T>(request: CallableRequest<T>, ...roles: UserRole[]): AuthClaims {
  const auth = request.auth;
  if (!auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }

  const claims: AuthClaims = {
    tenantId: (auth.token.tenantId as string | undefined) ?? null,
    role: (auth.token.role as UserRole | undefined) ?? "student",
    branchIds: (auth.token.branchIds as string[] | undefined) ?? [],
  };

  // A superadmin that "entered" a studio (tenantId claim set) acts as its owner.
  const actsAsOwner =
    claims.role === "superadmin" && claims.tenantId !== null && (roles.includes("tenant_owner") || roles.includes("staff"));
  if (!roles.includes(claims.role) && !actsAsOwner) {
    throw new HttpsError("permission-denied", "No tienes permiso para esta acción.");
  }

  return claims;
}

/** Platform-wide operations: only the YouArePilates team (role `superadmin`). */
export function requireSuperAdmin<T>(request: CallableRequest<T>): string {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }
  if (request.auth.token.role !== "superadmin") {
    throw new HttpsError("permission-denied", "Solo el equipo de YouArePilates puede hacer esto.");
  }
  return request.auth.uid;
}
