"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, Download, Search } from "lucide-react";

import { cardClass } from "@/components/admin/ui";
import { PageHead } from "@/components/superadmin/SuperShell";
import { LoadError, StatusBadge, TenantAvatar } from "@/components/superadmin/parts";
import { formatMoney } from "@/lib/admin/data";
import {
  STATUS_LABELS,
  formatAgo,
  formatCount,
  formatDate,
  usePlatformOverview,
  type PlatformTenantRow,
} from "@/lib/platform";
import type { SubscriptionStatus } from "@/lib/types/firestore";

type SortKey = "activity" | "students" | "bookings" | "sales" | "newest" | "name";

const SORTS: { key: SortKey; label: string; compare: (a: PlatformTenantRow, b: PlatformTenantRow) => number }[] = [
  { key: "activity", label: "Última actividad", compare: (a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0) },
  { key: "students", label: "Más alumnos", compare: (a, b) => b.students - a.students },
  { key: "bookings", label: "Más reservas (30 días)", compare: (a, b) => b.bookings30 - a.bookings30 },
  { key: "sales", label: "Más ventas (30 días)", compare: (a, b) => b.sales30 - a.sales30 },
  { key: "newest", label: "Más nuevos", compare: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) },
  { key: "name", label: "Nombre", compare: (a, b) => a.name.localeCompare(b.name, "es") },
];

const FILTERS: { key: SubscriptionStatus | "all"; label: string }[] = [
  { key: "all", label: "Todos" },
  { key: "active", label: STATUS_LABELS.active },
  { key: "past_due", label: STATUS_LABELS.past_due },
  { key: "canceled", label: STATUS_LABELS.canceled },
];

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function downloadCsv(rows: PlatformTenantRow[]) {
  const header = [
    "Estudio",
    "Slug",
    "Estado",
    "Dueño",
    "Correo dueño",
    "Alumnos",
    "Alumnos activos 30d",
    "Sin cuenta",
    "Staff",
    "Sedes",
    "Reservas 30d",
    "Clases próximas",
    "Ventas 30d",
    "Ventas históricas",
    "Pagos por revisar",
    "Última actividad",
    "Creado",
  ];
  const lines = rows.map((t) =>
    [
      t.name,
      t.slug,
      STATUS_LABELS[t.status],
      t.owner?.name ?? "",
      t.owner?.email ?? "",
      t.students,
      t.activeStudents30,
      t.manualProfiles,
      t.staff,
      t.branches,
      t.bookings30,
      t.upcomingClasses,
      t.sales30,
      t.salesTotal,
      t.pendingIntents,
      t.lastActivityAt ? new Date(t.lastActivityAt).toISOString().slice(0, 10) : "",
      t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : "",
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(","),
  );
  const blob = new Blob([`﻿${[header.join(","), ...lines].join("\n")}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `estudios-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PlatformTenantsPage() {
  const { data, error, loading, reload } = usePlatformOverview();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<SubscriptionStatus | "all">("all");
  const [sort, setSort] = useState<SortKey>("activity");

  const rows = useMemo(() => {
    const needle = normalize(q.trim());
    const compare = SORTS.find((s) => s.key === sort)!.compare;
    return (data?.tenants ?? [])
      .filter((t) => filter === "all" || t.status === filter)
      .filter(
        (t) =>
          !needle || normalize(`${t.name} ${t.slug} ${t.owner?.name ?? ""} ${t.owner?.email ?? ""}`).includes(needle),
      )
      .sort(compare);
  }, [data, q, filter, sort]);

  if (error && !data) {
    return (
      <>
        <PageHead title="Estudios" />
        <LoadError message={error} onRetry={() => void reload()} />
      </>
    );
  }

  const counts = (key: SubscriptionStatus | "all") =>
    key === "all" ? (data?.tenants.length ?? 0) : (data?.tenants.filter((t) => t.status === key).length ?? 0);

  return (
    <>
      <PageHead
        title="Estudios"
        subtitle={data ? `${formatCount(data.tenants.length)} estudios en la plataforma` : "Cargando…"}
        actions={
          <button
            onClick={() => downloadCsv(rows)}
            disabled={!data}
            className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-60"
          >
            <Download className="h-4 w-4" strokeWidth={2} />
            Exportar CSV
          </button>
        }
      />

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="flex h-11 flex-1 items-center gap-2.5 rounded-xl border border-ink/10 bg-white px-3.5 text-ink-faint focus-within:border-brand-600 lg:max-w-[380px]">
          <Search className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar estudio, dueño o correo…"
            aria-label="Buscar estudio"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
          />
        </label>
        <div className="flex gap-1.5 overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              aria-pressed={filter === f.key}
              className={`h-10 shrink-0 rounded-full px-3.5 text-sm font-semibold ${
                filter === f.key ? "bg-ink text-white" : "border border-ink/[0.12] bg-white text-ink hover:bg-[#F7F6F3]"
              }`}
            >
              {f.label} <span className="opacity-60">{counts(f.key)}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-soft lg:ml-auto">
          Ordenar
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3 text-sm font-semibold text-ink"
          >
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!data && loading ? (
        <div className={`${cardClass} h-64 animate-pulse`} />
      ) : rows.length === 0 ? (
        <div className={`${cardClass} p-8 text-center text-sm text-ink-faint`}>Ningún estudio coincide.</div>
      ) : (
        <>
          {/* Desktop table */}
          <div className={`${cardClass} hidden overflow-hidden lg:block`}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink/[0.07] bg-[#FAF9F6] text-xs font-semibold text-ink-soft">
                <tr>
                  <th className="px-4 py-3">Estudio</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-3 py-3 text-right">Alumnos</th>
                  <th className="px-3 py-3 text-right">Reservas 30d</th>
                  <th className="px-3 py-3 text-right">Ventas 30d</th>
                  <th className="px-3 py-3">Última actividad</th>
                  <th className="px-3 py-3">Creado</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/[0.06]">
                {rows.map((t) => (
                  <tr key={t.id} className="group relative hover:bg-[#FAF9F6]">
                    <td className="px-4 py-3">
                      <Link
                        href={`/superadmin/estudios/${t.id}`}
                        className="flex items-center gap-3 after:absolute after:inset-0"
                      >
                        <TenantAvatar name={t.name} logoUrl={t.logoUrl} size={36} />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-ink">{t.name}</span>
                          <span className="block truncate text-xs text-ink-faint">
                            {t.owner?.email || "Sin dueño"} · /{t.slug}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="font-semibold text-ink">{formatCount(t.students)}</span>
                      <span className="block text-xs text-ink-faint">{formatCount(t.activeStudents30)} activos</span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatCount(t.bookings30)}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(t.sales30)}
                    </td>
                    <td className="px-3 py-3 text-ink-soft">{formatAgo(t.lastActivityAt)}</td>
                    <td className="px-3 py-3 text-ink-soft">{formatDate(t.createdAt)}</td>
                    <td className="pr-3 text-ink-faint">
                      <ChevronRight className="h-4 w-4" strokeWidth={2} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="flex flex-col gap-2 lg:hidden">
            {rows.map((t) => (
              <li key={t.id}>
                <Link href={`/superadmin/estudios/${t.id}`} className={`${cardClass} flex flex-col gap-3 p-4`}>
                  <span className="flex items-center gap-3">
                    <TenantAvatar name={t.name} logoUrl={t.logoUrl} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">{t.name}</span>
                      <span className="block truncate text-xs text-ink-faint">{t.owner?.email || "Sin dueño"}</span>
                    </span>
                    <StatusBadge status={t.status} />
                  </span>
                  <span className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Alumnos", formatCount(t.students)],
                      ["Reservas 30d", formatCount(t.bookings30)],
                      ["Ventas 30d", formatMoney(t.sales30)],
                    ].map(([label, value]) => (
                      <span key={label} className="rounded-xl bg-[#F7F6F3] px-2 py-2">
                        <span className="block text-[15px] font-semibold tabular-nums text-ink">{value}</span>
                        <span className="block text-[11px] text-ink-faint">{label}</span>
                      </span>
                    ))}
                  </span>
                  <span className="text-xs text-ink-faint">Última actividad: {formatAgo(t.lastActivityAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
