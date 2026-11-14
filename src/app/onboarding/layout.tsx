import type { Metadata } from "next";
import type { ReactNode } from "react";

// Calls Firebase Auth + a Cloud Function at submit time — never prerendered at build time.
export const dynamic = "force-dynamic";

// Private screens: out of search results.
export const metadata: Metadata = { title: "Crea tu estudio", robots: { index: false, follow: false } };

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return children;
}
