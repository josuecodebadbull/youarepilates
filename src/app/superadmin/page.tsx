"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";

import { BarList, ColumnChart, StatTile } from "@/components/admin/finance/Charts";
import { PageHead } from "@/components/superadmin/SuperShell";
import { AuditList, LoadError, Section, StatusBadge, TenantAvatar } from "@/components/superadmin/parts";
import { formatMoney } from "@/lib/admin/data";
import {
  countTick,
  dayLabel,
  delta,
  formatAgo,
  formatCount,
  monthLabel,
  usePlatformOverview,
  type PlatformTenantRow,
  type Series,
} from "@/lib/platform";

const DAY_MS = 86_400_000;

/** Every 5th day gets a tick so 30 columns stay readable. */
function dailySeries(series: Series[]) {
  return series.map((d, i) => ({
    key: d.key,
    label: dayLabel(d.key),
    tick: i % 5 === 0 ? dayLabel(d.key) : undefined,
    value: d.value,
  }));
}

function monthlySeries(series: Series[]) {
  return series.map((d, i) => ({
    key: d.key,
    label: monthLabel(d.key),
    tick: i % 2 === 0 ? monthLabel(d.key, false) : undefined,
    value: d.value,
  }));
}

/** Why a studio needs a look, most urgent first. */
function attentionReasons(t: PlatformTenantRow, now: number): string[] {
  const reasons: string[] = [];
  if (t.status === "canceled") reasons.push("Suspendido");
  if (t.status === "past_due") reasons.push("Pago pendiente");
  const ageDays = t.createdAt ? (now - t.createdAt) / DAY_MS : Infinity;
  if (t.bookings30 === 0 && t.sales30 === 0 && ageDays > 14 && t.status !== "canceled") {
    reasons.push("Sin actividad en 30 días");
  }
  if (t.students === 0 && ageDays > 7) reasons.push("Sin alumnos");
  if (t.pendingIntents >= 3) reasons.push(`${t.pendingIntents} pagos por revisar`);
  if (t.manualProfiles > 0) reasons.push(`${t.manualProfiles} alumnos sin cuenta`);
  return reasons;
}

export default function PlatformOverviewPage() {
  const { data, error, loading, reload } = usePlatformOverview();
  const now = data?.generatedAt ?? Date.now();

  const tenantNames = useMemo(() => new Map((data?.tenants ?? []).map((t) => [t.id, t.name])), [data]);
  const attention = useMemo(
    () =>
      (data?.tenants ?? [])
        .map((t) => ({ tenant: t, reasons: attentionReasons(t, now) }))
        .filter((r) => r.reasons.length > 0)
        .slice(0, 8),
    [data, now],
  );

  const refresh = (
    <button
      onClick={() => void reload()}
      disabled={loading}
      className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-60"
    >
      <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} strokeWidth={2} />
      Actualizar
    </button>
  );

  if (error && !data) {
    return (
      <>
        <PageHead title="Plataforma" />
        <LoadError message={error} onRetry={() => void reload()} />
      </>
    );
  }

  if (!data) {
    return (
      <>
        <PageHead title="Plataforma" subtitle="Calculando números de todos los estudios…" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-[112px] animate-pulse rounded-[20px] bg-white" />
          ))}
        </div>
      </>
    );
  }

  const { totals } = data;
  const topStudios = [...data.tenants]
    .filter((t) => t.bookings30 > 0)
    .sort((a, b) => b.bookings30 - a.bookings30)
    .slice(0, 8)
    .map((t) => ({
      key: t.id,
      label: t.name,
      value: t.bookings30,
      detail: `${formatCount(t.activeStudents30)} alumnos activos · ${formatMoney(t.sales30)}`,
    }));

  return (
    <>
      <PageHead
        title="Plataforma"
        subtitle={`Todos los estudios, sin datos de demostración · actualizado ${new Date(data.generatedAt).toLocaleTimeString("es-MX", { timeStyle: "short" })}`}
        actions={refresh}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Estudios"
          value={formatCount(totals.tenants)}
          hint={`${totals.byStatus.active ?? 0} activos · ${totals.withActivity30} con actividad`}
        />
        <StatTile
          label="Alumnos"
          value={formatCount(totals.students)}
          hint={`${formatCount(totals.activeStudents30)} reservaron en 30 días`}
        />
        <StatTile
          label="Reservas · 30 días"
          value={formatCount(totals.bookings30)}
          delta={delta(totals.bookings30, totals.bookingsPrev30)}
        />
        <StatTile
          label="Ventas de estudios · 30 días"
          value={formatMoney(totals.sales30)}
          delta={delta(totals.sales30, totals.salesPrev30)}
        />
        <StatTile
          label="Cuentas registradas"
          value={formatCount(totals.accounts)}
          hint={`+${formatCount(totals.signups30)} en 30 días`}
        />
        <StatTile
          label="Estudios nuevos · 30 días"
          value={formatCount(totals.newTenants30)}
          hint={`${totals.byStatus.past_due ?? 0} pago pendiente · ${totals.byStatus.canceled ?? 0} suspendidos`}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Reservas por día" subtitle="Últimos 30 días, todos los estudios">
          <ColumnChart
            data={dailySeries(data.bookingsByDay)}
            formatValue={(v) => `${formatCount(v)} ${v === 1 ? "reserva" : "reservas"}`}
            formatTick={countTick}
          />
        </Section>
        <Section title="Registros por día" subtitle="Cuentas nuevas (alumnos, dueños y staff)">
          <ColumnChart
            data={dailySeries(data.signupsByDay)}
            formatValue={(v) => `${formatCount(v)} ${v === 1 ? "registro" : "registros"}`}
            formatTick={countTick}
          />
        </Section>
        <Section
          title="Ventas de los estudios por mes"
          subtitle={`Paquetes vendidos · ${formatMoney(totals.salesTotal)} históricos`}
        >
          <ColumnChart data={monthlySeries(data.salesByMonth)} formatValue={formatMoney} />
        </Section>
        <Section title="Estudios nuevos por mes" subtitle="Últimos 12 meses">
          <ColumnChart
            data={monthlySeries(data.tenantsByMonth)}
            formatValue={(v) => `${formatCount(v)} ${v === 1 ? "estudio" : "estudios"}`}
            formatTick={countTick}
          />
        </Section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Section title="Estudios más activos" subtitle="Por reservas en los últimos 30 días">
          <BarList
            rows={topStudios}
            formatValue={(v) => `${formatCount(v)} reservas`}
            empty="Ningún estudio tuvo reservas en los últimos 30 días."
          />
        </Section>
        <Section title="Necesitan atención" subtitle="Estado de pago, inactividad y pendientes">
          {attention.length === 0 ? (
            <p className="text-sm text-ink-faint">Todo en orden.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {attention.map(({ tenant, reasons }) => (
                <li key={tenant.id}>
                  <Link
                    href={`/superadmin/estudios/${tenant.id}`}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-[#F7F6F3]"
                  >
                    <TenantAvatar name={tenant.name} logoUrl={tenant.logoUrl} size={34} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{tenant.name}</span>
                      <span className="block truncate text-xs text-ink-soft">{reasons.join(" · ")}</span>
                    </span>
                    {tenant.status !== "active" && <StatusBadge status={tenant.status} />}
                    <ArrowRight className="h-4 w-4 shrink-0 text-ink-faint" strokeWidth={2} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Últimos estudios" subtitle="Registrados más recientemente">
          <ul className="flex flex-col gap-1">
            {[...data.tenants]
              .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
              .slice(0, 6)
              .map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/superadmin/estudios/${t.id}`}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-[#F7F6F3]"
                  >
                    <TenantAvatar name={t.name} logoUrl={t.logoUrl} size={34} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{t.name}</span>
                      <span className="block truncate text-xs text-ink-soft">
                        {t.owner?.email || "Sin dueño"} · {formatCount(t.students)} alumnos
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-ink-faint">{formatAgo(t.createdAt, now)}</span>
                  </Link>
                </li>
              ))}
          </ul>
        </Section>
        <Section title="Actividad del equipo" subtitle="Cambios de estado y accesos a estudios">
          <AuditList rows={data.audit.slice(0, 8)} tenantNames={tenantNames} />
        </Section>
      </div>
    </>
  );
}
