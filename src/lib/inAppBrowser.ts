"use client";

import { useEffect, useState } from "react";

/**
 * Links opened from Instagram, Facebook, TikTok… load inside that app's own browser.
 * Email/password sign-in works there, but the session stays trapped in it (open the
 * app later from Safari/Chrome and you're logged out), the PWA can't be installed,
 * push is unavailable and file uploads are flaky. We detect it and offer to reopen
 * the same page in the phone's real browser — never blocking browsing.
 *
 * Android: an intent:// link hands the page to Chrome directly.
 * iPhone: there's no official way out; `x-safari-https://` works on recent iOS in most
 * of these apps, and the fallback is "••• → Abrir en el navegador".
 */

export type InAppBrowser = { app: string; os: "ios" | "android" | "other" };

const APPS: [RegExp, string][] = [
  [/Instagram/i, "Instagram"],
  [/FBAN|FBAV|FB_IAB|FB4A|FBIOS/i, "Facebook"],
  [/Messenger/i, "Messenger"],
  [/musical_ly|Bytedance|TikTok/i, "TikTok"],
  [/Snapchat/i, "Snapchat"],
  [/LinkedInApp/i, "LinkedIn"],
  [/Twitter/i, "X"],
  [/\bLine\//i, "LINE"],
];

export function detectInAppBrowser(userAgent: string): InAppBrowser | null {
  const match = APPS.find(([pattern]) => pattern.test(userAgent));
  if (!match) return null;
  const os = /iphone|ipad|ipod/i.test(userAgent) ? "ios" : /android/i.test(userAgent) ? "android" : "other";
  return { app: match[1], os };
}

/** Detected after mount (the server can't know), so SSR and first paint agree. */
export function useInAppBrowser() {
  const [browser, setBrowser] = useState<InAppBrowser | null>(null);
  useEffect(() => setBrowser(detectInAppBrowser(navigator.userAgent)), []);
  return browser;
}

/** A link that opens `url` in the phone's real browser, or null if there isn't one. */
export function externalBrowserUrl(url: string, os: InAppBrowser["os"]): string | null {
  const parsed = new URL(url);
  if (os === "android") {
    const fallback = encodeURIComponent(url);
    return `intent://${parsed.host}${parsed.pathname}${parsed.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
  }
  if (os === "ios") return `x-safari-${url}`;
  return null;
}

export function openInExternalBrowser(os: InAppBrowser["os"]) {
  const target = externalBrowserUrl(window.location.href, os);
  if (target) window.location.href = target;
}

export async function copyCurrentLink(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(window.location.href);
    return true;
  } catch {
    return false;
  }
}
