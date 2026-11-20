"use client";

import { useCallback, useEffect, useState } from "react";

import { auth, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import type { SubscriptionStatus, UserRole } from "@/lib/types/firestore";

/**
 * Platform panel (/superadmin) data. Everything comes from the superadmin-only callables
 * in functions/src/platform/platform.ts — the client never queries across studios.
 * Dates arrive as epoch millis; money in MXN; demo data is already excluded.
 */

export interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  status: SubscriptionStatus;
  statusNote: string | null;
  /** Absent on rows from before this field existed. */
  plan?: "founder" | "free" | "pro" | "premium" | null;
  createdAt: number | null;
  students: number;
  demoStudents: number;
  manualProfiles: number;
  staff: number;
  branches: number;
  activePasses: number;
  activeStudents30: number;
  bookings30: number;
  bookingsPrev30: number;
  upcomingClasses: number;
  sales30: number;
  salesPrev30: number;
  salesCount30: number;
  salesTotal: number;
  pendingIntents: number;
  lastActivityAt: number | null;
  owner: { uid: string; name: string; email: string } | null;
}

export interface PlatformAuditRow {
  id: string;
  action: "status_changed" | "entered_tenant" | string;
  tenantId: string | null;
  details: Record<string, unknown>;
  byEmail: string;
  at: number;
}

export interface Series {
  key: string;
  value: number;
}

export interface PlatformOverview {
  generatedAt: number;
  totals: {
    tenants: number;
    byStatus: Record<SubscriptionStatus, number>;
    withActivity30: number;
    newTenants30: number;
    students: number;
    activeStudents30: number;
    bookings30: number;
    bookingsPrev30: number;
    sales30: number;
    salesPrev30: number;
    salesCount30: number;
    salesTotal: number;
    pendingIntents: number;
    accounts: number;
    signups30: number;
  };
  bookingsByDay: Series[];
  signupsByDay: Series[];
  tenantsByMonth: Series[];
  salesByMonth: Series[];
  tenants: PlatformTenantRow[];
  audit: PlatformAuditRow[];
}

export interface PlatformPerson {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  hasAccount: boolean;
  demo: boolean;
  credits: number;
  createdAt: number | null;
  lastSignInAt: number | null;
}

export interface TenantDetail {
  tenant: PlatformTenantRow & {
    statusChangedAt: number | null;
    contactEmail: string;
    whatsapp: string;
    branchNames: string[];
  };
  bookingsByDay: Series[];
  salesByMonth: Series[];
  team: PlatformPerson[];
  students: PlatformPerson[];
  audit: PlatformAuditRow[];
}

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: "Activo",
  past_due: "Pago pendiente",
  canceled: "Suspendido",
};

export const STATUS_HINTS: Record<SubscriptionStatus, string> = {
  active: "Funciona con normalidad.",
  past_due: "Funciona, pero el panel muestra un aviso de pago pendiente.",
  canceled: "El panel queda bloqueado y el estudio no recibe reservas.",
};

export const ROLE_LABELS: Record<UserRole, string> = {
  superadmin: "Superadmin",
  tenant_owner: "Dueño(a)",
  staff: "Staff",
  instructor: "Instructor(a)",
  student: "Alumno",
};

function useCallable<T>(name: string, payload: unknown, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(payload ?? null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await httpsCallable<unknown, T>(functions, name)(JSON.parse(key));
      setData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar la información.");
    } finally {
      setLoading(false);
    }
  }, [name, key]);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  return { data, error, loading, reload };
}

export function usePlatformOverview() {
  return useCallable<PlatformOverview>("getPlatformOverview", null);
}

export function useTenantDetail(tenantId: string) {
  return useCallable<TenantDetail>("getTenantDetail", { tenantId }, Boolean(tenantId));
}

/** Deletes a studio with everything in it (data, files, accounts). `confirmName` must match its name. */
export async function deleteTenant(tenantId: string, confirmName: string) {
  await httpsCallable(functions, "deleteTenant", { timeout: 540_000 })({ tenantId, confirmName });
}

export async function deleteDemoRequest(requestId: string) {
  await httpsCallable(functions, "deleteDemoRequest")({ requestId });
}

/** Removes a subscription payment record (doesn't move "pagado hasta"). */
export async function deletePlatformPayment(paymentId: string) {
  await httpsCallable(functions, "deletePlatformPayment")({ paymentId });
}

export async function setTenantStatus(tenantId: string, status: SubscriptionStatus, note: string) {
  await httpsCallable(functions, "setTenantStatus")({ tenantId, status, note });
}

/** Opens (or with `null`, leaves) a studio's /admin as its owner. Refreshes the token so the new claims apply now. */
export async function enterTenant(tenantId: string | null) {
  await httpsCallable(functions, "enterTenant")({ tenantId });
  await auth.currentUser?.getIdToken(true);
}

// ── Formatting ──

export function formatCount(value: number) {
  return value.toLocaleString("es-MX");
}

export function formatDate(ms: number | null) {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
}

/** "hoy", "hace 3 días", "hace 2 meses". */
export function formatAgo(ms: number | null, now = Date.now()) {
  if (!ms) return "Sin actividad";
  const days = Math.floor((now - ms) / 86_400_000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 30) return `Hace ${days} días`;
  const months = Math.floor(days / 30);
  return months === 1 ? "Hace 1 mes" : `Hace ${months} meses`;
}

/** Signed change vs the previous period for StatTile. */
export function delta(current: number, previous: number, good = true) {
  if (previous === 0 && current === 0) return null;
  if (previous === 0) return { text: "nuevo vs 30 días previos", direction: "up" as const, good };
  const pct = Math.round(((current - previous) / previous) * 100);
  return {
    text: `${Math.abs(pct)}% vs 30 días previos`,
    direction: pct > 0 ? ("up" as const) : pct < 0 ? ("down" as const) : ("flat" as const),
    good,
  };
}

/** Day key (YYYY-MM-DD) → "12 sep". */
export function dayLabel(key: string) {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

/** Month key (YYYY-MM) → "sep 2026". */
export function monthLabel(key: string, withYear = true) {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString(
    "es-MX",
    withYear ? { month: "short", year: "numeric" } : { month: "short" },
  );
}

/** Axis labels for counts: whole numbers only. */
export function countTick(value: number) {
  return Number.isInteger(value) ? String(value) : "";
}
