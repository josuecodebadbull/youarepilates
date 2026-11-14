import type { Metadata } from "next";
import type { ReactNode } from "react";

// Reads live Firebase Auth client state — never prerendered at build time.
export const dynamic = "force-dynamic";

// Private screens: out of search results.
export const metadata: Metadata = { title: "Iniciar sesión", robots: { index: false, follow: false } };

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
