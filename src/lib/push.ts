"use client";

import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getMessaging, getToken, isSupported } from "firebase/messaging";

import { app, db } from "@/lib/firebase/client";

/**
 * Web push (Firebase Cloud Messaging). Needs:
 *   - NEXT_PUBLIC_FIREBASE_VAPID_KEY (Firebase Console → Cloud Messaging → Web push
 *     certificates → "Generate key pair"); without it push is simply hidden.
 *   - The service worker (public/sw.js), which only registers in production builds.
 *   - On iPhone: the app installed on the home screen (iOS 16.4+).
 * The token is saved in users/{uid}/devices/{token}; the server sends to it.
 */

const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";

export type PushState = "unavailable" | "ios-install" | "default" | "granted" | "denied";

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

async function detect(): Promise<PushState> {
  if (!VAPID_KEY || typeof window === "undefined" || !("serviceWorker" in navigator)) return "unavailable";
  if (isIos() && !isStandalone()) return "ios-install";
  if (!("Notification" in window) || !(await isSupported().catch(() => false))) return "unavailable";
  return Notification.permission === "granted"
    ? "granted"
    : Notification.permission === "denied"
      ? "denied"
      : "default";
}

/** Current push permission for this device, re-checked after `enablePush`. */
export function usePushState() {
  const [state, setState] = useState<PushState>("unavailable");
  useEffect(() => {
    void detect().then(setState);
  }, []);
  return { state, refresh: () => detect().then(setState) };
}

/** Asks for permission (must run from a tap) and registers this device. */
export async function enablePush(userId: string, tenantId: string): Promise<PushState> {
  if ((await detect()) === "unavailable") return "unavailable";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "default";
  await registerDevice(userId, tenantId);
  return "granted";
}

/** Refreshes the saved token (tokens rotate); call on app start when already granted. */
export async function registerDevice(userId: string, tenantId: string) {
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return;
  await setDoc(doc(db, "users", userId, "devices", token), {
    tenantId,
    platform: isIos() ? "ios-pwa" : /android/i.test(navigator.userAgent) ? "android" : "web",
    lastSeenAt: serverTimestamp(),
  });
}
