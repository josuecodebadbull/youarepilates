import type { Metadata, Viewport } from "next";
import { Fraunces, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

import { ServiceWorkerRegistration } from "@/components/student/ServiceWorkerRegistration";
import { GlobalLoader } from "@/components/ui/GlobalLoader";
import {
  SHARE_DESCRIPTION,
  SHARE_TITLE,
  SITE_DESCRIPTION,
  SITE_KEYWORDS,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "@/lib/site";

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
  // Absolute base for link previews (og:image, og:url) and canonical URLs.
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  applicationName: SITE_NAME,
  category: "business",
  // What WhatsApp, Facebook, LinkedIn and Google show for estudiolibre.com links. The
  // image is app/opengraph-image.tsx (studio pages have their own).
  openGraph: {
    type: "website",
    locale: "es_MX",
    siteName: SITE_NAME,
    url: "/",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: SHARE_TITLE, description: SHARE_DESCRIPTION },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
  // Google Search Console's HTML-tag check, when that's the method used.
  verification: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
    : undefined,
  formatDetection: { telephone: false },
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
    <html lang="es-MX" className={`${fraunces.variable} ${jakarta.variable}`}>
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
