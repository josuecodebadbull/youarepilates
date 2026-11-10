import { NextResponse } from "next/server";

import { getTenantBySlug } from "@/lib/tenant/resolveTenant";

export async function GET(_request: Request, { params }: { params: { tenantSlug: string } }) {
  const tenant = await getTenantBySlug(params.tenantSlug);
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  const { appName, appIcon } = tenant.data.branding;
  const name = appName?.trim() || tenant.data.name;
  const manifest = {
    name,
    short_name: name,
    id: `/s/${params.tenantSlug}`,
    lang: "es",
    start_url: `/s/${params.tenantSlug}`,
    scope: `/s/${params.tenantSlug}`,
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: tenant.data.branding.primaryHex,
    // The studio's own icon (Admin → Perfil del estudio), else the platform's.
    icons: appIcon
      ? [
          { src: appIcon.url192, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: appIcon.url512, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: appIcon.maskable512, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ]
      : [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
  };

  return NextResponse.json(manifest, {
    headers: { "Content-Type": "application/manifest+json" },
  });
}
