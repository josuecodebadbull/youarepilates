"use client";

import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    /** Set by the inline script in app/layout.tsx, which catches the event before hydration. */
    __yapInstall?: { event: BeforeInstallPromptEvent; path: string } | null;
  }
}

/** The panel and each studio's student app (/s/...) are separate installable apps. */
const isStudentPath = (path: string) => path.startsWith("/s/");

/** The held install event, unless it was captured for the other app (client-side navigation). */
function heldEvent(): BeforeInstallPromptEvent | null {
  const held = window.__yapInstall;
  if (!held || isStudentPath(held.path) !== isStudentPath(window.location.pathname)) return null;
  return held.event;
}

export interface InstallPrompt {
  /** False until mounted: `installed` isn't known yet, so don't offer the install. */
  ready: boolean;
  /** True once mounted and the app is already running installed (standalone). */
  installed: boolean;
  /** Chrome/Android/desktop fired `beforeinstallprompt`: we can open the native dialog. */
  canPrompt: boolean;
  ios: boolean;
  /** Opens the native install dialog. Resolves true if the user accepted. */
  install: () => Promise<boolean>;
}

/**
 * Shared PWA install logic for the admin and student apps. Browsers only allow the
 * native prompt from a user click, so we hold the event until `install()` is called.
 * iOS Safari never fires it — callers show manual "Agregar a inicio" steps there.
 */
export function useInstallPrompt(): InstallPrompt {
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ready, setReady] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setReady(true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));

    const syncEvent = () => setEvent(heldEvent());
    syncEvent();
    const onInstalled = () => {
      setInstalled(true);
      setEvent(null);
    };
    window.addEventListener("yap-install-ready", syncEvent);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("yap-install-ready", syncEvent);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!event) return false;
    await event.prompt();
    const { outcome } = await event.userChoice;
    // A prompt can only be used once; the browser fires a new event if it was dismissed.
    window.__yapInstall = null;
    window.dispatchEvent(new Event("yap-install-ready"));
    return outcome === "accepted";
  }, [event]);

  return { ready, installed, canPrompt: event !== null, ios, install };
}
