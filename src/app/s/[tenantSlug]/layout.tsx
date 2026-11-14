import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { getTenantBySlug } from "@/lib/tenant/resolveTenant";
import { StudentProviders } from "@/components/student/StudentProviders";
import { StudentShell } from "@/components/student/StudentShell";

// Live schedules/credits and auth-gated screens — never prerendered at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: { tenantSlug: string } }): Promise<Metadata> {
  const tenant = await getTenantBySlug(params.tenantSlug);
  if (!tenant) return {};

  // What Instagram, Facebook and WhatsApp show when the link is shared. The image comes
  // from opengraph-image.tsx next to this file.
  const profile = tenant.data.profile;
  const { appName, appIcon } = tenant.data.branding;
  const description =
    profile?.tagline?.trim() ||
    profile?.description?.trim().replace(/\s+/g, " ").slice(0, 155) ||
    `Reserva tus clases en ${tenant.data.name}: horarios, paquetes y tu lugar en el reformer.`;
  const title = `${tenant.data.name} · Reserva tus clases`;

  return {
    // The studio's own name, without the platform's " · LIBRE" suffix.
    title: { absolute: tenant.data.name },
    description,
    alternates: { canonical: `/s/${params.tenantSlug}` },
    openGraph: {
      type: "website",
      locale: "es_MX",
      siteName: tenant.data.name,
      title,
      description,
      url: `/s/${params.tenantSlug}`,
    },
    twitter: { card: "summary_large_image", title, description },
    manifest: `/s/${params.tenantSlug}/manifest.webmanifest`,
    // The studio's own icon and app name (Admin → Perfil del estudio). iOS ignores
    // manifest icons and uses `apple` for "Agregar a inicio".
    icons: appIcon
      ? { icon: appIcon.url192, apple: appIcon.url180 }
      : { icon: "/favicon.svg", apple: "/icons/apple-touch-icon.png" },
    appleWebApp: { capable: true, title: appName?.trim() || tenant.data.name, statusBarStyle: "default" },
  };
}

export async function generateViewport({ params }: { params: { tenantSlug: string } }): Promise<Viewport> {
  const tenant = await getTenantBySlug(params.tenantSlug);
  return { themeColor: tenant?.data.branding.primaryHex };
}

export default async function StudentTenantLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: { tenantSlug: string };
}) {
  const tenant = await getTenantBySlug(params.tenantSlug);
  if (!tenant) {
    notFound();
  }

  return (
    <StudentProviders tenantId={tenant.id} tenant={tenant.data}>
      <StudentShell>{children}</StudentShell>
    </StudentProviders>
  );
}
