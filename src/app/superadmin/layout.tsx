import type { ReactNode } from "react";
import type { Metadata } from "next";

import { AuthProvider } from "@/lib/auth/AuthProvider";
import { SuperShell } from "@/components/superadmin/SuperShell";

// Auth-gated, live data: render per request, never prerender.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Plataforma · YouArePilates",
  robots: { index: false, follow: false },
};

export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <SuperShell>{children}</SuperShell>
    </AuthProvider>
  );
}
