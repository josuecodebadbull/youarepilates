import "server-only";

import { cache } from "react";

import { adminDb } from "@/lib/firebase/admin";
import type { TenantDoc } from "@/lib/types/firestore";

export interface ResolvedTenant {
  id: string;
  // No `createdAt` here: it's an Admin SDK Timestamp instance, and Next.js can't
  // serialize a class instance across the server -> client component boundary
  // (this value gets passed into <StudentProviders>, a client component). Nothing
  // in the student PWA needs it, so it's dropped at the source instead of faked
  // into a plain value.
  data: Omit<TenantDoc, "createdAt">;
}

/**
 * Next.js can only pass plain values to client components. Any other Timestamp on the
 * tenant doc (e.g. `legal.terms.updatedAt`, written when the owner saves her terms, or
 * `statusChangedAt`) would crash the whole student app, so they become epoch millis.
 * The student app never reads those dates.
 */
function toPlain<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(toPlain) as T;
  if (typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as unknown as { toMillis(): number }).toMillis() as T;
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toPlain(v)])) as T;
}

/**
 * Looks up a tenant by its public slug (the `/s/[tenantSlug]` path segment).
 * Used server-side in layouts/route handlers so branding and manifest metadata
 * are available on first paint, before any client-side Firestore read.
 */
export const getTenantBySlug = cache(async (slug: string): Promise<ResolvedTenant | null> => {
  // One lookup per request (metadata, viewport and layout all ask for it), retried once:
  // a passing network hiccup to Firestore must not take the whole student app down.
  const query = adminDb.collection("tenants").where("slug", "==", slug).limit(1);
  const snapshot = await query.get().catch(async (err: unknown) => {
    console.error("getTenantBySlug failed, retrying", { slug, err: String(err) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return query.get();
  });

  if (snapshot.empty) {
    return null;
  }

  const doc = snapshot.docs[0]!;
  const { createdAt: _createdAt, ...data } = doc.data() as TenantDoc;
  return { id: doc.id, data: toPlain(data) };
});
