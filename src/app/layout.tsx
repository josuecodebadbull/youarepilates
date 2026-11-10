import type { Metadata, Viewport } from "next";
import { Fraunces, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

import { ServiceWorkerRegistration } from "@/components/student/ServiceWorkerRegistration";
import { GlobalLoader } from "@/components/ui/GlobalLoader";

const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  // Absolute base for link previews (og:image, og:url).
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://youarepilates-e202c.web.app"),
  title: "LIBRE — Software para estudios de Pilates",
  description:
    "LIBRE: agendas, aforo por cama, paquetes, recompensas y una app de reservas con tu marca para tu estudio de Pilates. Empieza gratis.",
  // Installs the studio-owner panel. Student pages (/s/...) override this with their own.
  manifest: "/manifest.webmanifest",
  icons: { icon: "/favicon.svg", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "LIBRE Panel", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#1A594E" };

// Chrome fires `beforeinstallprompt` once, often before React hydrates — a listener added
// in an effect misses it and the "Bajar la app" buttons can't open the native dialog.
// This holds the event on `window` for useInstallPrompt (src/components/pwa).
const CAPTURE_INSTALL_PROMPT = `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__yapInstall={event:e,path:location.pathname};window.dispatchEvent(new Event("yap-install-ready"))});window.addEventListener("appinstalled",function(){window.__yapInstall=null});`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={`${fraunces.variable} ${jakarta.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: CAPTURE_INSTALL_PROMPT }} />
      </head>
      <body className="min-h-screen bg-canvas font-sans text-ink antialiased">
        <ServiceWorkerRegistration />
        {children}
        <GlobalLoader />
      </body>
    </html>
  );
}
