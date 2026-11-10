import type { ReactNode } from "react";

// Calls a Cloud Function at submit time — never prerendered at build time.
export const dynamic = "force-dynamic";

export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
