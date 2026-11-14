import type { Metadata } from "next";
import type { ReactNode } from "react";

// Calls a Cloud Function at submit time — never prerendered at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pide una demo",
  description:
    "Agenda una videollamada de 30 minutos: te mostramos LIBRE con un estudio real y configuramos contigo tus clases, camas y paquetes de Pilates.",
  alternates: { canonical: "/demo" },
};

export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
