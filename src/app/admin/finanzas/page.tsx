"use client";

import { useEffect, useMemo, useState } from "react";
import { Timestamp, collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { PaymentMethodEditor } from "@/components/admin/PaymentMethodEditor";

import { db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { PAYMENT_METHOD_LABELS, formatMoney, usePendingIntents } from "@/lib/admin/data";
import { folioFor } from "@/lib/payments";
import type {
  BranchDoc,
  ClassTypeDoc,
  PackageDoc,
  PaymentMethod,
  PurchaseIntentDoc,
  SaleDoc,
  ScheduleDoc,
  StudentPassDoc,
  UserDoc,
} from "@/lib/types/firestore";
import { PageHeader } from "@/components/ui/PageHeader";
import { BarList, ColumnChart, Heatmap, StatTile } from "@/components/admin/finance/Charts";
import { cardClass } from "@/components/admin/ui";

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** A sale as the dashboard sees it — ledger entries plus legacy confirmed purchases. */
interface Entry {
  id: string;
  soldAt: Date;
  studentId: string;
  packageId: string;
  packageName: string;
  credits: number;
  amount: number;
  method: PaymentMethod | "unknown";
  source: "counter" | "app";
  branchId: string | null;
  purchaseIntentId: string | null;
}

function monthStart(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function addMonths(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}

function useCollection<T>(build: () => ReturnType<typeof query> | null, deps: unknown[]) {
  const [rows, setRows] = useState<(T & { id: string })[] | null>(null);
  useEffect(() => {
    const q = build();
    if (!q) return;
    setRows(null);
    return onSnapshot(
      q,
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }))),
      () => setRows([]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the query is rebuilt from `deps`
  }, deps);
  return rows;
}

function csvCell(value: string | number) {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export default function FinanzasPage() {
  const { claims } = useAuth();
  if (claims?.role !== "tenant_owner" && claims?.role !== "superadmin") {
    return (
      <div className="flex max-w-xl flex-col gap-2">
        <PageHeader title="Finanzas" />
        <p className="-mt-4 text-sm text-ink-soft">Solo el dueño del estudio puede ver las finanzas.</p>
      </div>
    );
  }
  return <FinanceDashboard />;
}

function FinanceDashboard() {
  const { tenantId } = useTenant();
  const [month, setMonth] = useState(() => monthStart(new Date()));
  const prevMonth = addMonths(month, -1);
  const nextMonth = addMonths(month, 1);
  const isCurrentMonth = month.getTime() === monthStart(new Date()).getTime();
  const rangeKey = month.getTime();

  // ── Data ──
  const sales = useCollection<SaleDoc>(
    () =>
      query(
        collection(db, "tenants", tenantId, "sales"),
        where("soldAt", ">=", Timestamp.fromDate(prevMonth)),
        where("soldAt", "<", Timestamp.fromDate(nextMonth)),
        orderBy("soldAt", "desc"),
      ),
    [tenantId, rangeKey],
  );
  // Purchases confirmed before the ledger existed (no saleId) still count as income.
  const legacyPaid = useCollection<PurchaseIntentDoc>(
    () =>
      query(
        collection(db, "purchaseIntents"),
        where("tenantId", "==", tenantId),
        where("status", "==", "paid"),
        where("createdAt", ">=", Timestamp.fromDate(addMonths(prevMonth, -1))),
        where("createdAt", "<", Timestamp.fromDate(nextMonth)),
        orderBy("createdAt", "desc"),
      ),
    [tenantId, rangeKey],
  );
  const schedules = useCollection<ScheduleDoc>(
    () =>
      query(
        collection(db, "tenants", tenantId, "schedules"),
        where("startAt", ">=", Timestamp.fromDate(month)),
        where("startAt", "<", Timestamp.fromDate(nextMonth)),
        orderBy("startAt", "asc"),
      ),
    [tenantId, rangeKey],
  );
  const activePasses = useCollection<StudentPassDoc>(
    () => query(collection(db, "tenants", tenantId, "studentPasses"), where("status", "==", "active")),
    [tenantId],
  );
  const expiringPasses = useCollection<StudentPassDoc>(
    () =>
      query(
        collection(db, "tenants", tenantId, "studentPasses"),
        where("expiresAt", ">=", Timestamp.fromDate(month)),
        where("expiresAt", "<", Timestamp.fromDate(nextMonth)),
      ),
    [tenantId, rangeKey],
  );
  const packages = useCollection<PackageDoc>(() => collection(db, "tenants", tenantId, "packages"), [tenantId]);
  const classTypes = useCollection<ClassTypeDoc>(
    () => collection(db, "tenants", tenantId, "classTypes"),
    [tenantId],
  );
  const branches = useCollection<BranchDoc>(() => collection(db, "tenants", tenantId, "branches"), [tenantId]);
  const students = useCollection<UserDoc>(
    () => query(collection(db, "users"), where("tenantId", "==", tenantId), where("role", "==", "student")),
    [tenantId],
  );
  const { intents: pending } = usePendingIntents(tenantId);

  const loading = !sales || !legacyPaid || !schedules || !activePasses || !expiringPasses;

  // ── Derived ──
  const packagesById = useMemo(() => new Map((packages ?? []).map((p) => [p.id, p])), [packages]);
  const branchNames = useMemo(() => new Map((branches ?? []).map((b) => [b.id, b.name])), [branches]);
  const studentNames = useMemo(
    () => new Map((students ?? []).map((s) => [s.id, s.displayName || s.email || "Alumno"])),
    [students],
  );
  const creditsPerClass = useMemo(
    () => new Map((classTypes ?? []).map((c) => [c.id, c.requiredCredits || 1])),
    [classTypes],
  );

  const entries: Entry[] = useMemo(() => {
    const fromLedger: Entry[] = (sales ?? []).map((s) => ({
      id: s.id,
      soldAt: s.soldAt.toDate(),
      studentId: s.studentId,
      packageId: s.packageId,
      packageName: s.packageName,
      credits: s.credits,
      amount: s.amount,
      method: s.method,
      source: s.source,
      branchId: s.branchId,
      purchaseIntentId: s.purchaseIntentId,
    }));
    const fromLegacy: Entry[] = (legacyPaid ?? [])
      .filter((i) => !i.saleId)
      .map((i) => ({
        id: `intent-${i.id}`,
        soldAt: (i.resolvedAt ?? i.createdAt).toDate(),
        studentId: i.studentId,
        packageId: i.packageId,
        packageName: i.packageName,
        credits: i.creditAmount,
        amount: i.price,
        method: i.paymentMethod ?? "unknown",
        source: "app",
        branchId: null,
        purchaseIntentId: i.id,
      }));
    return [...fromLedger, ...fromLegacy].sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime());
  }, [sales, legacyPaid]);

  const inMonth = entries.filter((e) => e.soldAt >= month && e.soldAt < nextMonth);
  const inPrev = entries.filter((e) => e.soldAt >= prevMonth && e.soldAt < month);
  const paidInMonth = inMonth.filter((e) => e.method !== "courtesy");
  const revenue = inMonth.reduce((sum, e) => sum + e.amount, 0);
  const prevRevenue = inPrev.reduce((sum, e) => sum + e.amount, 0);
  const salesCount = paidInMonth.length;
  const avgTicket = salesCount ? revenue / salesCount : 0;
  const courtesies = inMonth.length - paidInMonth.length;
  const pendingAmount = pending.reduce((sum, p) => sum + p.price, 0);

  // For a month still in progress, compare against the same days of last month.
  const comparable = isCurrentMonth
    ? inPrev.filter((e) => e.soldAt.getDate() <= new Date().getDate()).reduce((s, e) => s + e.amount, 0)
    : prevRevenue;
  const revenueDelta = (() => {
    if (comparable === 0) return revenue > 0 ? { text: "Primer mes con ventas", direction: "up" as const, good: true } : null;
    const pct = Math.round(((revenue - comparable) / comparable) * 100);
    return {
      text: `${pct > 0 ? "+" : ""}${pct}% vs ${isCurrentMonth ? "mismo punto de" : ""} ${MONTHS[prevMonth.getMonth()]}`.replace("  ", " "),
      direction: pct > 0 ? ("up" as const) : pct < 0 ? ("down" as const) : ("flat" as const),
      good: true,
    };
  })();

  /** Value of one credit of a pass: what was paid for it, else its package's list price. */
  function unitPrice(pass: StudentPassDoc) {
    if (typeof pass.pricePaid === "number") return pass.initialCredits ? pass.pricePaid / pass.initialCredits : 0;
    const pkg = packagesById.get(pass.packageId);
    return pkg && pkg.creditAmount ? pkg.price / pkg.creditAmount : null;
  }

  const now = Date.now();
  const deferred = (activePasses ?? []).reduce(
    (acc, pass) => {
      if (pass.expiresAt.toMillis() <= now || pass.remainingCredits <= 0) return acc;
      const unit = unitPrice(pass);
      acc.credits += pass.remainingCredits;
      if (unit === null) acc.unpriced += pass.remainingCredits;
      else acc.value += unit * pass.remainingCredits;
      return acc;
    },
    { credits: 0, value: 0, unpriced: 0 },
  );
  const expired = (expiringPasses ?? []).reduce(
    (acc, pass) => {
      if (pass.expiresAt.toMillis() > now || pass.remainingCredits <= 0) return acc;
      acc.credits += pass.remainingCredits;
      acc.value += (unitPrice(pass) ?? 0) * pass.remainingCredits;
      return acc;
    },
    { credits: 0, value: 0 },
  );

  const liveSchedules = (schedules ?? []).filter((s) => s.status !== "canceled");
  const seats = liveSchedules.reduce((sum, s) => sum + s.capacity, 0);
  const booked = liveSchedules.reduce((sum, s) => sum + s.bookedCount, 0);
  const occupancy = seats ? Math.round((booked / seats) * 100) : 0;
  const creditsUsed = liveSchedules
    .filter((s) => s.startAt.toMillis() <= now)
    .reduce((sum, s) => sum + s.bookedCount * (creditsPerClass.get(s.classTypeId) ?? 1), 0);

  // Revenue per day of the month.
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const perDay = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, value: 0 }));
  inMonth.forEach((e) => (perDay[e.soldAt.getDate() - 1]!.value += e.amount));

  function groupBy(key: (e: Entry) => string, label: (k: string) => string) {
    const map = new Map<string, { value: number; count: number }>();
    for (const e of inMonth) {
      const k = key(e);
      const row = map.get(k) ?? { value: 0, count: 0 };
      row.value += e.amount;
      row.count += 1;
      map.set(k, row);
    }
    return [...map.entries()]
      .map(([k, r]) => ({
        key: k,
        label: label(k),
        value: r.value,
        detail: `${r.count} ${r.count === 1 ? "venta" : "ventas"}`,
      }))
      .sort((a, b) => b.value - a.value);
  }
  const byPackage = groupBy(
    (e) => e.packageName,
    (k) => k,
  );
  const byMethod = groupBy(
    (e) => e.method,
    (k) => (k === "unknown" ? "Sin registrar" : PAYMENT_METHOD_LABELS[k as PaymentMethod]),
  );
  const byBranch = groupBy(
    (e) => e.branchId ?? (e.source === "app" ? "app" : "none"),
    (k) => (k === "app" ? "App (sin sede)" : k === "none" ? "Sin sede" : (branchNames.get(k) ?? "Sede eliminada")),
  );

  // Occupancy heatmap: weekday × start hour.
  const heat = new Map<string, { booked: number; capacity: number; classes: number }>();
  const hours = new Set<number>();
  for (const s of liveSchedules) {
    const start = s.startAt.toDate();
    const weekday = (start.getDay() + 6) % 7;
    hours.add(start.getHours());
    const k = `${weekday}-${start.getHours()}`;
    const cell = heat.get(k) ?? { booked: 0, capacity: 0, classes: 0 };
    cell.booked += s.bookedCount;
    cell.capacity += s.capacity;
    cell.classes += 1;
    heat.set(k, cell);
  }
  const hourRows = [...hours].sort((a, b) => a - b).map((h) => ({ key: String(h), label: `${String(h).padStart(2, "0")}:00` }));

  function exportCsv() {
    const header = ["Fecha", "Alumno", "Paquete", "Créditos", "Monto", "Método", "Origen", "Sede", "Folio"];
    const rows = inMonth.map((e) => [
      e.soldAt.toLocaleString("es-MX"),
      studentNames.get(e.studentId) ?? "Alumno",
      e.packageName,
      e.credits,
      e.amount,
      e.method === "unknown" ? "Sin registrar" : PAYMENT_METHOD_LABELS[e.method],
      e.source === "app" ? "App" : "Mostrador",
      e.branchId ? (branchNames.get(e.branchId) ?? "") : "",
      e.purchaseIntentId ? folioFor(e.purchaseIntentId) : "",
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ventas-${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const navButton =
    "flex h-10 w-10 items-center justify-center rounded-xl border border-ink/[0.12] bg-white text-ink hover:bg-[#F7F6F3] disabled:opacity-40";

  return (
    <div className={`flex flex-col gap-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
      <PageHeader
        title="Finanzas"
        description="Lo que cobraste, lo que tus alumnos aún tienen por usar y qué tan llenas van tus clases."
      />

      {/* Filters: one row above everything they scope. */}
      <div className="-mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button onClick={() => setMonth(addMonths(month, -1))} aria-label="Mes anterior" className={navButton}>
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
          <span className="min-w-[150px] px-2 text-center text-sm font-semibold capitalize text-ink">
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </span>
          <button
            onClick={() => setMonth(addMonths(month, 1))}
            disabled={isCurrentMonth}
            aria-label="Mes siguiente"
            className={navButton}
          >
            <ChevronRight className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
          {!isCurrentMonth && (
            <button
              onClick={() => setMonth(monthStart(new Date()))}
              className="h-10 rounded-xl border border-ink/[0.12] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]"
            >
              Este mes
            </button>
          )}
        </div>
        <button
          onClick={exportCsv}
          disabled={inMonth.length === 0}
          className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-40"
        >
          <Download className="h-4 w-4" strokeWidth={2} />
          Exportar ventas (CSV)
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="Cobrado" value={formatMoney(Math.round(revenue))} delta={revenueDelta} />
        <StatTile
          label="Ventas"
          value={String(salesCount)}
          hint={`Ticket promedio ${formatMoney(Math.round(avgTicket))}${courtesies ? ` · ${courtesies} cortesía${courtesies === 1 ? "" : "s"}` : ""}`}
        />
        <StatTile
          label="Por confirmar"
          value={formatMoney(pendingAmount)}
          hint={pending.length ? `${pending.length} solicitud${pending.length === 1 ? "" : "es"} en Pagos` : "Todo al día"}
        />
        <StatTile
          label="Créditos por usar"
          value={formatMoney(Math.round(deferred.value))}
          hint={`${deferred.credits} créditos vigentes que ya cobraste${deferred.unpriced ? ` (${deferred.unpriced} sin precio)` : ""}`}
        />
        <StatTile
          label="Ocupación del mes"
          value={`${occupancy}%`}
          hint={`${booked} de ${seats} lugares · ${creditsUsed} créditos usados`}
        />
        <StatTile
          label="Créditos vencidos"
          value={formatMoney(Math.round(expired.value))}
          hint={`${expired.credits} créditos que no se usaron este mes`}
        />
      </div>

      <section className={`flex flex-col gap-4 p-5 ${cardClass}`}>
        <div className="flex flex-col gap-0.5">
          <h2 className="text-xl font-semibold text-ink">Cobrado por día</h2>
          <p className="text-[13px] text-ink-soft">
            {MONTHS[month.getMonth()]} · total {formatMoney(Math.round(revenue))}
          </p>
        </div>
        <ColumnChart
          formatValue={(v) => formatMoney(Math.round(v))}
          data={perDay.map((d) => ({
            key: String(d.day),
            label: `${d.day} de ${MONTHS[month.getMonth()]}`,
            tick: d.day === 1 || d.day % 5 === 0 ? String(d.day) : undefined,
            value: d.value,
          }))}
        />
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        {[
          { title: "Por paquete", rows: byPackage },
          { title: "Por método de pago", rows: byMethod },
          { title: "Por sede", rows: byBranch },
        ].map(({ title, rows }) => (
          <section key={title} className={`flex flex-col gap-4 p-5 ${cardClass}`}>
            <h2 className="text-lg font-semibold text-ink">{title}</h2>
            <BarList rows={rows} formatValue={(v) => formatMoney(Math.round(v))} />
          </section>
        ))}
      </div>

      <section className={`flex flex-col gap-4 p-5 ${cardClass}`}>
        <div className="flex flex-col gap-0.5">
          <h2 className="text-xl font-semibold text-ink">Ocupación por horario</h2>
          <p className="text-[13px] text-ink-soft">
            Qué tan llenas van tus clases por día y hora en {MONTHS[month.getMonth()]}. Las celdas vacías no tienen clases.
          </p>
        </div>
        {hourRows.length === 0 ? (
          <p className="text-sm text-ink-faint">No hay clases programadas en este mes.</p>
        ) : (
          <Heatmap
            rows={hourRows}
            columns={WEEKDAYS.map((label, i) => ({ key: String(i), label }))}
            legend={["Vacía", "Llena"]}
            cell={(hour, weekday) => {
              const c = heat.get(`${weekday}-${hour}`);
              if (!c || !c.capacity) return null;
              const ratio = c.booked / c.capacity;
              return {
                ratio,
                tip: `${Math.round(ratio * 100)}% · ${c.booked}/${c.capacity} en ${c.classes} clase${c.classes === 1 ? "" : "s"}`,
              };
            }}
          />
        )}
      </section>

      <section className={`flex flex-col gap-3 p-5 ${cardClass}`}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold text-ink">Ventas del mes</h2>
          <span className="text-[13px] text-ink-faint">{inMonth.length} registros</span>
        </div>
        {inMonth.length === 0 ? (
          <p className="text-sm text-ink-faint">Sin ventas en este mes.</p>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-[0.04em] text-ink-faint">
                  <th className="px-2 py-2 font-semibold">Fecha</th>
                  <th className="px-2 py-2 font-semibold">Alumno</th>
                  <th className="px-2 py-2 font-semibold">Paquete</th>
                  <th className="px-2 py-2 font-semibold">Método</th>
                  <th className="px-2 py-2 font-semibold">Origen</th>
                  <th className="px-2 py-2 text-right font-semibold">Monto</th>
                </tr>
              </thead>
              <tbody>
                {inMonth.map((e) => (
                  <tr key={e.id} className="border-t border-ink/[0.06]">
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums text-ink-soft">
                      {e.soldAt.toLocaleDateString("es-MX", { day: "numeric", month: "short" })}
                    </td>
                    <td className="px-2 py-2.5 font-medium text-ink">{studentNames.get(e.studentId) ?? "Alumno"}</td>
                    <td className="px-2 py-2.5 text-ink-soft">
                      {e.packageName} · {e.credits} cr.
                    </td>
                    <td className="px-2 py-1.5">
                      <PaymentMethodEditor
                        method={e.method === "unknown" ? null : e.method}
                        saleId={e.id.startsWith("intent-") ? null : e.id}
                        purchaseIntentId={e.purchaseIntentId}
                        subtitle={`${studentNames.get(e.studentId) ?? "Alumno"} · ${e.packageName}`}
                      />
                    </td>
                    <td className="px-2 py-2.5 text-ink-soft">
                      {e.source === "app" ? "App" : "Mostrador"}
                      {e.branchId && branchNames.get(e.branchId) ? ` · ${branchNames.get(e.branchId)}` : ""}
                    </td>
                    <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(e.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs leading-normal text-ink-faint">
        Montos tal como se cobraron (con IVA si lo incluyes en tus precios). Las ventas en mostrador y los pagos
        confirmados desde hoy guardan método y sede; los créditos dados antes de este módulo no tienen precio y no
        aparecen en “Cobrado”.
      </p>
    </div>
  );
}
