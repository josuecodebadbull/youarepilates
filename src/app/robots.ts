import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site";

/** Public pages are crawlable; the panels and each student's private screens aren't. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/demo", "/s/"],
        disallow: [
          "/admin",
          "/superadmin",
          "/login",
          "/onboarding",
          "/s/*/login",
          "/s/*/perfil",
          "/s/*/mis-clases",
          "/s/*/avisos",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
