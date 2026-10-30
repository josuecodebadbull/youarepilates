"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";

import { copyCurrentLink, openInExternalBrowser, useInAppBrowser, type InAppBrowser } from "@/lib/inAppBrowser";

const DISMISS_KEY = "yap-inapp-dismissed";
const REDIRECTED_KEY = "yap-inapp-redirected";

function sessionFlag(key: string, set?: boolean) {
  try {
    if (set) sessionStorage.setItem(key, "1");
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function browserName(os: InAppBrowser["os"]) {
  return os === "ios" ? "Safari" : "Chrome";
}

function Actions({ browser }: { browser: InAppBrowser }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {browser.os !== "other" && (
        <button
          onClick={() => openInExternalBrowser(browser.os)}
          className="flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-white"
          style={{ background: "var(--tenant-primary)" }}
        >
          <ExternalLink className="h-4 w-4" strokeWidth={2} />
          Abrir en {browserName(browser.os)}
        </button>
      )}
      <button
        onClick={async () => {
          if (await copyCurrentLink()) {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }
        }}
        className="flex h-9 items-center gap-1.5 rounded-lg border border-ink/[0.14] bg-white px-3 text-[13px] font-semibold text-ink"
      >
        {copied ? <Check className="h-4 w-4" strokeWidth={2.4} /> : <Copy className="h-4 w-4" strokeWidth={2} />}
        {copied ? "Link copiado" : "Copiar link"}
      </button>
    </div>
  );
}

/** How to get out when the button can't: the app's own menu. */
function ManualStep({ browser }: { browser: InAppBrowser }) {
  const where = browser.os === "ios" ? "arriba a la derecha" : "en la esquina";
  return (
    <p className="mt-2 text-xs leading-snug text-ink-soft">
      Si no se abre, toca <strong>•••</strong> {where} y elige <strong>«Abrir en el navegador»</strong>
      {browser.os === "ios" ? " o «Abrir en Safari»" : ""}.
    </p>
  );
}

/**
 * Top-of-app notice while browsing inside Instagram/Facebook/TikTok. On Android it first
 * tries once to hand the page to Chrome by itself. Can be dismissed; browsing continues.
 */
export function InAppBrowserBanner() {
  const browser = useInAppBrowser();
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (!browser) return;
    setDismissed(sessionFlag(DISMISS_KEY));
    // Android: one automatic hop to Chrome per visit; if it doesn't happen, the banner stays.
    if (browser.os === "android" && !sessionFlag(REDIRECTED_KEY)) {
      sessionFlag(REDIRECTED_KEY, true);
      openInExternalBrowser("android");
    }
  }, [browser]);

  if (!browser || dismissed) return null;

  return (
    <>
      {browser.os === "ios" && (
        // Points at the in-app browser's "•••" menu (top right in Instagram and Facebook).
        <div
          aria-hidden
          className="rw-float pointer-events-none fixed right-3 top-1 z-40 flex flex-col items-end"
          style={{ translate: "0 0" }}
        >
          <svg width="34" height="30" viewBox="0 0 34 30" fill="none">
            <path d="M6 28 C 10 14, 18 8, 30 4" stroke="var(--tenant-primary)" strokeWidth="3" strokeLinecap="round" />
            <path
              d="M22 2 L31 4 L27 12"
              stroke="var(--tenant-primary)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      )}
      <div className="mb-4 rounded-2xl border border-ink/[0.08] bg-white p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">Estás dentro de {browser.app}</p>
            <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">
              Ábrela en {browserName(browser.os)} para crear tu cuenta sin perder tu sesión, instalar la app y recibir
              avisos.
            </p>
          </div>
          <button
            onClick={() => {
              sessionFlag(DISMISS_KEY, true);
              setDismissed(true);
            }}
            aria-label="Seguir aquí"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-[#F3F4F6]"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
        <Actions browser={browser} />
        <ManualStep browser={browser} />
      </div>
    </>
  );
}

/**
 * Stronger, non-dismissable version for the moments that actually break inside those
 * apps (creating the account, installing, push, uploading a receipt). Renders nothing
 * in a normal browser.
 */
export function InAppBrowserGate({ reason }: { reason: string }) {
  const browser = useInAppBrowser();
  if (!browser) return null;
  return (
    <div className="mb-4 rounded-2xl border-2 p-4" style={{ borderColor: "var(--tenant-primary)" }}>
      <p className="text-sm font-semibold text-ink">Mejor ábrelo en {browserName(browser.os)}</p>
      <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">{reason}</p>
      <Actions browser={browser} />
      <ManualStep browser={browser} />
    </div>
  );
}

/** For components that need to change their own behaviour (e.g. hide "Instalar app"). */
export { useInAppBrowser };
