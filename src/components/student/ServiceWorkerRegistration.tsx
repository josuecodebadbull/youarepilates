"use client";

import { useEffect } from "react";

export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // In `next dev` chunk URLs aren't content-hashed, so the worker's cache-first rule
    // for /_next/static/ would serve stale chunks after every edit ("reading 'call'").
    // Only run it in production, and clean up any worker left over from a prod build.
    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((registration) => registration.unregister());
      });
      if ("caches" in window) {
        caches.keys().then((keys) => keys.forEach((key) => caches.delete(key)));
      }
      return;
    }

    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Non-fatal: the app still works online without the offline shell.
    });
  }, []);

  return null;
}
