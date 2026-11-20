"use client";

import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, setDoc, where } from "firebase/firestore";
import { ref, uploadBytes } from "firebase/storage";

import { db, functions, storage } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { optimizeImage } from "@/lib/optimizeImage";
import { EMPTY_PAYMENT_INFO } from "@/lib/payments";
import type { BillingState } from "@/lib/billingRules";
import type {
  PlatformBillingSettingsDoc,
  PlatformPaymentDoc,
  PlatformPaymentMethod,
  PlatformPaymentStatus,
  TenantBillingDoc,
  TenantDoc,
} from "@/lib/types/firestore";

export * from "@/lib/billingRules";

/**
 * The studio's subscription to YouArePilates (paid by transfer + receipt). Clients only
 * read; payments, reviews and plans are written by functions/src/platform/billing.ts.
 */

export type PlatformPayment = PlatformPaymentDoc & { id: string };

export const BILLING_STATE_LABELS: Record<BillingState, string> = {
  none: "Sin fecha de pago",
  ok: "Al corriente",
  due_soon: "Por vencer",
  overdue: "Vencido",
};

export const PAYMENT_STATUS_LABELS: Record<PlatformPaymentStatus, string> = {
  pending: "En revisión",
  approved: "Aprobado",
  rejected: "Rechazado",
};

export const PLATFORM_METHOD_LABELS: Record<PlatformPaymentMethod, string> = {
  transfer: "Transferencia",
  cash: "Efectivo",
  other: "Otro",
  mercadopago: "Tarjeta (Mercado Pago)",
};

/** Day key (YYYY-MM-DD) → "2 de noviembre de 2026". */
export function formatDayKey(key: string | null | undefined, month: "long" | "short" = "long") {
  if (!key) return "—";
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString("es-MX", { day: "numeric", month, year: "numeric" });
}

/** "Vence en 3 días", "Venció hace 2 días"… */
export function describeBillingState(state: BillingState, days: number) {
  if (state === "none") return "Aún no hay un pago registrado";
  if (state === "overdue") return days === 1 ? "Venció ayer" : `Venció hace ${days} días`;
  if (days === 0) return "Vence hoy";
  return days === 1 ? "Vence mañana" : `Vence en ${days} días`;
}

/** Bank details to pay the platform. */
export function usePlatformBillingSettings() {
  const [settings, setSettings] = useState<PlatformBillingSettingsDoc | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "platformBilling", "settings"),
        (snap) => {
          setSettings(snap.exists() ? { ...EMPTY_PAYMENT_INFO, ...(snap.data() as PlatformBillingSettingsDoc) } : null);
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [],
  );
  return { settings, loaded };
}

export async function savePlatformBillingSettings(settings: PlatformBillingSettingsDoc) {
  await setDoc(doc(db, "platformBilling", "settings"), settings);
}

/** One studio's plan + paid-until date (owner or platform team). */
export function useTenantBilling(tenantId: string) {
  const [billing, setBilling] = useState<TenantBillingDoc | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "tenantBilling", tenantId),
        (snap) => {
          setBilling(snap.exists() ? (snap.data() as TenantBillingDoc) : null);
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [tenantId],
  );
  return { billing, loaded };
}

const newestFirst = (a: PlatformPayment, b: PlatformPayment) => b.createdAt.toMillis() - a.createdAt.toMillis();

/** One studio's subscription payments, newest first. */
export function useTenantPayments(tenantId: string) {
  const [payments, setPayments] = useState<PlatformPayment[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        // Sorted here: filtering by studio + ordering would need a composite index.
        query(collection(db, "platformPayments"), where("tenantId", "==", tenantId)),
        (snap) => {
          setPayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PlatformPaymentDoc) })).sort(newestFirst));
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [tenantId],
  );
  return { payments, loaded };
}

// ── Platform team (/superadmin) ──

export interface BillingTenant {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  status: TenantDoc["subscriptionStatus"];
  billing: TenantBillingDoc | null;
}

/** Every studio with its plan, and the latest payments across the platform — live. */
export function usePlatformBilling() {
  const [tenants, setTenants] = useState<Map<string, TenantDoc> | null>(null);
  const [billings, setBillings] = useState<Map<string, TenantBillingDoc> | null>(null);
  const [payments, setPayments] = useState<PlatformPayment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fail = () => setError("No se pudo cargar la información de pagos.");
    const stops = [
      onSnapshot(
        collection(db, "tenants"),
        (snap) => setTenants(new Map(snap.docs.map((d) => [d.id, d.data() as TenantDoc]))),
        fail,
      ),
      onSnapshot(
        collection(db, "tenantBilling"),
        (snap) => setBillings(new Map(snap.docs.map((d) => [d.id, d.data() as TenantBillingDoc]))),
        fail,
      ),
      onSnapshot(
        query(collection(db, "platformPayments"), orderBy("createdAt", "desc"), limit(300)),
        (snap) => setPayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PlatformPaymentDoc) }))),
        fail,
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  const loaded = tenants !== null && billings !== null && payments !== null;
  const rows: BillingTenant[] = loaded
    ? [...tenants.entries()]
        .map(([id, t]) => ({
          id,
          name: t.name,
          slug: t.slug,
          logoUrl: t.branding?.logoUrl ?? null,
          status: t.subscriptionStatus ?? "active",
          billing: billings.get(id) ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "es"))
    : [];
  return { tenants: rows, payments: payments ?? [], loaded, error };
}

/** How many receipts wait for review (the badge on "Pagos" in the platform nav). */
export function usePendingPlatformPayments() {
  const [count, setCount] = useState(0);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "platformPayments"), where("status", "==", "pending")),
        (snap) => setCount(snap.size),
        () => setCount(0),
      ),
    [],
  );
  return count;
}

// ── Actions ──

/** Owner: uploads the transfer receipt (photo or PDF) and reports the payment for review. */
export async function submitSubscriptionPayment(params: {
  tenantId: string;
  file: File;
  amount: number;
  months: number;
  note: string;
}) {
  const { tenantId, file, amount, months, note } = params;
  const isPdf = file.type === "application/pdf";
  const { blob, contentType, extension } = isPdf
    ? { blob: file as Blob, contentType: "application/pdf", extension: "pdf" }
    : await optimizeImage(file);
  const receiptPath = `tenants/${tenantId}/platformReceipts/${Date.now()}.${extension}`;
  await uploadBytes(ref(storage, receiptPath), blob, { contentType });
  await httpsCallable(functions, "submitSubscriptionPayment")({ receiptPath, amount, months, note });
}

/** Owner: creates the monthly card charge in Mercado Pago and returns its checkout link. */
export async function startCardSubscription(payerEmail: string) {
  const result = await httpsCallable<{ payerEmail: string }, { url: string }>(
    functions,
    "startCardSubscription",
  )({ payerEmail });
  return result.data.url;
}

/** Owner: stops the monthly card charge. */
export async function cancelCardSubscription() {
  await httpsCallable(functions, "cancelCardSubscription")({});
}

export async function approveSubscriptionPayment(paymentId: string, paidUntil: string, amount: number) {
  await httpsCallable(functions, "reviewSubscriptionPayment")({ paymentId, approve: true, paidUntil, amount });
}

export async function rejectSubscriptionPayment(paymentId: string, reason: string) {
  await httpsCallable(functions, "reviewSubscriptionPayment")({ paymentId, approve: false, reason });
}

export async function recordSubscriptionPayment(payload: {
  tenantId: string;
  amount: number;
  months: number;
  method: PlatformPaymentMethod;
  paidUntil: string;
  note: string;
}) {
  await httpsCallable(functions, "recordSubscriptionPayment")(payload);
}

export async function saveTenantBilling(payload: {
  tenantId: string;
  planName: string;
  monthlyPrice: number;
  paidUntil: string | null;
}) {
  await httpsCallable(functions, "saveTenantBilling")(payload);
}
