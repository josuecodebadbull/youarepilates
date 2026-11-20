import { HttpsError, onCall } from "firebase-functions/v2/https";
import type { DocumentReference } from "firebase-admin/firestore";
import type { UserRecord } from "firebase-admin/auth";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { requireSuperAdmin } from "../lib/authz";
import type { AuthClaims, SubscriptionStatus, TenantDoc, UserDoc } from "../lib/types";
import { PLANS, tenantPlan } from "./plans";

/**
 * Platform panel (/superadmin) for the YouArePilates team: cross-studio numbers and
 * studio management. Everything goes through these callables (Admin SDK) — the client
 * never queries across tenants, and the audit log is server-only.
 *
 * Numbers exclude demo data (students flagged `demo: true` and everything they did),
 * so a studio that only ran "Generar datos de demostración" shows as empty, not busy.
 * Per-studio docs are read with `select()` (a few fields each); fine for hundreds of
 * studios. Past that, move these counters into a nightly rollup.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = "America/Mexico_City";
const STAFF_ROLES = ["tenant_owner", "staff", "instructor"];
const STATUSES: SubscriptionStatus[] = ["active", "past_due", "canceled"];

const dayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const monthKey = (ms: number) => dayKey.format(ms).slice(0, 7);

/** The last `days` calendar days (Mexico time), oldest first, as YYYY-MM-DD. */
function lastDays(days: number, now: number): string[] {
  return Array.from({ length: days }, (_, i) => dayKey.format(now - (days - 1 - i) * DAY_MS));
}

function lastMonths(months: number, now: number): string[] {
  const [y, m] = monthKey(now).split("-").map(Number) as [number, number];
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (months - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

function countBy(keys: string[], values: string[]) {
  const counts = new Map(keys.map((k) => [k, 0]));
  for (const v of values) if (counts.has(v)) counts.set(v, counts.get(v)! + 1);
  return keys.map((key) => ({ key, value: counts.get(key)! }));
}

/** `by: null` = done by the system (scheduled job), not a person. */
export async function audit(
  by: string | null,
  action: string,
  tenantId: string | null,
  details: Record<string, unknown> = {},
) {
  const actor = by ? await adminAuth.getUser(by).catch(() => null) : null;
  await adminDb.collection("platformAudit").add({
    action,
    tenantId,
    details,
    by,
    byEmail: by ? (actor?.email ?? "") : "Automático",
    at: Timestamp.now(),
  });
}

async function allAuthUsers(): Promise<UserRecord[]> {
  const users: UserRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await adminAuth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

interface TenantStats {
  students: number;
  demoStudents: number;
  manualProfiles: number;
  staff: number;
  branches: number;
  activePasses: number;
  activeStudents30: number;
  bookings30: number;
  bookingsPrev30: number;
  bookingDays: string[];
  upcomingClasses: number;
  sales30: number;
  salesPrev30: number;
  salesCount30: number;
  salesTotal: number;
  salesByMonth: Map<string, number>;
  pendingIntents: number;
  lastActivityAt: number | null;
  owner: { uid: string; name: string; email: string } | null;
}

async function tenantStats(tenantRef: DocumentReference, now: number): Promise<TenantStats> {
  const since30 = now - 30 * DAY_MS;
  const since60 = now - 60 * DAY_MS;
  const [studentsSnap, staffSnap, branches, activePasses, upcoming, bookingsSnap, salesSnap, pendingSnap] =
    await Promise.all([
      adminDb
        .collection("users")
        .where("tenantId", "==", tenantRef.id)
        .where("role", "==", "student")
        .select("demo", "hasAccount")
        .get(),
      adminDb
        .collection("users")
        .where("tenantId", "==", tenantRef.id)
        .where("role", "in", STAFF_ROLES)
        .select("role", "displayName", "email")
        .get(),
      tenantRef.collection("branches").count().get(),
      tenantRef.collection("studentPasses").where("status", "==", "active").select("studentId").get(),
      tenantRef.collection("schedules").where("startAt", ">=", Timestamp.fromMillis(now)).select("status").get(),
      tenantRef
        .collection("bookings")
        .where("createdAt", ">=", Timestamp.fromMillis(since60))
        .select("createdAt", "studentId", "status")
        .get(),
      tenantRef.collection("sales").select("amount", "studentId", "soldAt").get(),
      adminDb
        .collection("purchaseIntents")
        .where("tenantId", "==", tenantRef.id)
        .where("status", "==", "pending")
        .select("studentId")
        .get(),
    ]);

  const demoIds = new Set(studentsSnap.docs.filter((d) => d.get("demo") === true).map((d) => d.id));
  const real = <T extends { get(field: string): unknown }>(doc: T) => !demoIds.has(doc.get("studentId") as string);

  let bookings30 = 0;
  let bookingsPrev30 = 0;
  const bookingDays: string[] = [];
  const active = new Set<string>();
  let lastActivityAt: number | null = null;
  for (const doc of bookingsSnap.docs.filter(real)) {
    const at = (doc.get("createdAt") as Timestamp).toMillis();
    lastActivityAt = Math.max(lastActivityAt ?? 0, at);
    if (at >= since30) {
      bookings30++;
      bookingDays.push(dayKey.format(at));
      if (doc.get("status") !== "canceled") active.add(doc.get("studentId") as string);
    } else {
      bookingsPrev30++;
    }
  }

  let sales30 = 0;
  let salesPrev30 = 0;
  let salesCount30 = 0;
  let salesTotal = 0;
  const salesByMonth = new Map<string, number>();
  for (const doc of salesSnap.docs.filter(real)) {
    const amount = Number(doc.get("amount")) || 0;
    const at = (doc.get("soldAt") as Timestamp).toMillis();
    salesTotal += amount;
    salesByMonth.set(monthKey(at), (salesByMonth.get(monthKey(at)) ?? 0) + amount);
    lastActivityAt = Math.max(lastActivityAt ?? 0, at);
    if (at >= since30) {
      sales30 += amount;
      salesCount30++;
    } else if (at >= since60) {
      salesPrev30 += amount;
    }
  }

  const ownerDoc = staffSnap.docs.find((d) => d.get("role") === "tenant_owner");
  return {
    students: studentsSnap.size - demoIds.size,
    demoStudents: demoIds.size,
    manualProfiles: studentsSnap.docs.filter((d) => d.get("hasAccount") === false && !demoIds.has(d.id)).length,
    staff: staffSnap.size,
    branches: branches.data().count,
    activePasses: activePasses.docs.filter(real).length,
    activeStudents30: active.size,
    bookings30,
    bookingsPrev30,
    bookingDays,
    upcomingClasses: upcoming.docs.filter((d) => d.get("status") === "scheduled").length,
    sales30,
    salesPrev30,
    salesCount30,
    salesTotal,
    salesByMonth,
    pendingIntents: pendingSnap.docs.filter(real).length,
    lastActivityAt,
    owner: ownerDoc
      ? {
          uid: ownerDoc.id,
          name: (ownerDoc.get("displayName") as string) ?? "",
          email: (ownerDoc.get("email") as string) ?? "",
        }
      : null,
  };
}

function tenantRow(id: string, tenant: TenantDoc, stats: TenantStats) {
  const { bookingDays: _days, salesByMonth: _months, ...numbers } = stats;
  return {
    id,
    name: tenant.name,
    slug: tenant.slug,
    logoUrl: tenant.branding?.logoUrl ?? null,
    status: tenant.subscriptionStatus ?? "active",
    statusNote: tenant.statusNote ?? null,
    plan: tenantPlan(tenant),
    createdAt: tenant.createdAt?.toMillis() ?? null,
    ...numbers,
  };
}

async function recentAudit(tenantId?: string, limit = 20) {
  let query = adminDb.collection("platformAudit").orderBy("at", "desc").limit(limit);
  if (tenantId) query = adminDb.collection("platformAudit").where("tenantId", "==", tenantId).limit(100);
  const snap = await query.get();
  const rows = snap.docs.map((d) => ({
    id: d.id,
    action: d.get("action") as string,
    tenantId: (d.get("tenantId") as string | null) ?? null,
    details: (d.get("details") as Record<string, unknown>) ?? {},
    byEmail: (d.get("byEmail") as string) ?? "",
    at: (d.get("at") as Timestamp).toMillis(),
  }));
  // The per-tenant query can't orderBy without a composite index; sort here instead.
  return rows.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Everything the platform dashboard and the studios table need, in one call. */
export const getPlatformOverview = onCall({ timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  requireSuperAdmin(request);
  const now = Date.now();

  const [tenantsSnap, authUsers, auditRows] = await Promise.all([
    adminDb.collection("tenants").get(),
    allAuthUsers(),
    recentAudit(),
  ]);
  const rows = await Promise.all(
    tenantsSnap.docs.map(async (doc) => {
      const stats = await tenantStats(doc.ref, now);
      return {
        row: tenantRow(doc.id, doc.data() as TenantDoc, stats),
        days: stats.bookingDays,
        months: stats.salesByMonth,
      };
    }),
  );

  const days = lastDays(30, now);
  const months = lastMonths(12, now);
  const sum = (pick: (r: (typeof rows)[number]["row"]) => number) => rows.reduce((acc, r) => acc + pick(r.row), 0);
  const signupTimes = authUsers.map((u) => Date.parse(u.metadata.creationTime));

  const salesByMonth = new Map<string, number>();
  for (const r of rows) for (const [m, v] of r.months) salesByMonth.set(m, (salesByMonth.get(m) ?? 0) + v);

  return {
    generatedAt: now,
    totals: {
      tenants: rows.length,
      byStatus: Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.row.status === s).length])),
      withActivity30: rows.filter((r) => r.row.bookings30 > 0 || r.row.sales30 > 0).length,
      newTenants30: rows.filter((r) => (r.row.createdAt ?? 0) >= now - 30 * DAY_MS).length,
      students: sum((r) => r.students),
      activeStudents30: sum((r) => r.activeStudents30),
      bookings30: sum((r) => r.bookings30),
      bookingsPrev30: sum((r) => r.bookingsPrev30),
      sales30: sum((r) => r.sales30),
      salesPrev30: sum((r) => r.salesPrev30),
      salesCount30: sum((r) => r.salesCount30),
      salesTotal: sum((r) => r.salesTotal),
      pendingIntents: sum((r) => r.pendingIntents),
      accounts: authUsers.length,
      signups30: signupTimes.filter((t) => t >= now - 30 * DAY_MS).length,
    },
    bookingsByDay: countBy(
      days,
      rows.flatMap((r) => r.days),
    ),
    signupsByDay: countBy(
      days,
      signupTimes.map((t) => dayKey.format(t)),
    ),
    tenantsByMonth: countBy(
      months,
      rows.map((r) => (r.row.createdAt ? monthKey(r.row.createdAt) : "")),
    ),
    salesByMonth: months.map((key) => ({ key, value: salesByMonth.get(key) ?? 0 })),
    tenants: rows.map((r) => r.row),
    audit: auditRows,
  };
});

/** One studio in depth: numbers, team, students and its audit trail. */
export const getTenantDetail = onCall<{ tenantId: string }>({ timeoutSeconds: 60 }, async (request) => {
  requireSuperAdmin(request);
  const tenantId = request.data?.tenantId;
  if (!tenantId || typeof tenantId !== "string") {
    throw new HttpsError("invalid-argument", "tenantId es requerido.");
  }
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantSnap = await tenantRef.get();
  if (!tenantSnap.exists) {
    throw new HttpsError("not-found", "El estudio no existe.");
  }
  const tenant = tenantSnap.data() as TenantDoc;
  const now = Date.now();

  const [stats, usersSnap, branchesSnap, passesSnap, auditRows] = await Promise.all([
    tenantStats(tenantRef, now),
    adminDb.collection("users").where("tenantId", "==", tenantId).get(),
    tenantRef.collection("branches").select("name").get(),
    tenantRef.collection("studentPasses").where("status", "==", "active").select("studentId", "remainingCredits").get(),
    recentAudit(tenantId, 30),
  ]);

  // Sign-up date and last sign-in come from Firebase Auth (manual profiles have none).
  const users = usersSnap.docs.map((d) => ({ id: d.id, ...(d.data() as UserDoc & { demo?: boolean }) }));
  const withAccount = users.filter((u) => u.hasAccount !== false && !u.demo);
  const authInfo = new Map<string, UserRecord>();
  for (let i = 0; i < withAccount.length; i += 100) {
    const result = await adminAuth.getUsers(withAccount.slice(i, i + 100).map((u) => ({ uid: u.id })));
    result.users.forEach((u) => authInfo.set(u.uid, u));
  }
  const credits = new Map<string, number>();
  passesSnap.docs.forEach((d) =>
    credits.set(d.get("studentId"), (credits.get(d.get("studentId")) ?? 0) + (Number(d.get("remainingCredits")) || 0)),
  );

  const person = (u: (typeof users)[number]) => {
    const record = authInfo.get(u.id);
    return {
      id: u.id,
      name: u.displayName ?? "",
      email: u.email ?? "",
      phone: u.phone ?? "",
      role: u.role,
      hasAccount: u.hasAccount !== false,
      demo: u.demo === true,
      credits: credits.get(u.id) ?? 0,
      createdAt: record ? Date.parse(record.metadata.creationTime) : null,
      lastSignInAt: record?.metadata.lastSignInTime ? Date.parse(record.metadata.lastSignInTime) : null,
    };
  };

  // Contact fields live in parts of the tenant doc the functions types don't model.
  const contact = tenant as TenantDoc & {
    profile?: { email?: string; whatsapp?: string };
    paymentInfo?: { whatsapp?: string };
  };
  const months = lastMonths(6, now);
  return {
    tenant: {
      ...tenantRow(tenantId, tenant, stats),
      statusChangedAt: tenant.statusChangedAt?.toMillis() ?? null,
      contactEmail: contact.profile?.email ?? "",
      whatsapp: contact.paymentInfo?.whatsapp || contact.profile?.whatsapp || "",
      branchNames: branchesSnap.docs.map((d) => (d.get("name") as string) ?? ""),
    },
    bookingsByDay: countBy(lastDays(30, now), stats.bookingDays),
    salesByMonth: months.map((key) => ({ key, value: stats.salesByMonth.get(key) ?? 0 })),
    team: users.filter((u) => STAFF_ROLES.includes(u.role)).map(person),
    students: users
      .filter((u) => u.role === "student" && !u.demo)
      .map(person)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
    audit: auditRows,
  };
});

/** Active / pago pendiente / suspendido. A suspended studio can't use its panel or take bookings. */
export const setTenantStatus = onCall<{ tenantId: string; status: SubscriptionStatus; note?: string }>(
  async (request) => {
    const uid = requireSuperAdmin(request);
    const { tenantId, status } = request.data ?? ({} as { tenantId: string; status: SubscriptionStatus });
    if (!tenantId || !STATUSES.includes(status)) {
      throw new HttpsError("invalid-argument", "tenantId y un estado válido son requeridos.");
    }
    const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 300) : "";
    const ref = adminDb.collection("tenants").doc(tenantId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new HttpsError("not-found", "El estudio no existe.");
    }
    const plan = tenantPlan(snap.data() as TenantDoc);
    if (status === "canceled" && plan && !PLANS[plan].suspendable) {
      throw new HttpsError(
        "failed-precondition",
        `Los estudios en plan ${PLANS[plan].name} no se suspenden: solo reciben recordatorios de pago.`,
      );
    }
    const previous = (snap.data() as TenantDoc).subscriptionStatus ?? "active";
    await ref.update({ subscriptionStatus: status, statusNote: note || null, statusChangedAt: Timestamp.now() });
    await audit(uid, "status_changed", tenantId, { from: previous, to: status, note });
    return { ok: true };
  },
);

/**
 * "Entrar al estudio": points the caller's own claims at a studio so /admin opens it
 * with owner powers (superadmin role is kept). `tenantId: null` leaves it. The client
 * must refresh its ID token afterwards.
 */
export const enterTenant = onCall<{ tenantId: string | null }>(async (request) => {
  const uid = requireSuperAdmin(request);
  const tenantId = request.data?.tenantId ?? null;
  if (tenantId !== null) {
    if (typeof tenantId !== "string" || !(await adminDb.collection("tenants").doc(tenantId).get()).exists) {
      throw new HttpsError("not-found", "El estudio no existe.");
    }
  }
  const claims: AuthClaims = { tenantId, role: "superadmin", branchIds: [] };
  await adminAuth.setCustomUserClaims(uid, claims);
  if (tenantId) await audit(uid, "entered_tenant", tenantId);
  return { ok: true };
});
