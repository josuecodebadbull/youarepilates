"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Landmark } from "lucide-react";

import { StatTile } from "@/components/admin/finance/Charts";
import { BillingStateBadge, PaymentStatusBadge } from "@/components/admin/SubscriptionPanel";
import { ReceiptLink } from "@/components/ui/ReceiptLink";
import { PageHead } from "@/components/superadmin/SuperShell";
import {
  BankSettingsSheet,
  DeletePaymentButton,
  PlanSheet,
  RecordPaymentSheet,
  ReviewPaymentSheet,
  type BillingTarget,
} from "@/components/superadmin/billing";
import { LoadError, Section, StatusBadge, TenantAvatar } from "@/components/superadmin/parts";
import { formatMoney } from "@/lib/admin/data";
import {
  PLATFORM_METHOD_LABELS,
  billingState,
  describeBillingState,
  formatDayKey,
  todayKey,
  usePlatformBilling,
  usePlatformBillingSettings,
  type BillingState,
  type BillingTenant,
  type PlatformPayment,
} from "@/lib/billing";
import { formatCount } from "@/lib/platform";
import { PLANS } from "@/lib/plans";

type Filter = "all" | BillingState;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Todos" },
  { key: "overdue", label: "Vencidos" },
  { key: "due_soon", label: "Por vencer" },
  { key: "ok", label: "Al corriente" },
  { key: "none", label: "Sin fecha de pago" },
];

/** Overdue first, then the ones about to be due. */
const ORDER: Record<BillingState, number> = { overdue: 0, due_soon: 1, none: 2, ok: 3 };

const smallButton =
  "h-9 whitespace-nowrap rounded-xl border border-ink/[0.14] bg-white px-3 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]";

const shortDate = (payment: PlatformPayment) =>
  payment.createdAt.toDate().toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

export default function PlatformPaymentsPage() {
  const { tenants, payments, loaded, error } = usePlatformBilling();
  const { settings, loaded: settingsLoaded } = usePlatformBillingSettings();
  const [filter, setFilter] = useState<Filter>("all");
  const [editingBank, setEditingBank] = useState(false);
  const [reviewing, setReviewing] = useState<PlatformPayment | null>(null);
  const [sheet, setSheet] = useState<{ kind: "plan" | "record"; tenant: BillingTarget } | null>(null);

  const today = todayKey();
  const rows = useMemo(
    () =>
      tenants
        .map((t) => ({ ...t, ...billingState(t.billing?.paidUntil, today) }))
        .sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name, "es")),
    [tenants, today],
  );
  const billingOf = useMemo(() => new Map(tenants.map((t) => [t.id, t.billing])), [tenants]);

  if (error) return <LoadError message={error} onRetry={() => window.location.reload()} />;

  const pending = payments.filter((p) => p.status === "pending");
  const reviewed = payments.filter((p) => p.status !== "pending").slice(0, 30);
  const month = today.slice(0, 7);
  const collected = payments
    .filter((p) => p.status === "approved" && p.reviewedAt && todayKey(p.reviewedAt.toMillis()).startsWith(month))
    .reduce((sum, p) => sum + p.amount, 0);
  const expected = rows.filter((t) => t.status !== "canceled").reduce((sum, t) => sum + (t.billing?.monthlyPrice ?? 0), 0);
  const overdue = rows.filter((t) => t.state === "overdue");
  const count = (key: Filter) => (key === "all" ? rows.length : rows.filter((t) => t.state === key).length);
  const visible = rows.filter((t) => filter === "all" || t.state === filter);
  const bankReady = !!settings && !!(settings.clabe || settings.cardNumber);

  const actions = (t: BillingTenant) => (
    <>
      <button onClick={() => setSheet({ kind: "plan", tenant: t })} className={smallButton}>
        Plan
      </button>
      <button onClick={() => setSheet({ kind: "record", tenant: t })} className={smallButton}>
        Registrar pago
      </button>
    </>
  );

  return (
    <>
      <PageHead
        title="Pagos"
        subtitle="Suscripciones de los estudios · transferencia con comprobante"
        actions={
          <button
            onClick={() => setEditingBank(true)}
            className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
          >
            <Landmark className="h-4 w-4" strokeWidth={2} /> Datos de transferencia
          </button>
        }
      />

      {settingsLoaded && !bankReady && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-[#FEF7E6] px-4 py-3 text-sm text-amber-900">
          <span>
            <strong>Falta tu CLABE.</strong> Los estudios aún no ven a dónde transferir su suscripción.
          </span>
          <button onClick={() => setEditingBank(true)} className={smallButton}>
            Agregar datos
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Por revisar"
          value={formatCount(pending.length)}
          hint={pending.length ? formatMoney(pending.reduce((s, p) => s + p.amount, 0)) : "Sin comprobantes pendientes"}
        />
        <StatTile
          label="Cobrado este mes"
          value={formatMoney(collected)}
          hint={expected > 0 ? `de ${formatMoney(expected)} esperados` : "Define las mensualidades"}
        />
        <StatTile
          label="Mensualidad total"
          value={formatMoney(expected)}
          hint={`${formatCount(rows.filter((t) => (t.billing?.monthlyPrice ?? 0) > 0).length)} estudios con plan`}
        />
        <StatTile
          label="Vencidos"
          value={formatCount(overdue.length)}
          hint={
            overdue.length
              ? formatMoney(overdue.reduce((s, t) => s + (t.billing?.monthlyPrice ?? 0), 0)) + " por cobrar"
              : "Nadie con pago vencido"
          }
        />
      </div>

      <div className="mt-4 flex flex-col gap-4">
        <Section
          title={`Comprobantes por revisar · ${pending.length}`}
          subtitle="Compáralos con tu banco antes de aprobar"
        >
          {!loaded ? (
            <div className="h-16 animate-pulse rounded-2xl bg-[#F3F2EE]" />
          ) : pending.length === 0 ? (
            <p className="text-sm text-ink-faint">Nada por revisar. Aquí aparecen los comprobantes que suben los estudios.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-ink/[0.06]">
              {pending.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-ink">{p.tenantName}</p>
                    <p className="text-xs text-ink-faint">
                      {formatMoney(p.amount)} · {p.months} {p.months === 1 ? "mes" : "meses"} · {shortDate(p)}
                      {p.note ? ` · “${p.note}”` : ""}
                    </p>
                  </div>
                  {p.receiptPath && <ReceiptLink path={p.receiptPath} />}
                  <button
                    onClick={() => setReviewing(p)}
                    className="h-10 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black"
                  >
                    Revisar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Estudios" subtitle="Plan, fecha hasta la que está pagado y estado de cobro">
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
                {f.label} <span className="opacity-60">{count(f.key)}</span>
              </button>
            ))}
          </div>

          {!loaded ? (
            <div className="h-40 animate-pulse rounded-2xl bg-[#F3F2EE]" />
          ) : visible.length === 0 ? (
            <p className="text-sm text-ink-faint">Ningún estudio en este filtro.</p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="-mx-5 hidden overflow-x-auto lg:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-y border-ink/[0.07] bg-[#FAF9F6] text-xs font-semibold text-ink-soft">
                    <tr>
                      <th className="px-5 py-2.5">Estudio</th>
                      <th className="px-3 py-2.5 text-right">Mensualidad</th>
                      <th className="px-3 py-2.5">Pagado hasta</th>
                      <th className="px-3 py-2.5">Cobro</th>
                      <th className="px-3 py-2.5">Acceso</th>
                      <th className="px-5 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink/[0.06]">
                    {visible.map((t) => (
                      <tr key={t.id}>
                        <td className="px-5 py-3">
                          <Link href={`/superadmin/estudios/${t.id}`} className="flex items-center gap-3 hover:underline">
                            <TenantAvatar name={t.name} logoUrl={t.logoUrl} size={36} />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold text-ink">{t.name}</span>
                              <span className="block truncate text-xs text-ink-faint">
                                Plan {t.billing?.plan ? PLANS[t.billing.plan].name : t.billing?.planName || "sin asignar"}
                              </span>
                            </span>
                          </Link>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink">
                          {t.billing?.monthlyPrice ? formatMoney(t.billing.monthlyPrice) : "—"}
                        </td>
                        <td className="px-3 py-3 text-ink">{formatDayKey(t.billing?.paidUntil, "short")}</td>
                        <td className="px-3 py-3">
                          <BillingStateBadge state={t.state} />
                          {t.state !== "none" && (
                            <span className="mt-1 block text-xs text-ink-faint">{describeBillingState(t.state, t.days)}</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <StatusBadge status={t.status} />
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex justify-end gap-2">{actions(t)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <ul className="flex flex-col gap-2 lg:hidden">
                {visible.map((t) => (
                  <li key={t.id} className="flex flex-col gap-3 rounded-2xl border border-ink/[0.08] p-4">
                    <Link href={`/superadmin/estudios/${t.id}`} className="flex items-center gap-3">
                      <TenantAvatar name={t.name} logoUrl={t.logoUrl} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">{t.name}</span>
                        <span className="block truncate text-xs text-ink-faint">
                          {t.billing?.monthlyPrice ? `${formatMoney(t.billing.monthlyPrice)} / mes` : "Sin mensualidad"} ·
                          pagado hasta {formatDayKey(t.billing?.paidUntil, "short")}
                        </span>
                      </span>
                    </Link>
                    <div className="flex flex-wrap items-center gap-2">
                      <BillingStateBadge state={t.state} />
                      {t.status !== "active" && <StatusBadge status={t.status} />}
                      {t.state !== "none" && (
                        <span className="text-xs text-ink-faint">{describeBillingState(t.state, t.days)}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">{actions(t)}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>

        <Section title="Últimos pagos" subtitle="Aprobados, rechazados y registrados a mano">
          {reviewed.length === 0 ? (
            <p className="text-sm text-ink-faint">Todavía no hay pagos revisados.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-ink/[0.06]">
              {reviewed.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">{p.tenantName}</span>
                      <span className="text-sm font-semibold tabular-nums text-ink">{formatMoney(p.amount)}</span>
                      <PaymentStatusBadge status={p.status} />
                    </p>
                    <p className="text-xs text-ink-faint">
                      {shortDate(p)} · {PLATFORM_METHOD_LABELS[p.method]} · {p.months} {p.months === 1 ? "mes" : "meses"}
                      {p.status === "approved" && p.paidUntil ? ` · pagado hasta ${formatDayKey(p.paidUntil, "short")}` : ""}
                      {p.rejectReason ? ` · ${p.rejectReason}` : ""}
                      {p.source === "platform" && p.method !== "mercadopago" ? " · registrado a mano" : ""}
                    </p>
                  </div>
                  {p.receiptPath && <ReceiptLink path={p.receiptPath} />}
                  <DeletePaymentButton payment={p} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {editingBank && <BankSettingsSheet settings={settings} onClose={() => setEditingBank(false)} />}
      {reviewing && (
        <ReviewPaymentSheet
          payment={reviewing}
          billing={billingOf.get(reviewing.tenantId) ?? null}
          onClose={() => setReviewing(null)}
        />
      )}
      {sheet?.kind === "plan" && <PlanSheet tenant={sheet.tenant} onClose={() => setSheet(null)} />}
      {sheet?.kind === "record" && <RecordPaymentSheet tenant={sheet.tenant} onClose={() => setSheet(null)} />}
    </>
  );
}
