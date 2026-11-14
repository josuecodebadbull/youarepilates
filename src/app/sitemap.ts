import type { MetadataRoute } from "next";

import { adminDb } from "@/lib/firebase/admin";
import { SITE_URL } from "@/lib/site";

// Rebuilt at most once an hour, so new studios show up without a deploy.
export const revalidate = 3600;

/**
 * The landing, the demo page, and each active studio's public pages (schedule and
 * prices) — those rank for "pilates en <colonia>" searches on the studio's own name.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/demo`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
  ];

  try {
    const snap = await adminDb.collection("tenants").select("slug", "subscriptionStatus").get();
    for (const doc of snap.docs) {
      const { slug, subscriptionStatus } = doc.data() as { slug?: string; subscriptionStatus?: string };
      if (!slug || subscriptionStatus === "canceled") continue;
      pages.push(
        { url: `${SITE_URL}/s/${slug}`, lastModified: now, changeFrequency: "daily", priority: 0.6 },
        { url: `${SITE_URL}/s/${slug}/precios`, lastModified: now, changeFrequency: "weekly", priority: 0.4 },
      );
    }
  } catch {
    // Without Firestore (e.g. a local build) the sitemap still lists the landing pages.
  }
  return pages;
}
