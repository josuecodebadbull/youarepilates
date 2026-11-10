"use client";

import { CircleAlert, CircleCheck, CircleSlash, History, type LucideIcon } from "lucide-react";

import { cardClass } from "@/components/admin/ui";
import { initials } from "@/lib/admin/data";
import { STATUS_LABELS, formatAgo, type PlatformAuditRow } from "@/lib/platform";
import { PLANS, type PlanId } from "@/lib/plans";
import type { SubscriptionStatus } from "@/lib/types/firestore";

const STATUS_STYLE: Record<SubscriptionStatus, { className: string; icon: LucideIcon }> = {
  active: { className: "bg-brand-50 text-brand-800", icon: CircleCheck },
  past_due: { className: "bg-[#FEF3E2] text-[#93540B]", icon: CircleAlert },
  canceled: { className: "bg-[#FDECEA] text-[#B42318]", icon: CircleSlash },
};

/** Status never relies on color alone: icon + label. */
export function StatusBadge({ status }: { status: SubscriptionStatus }) {
  const { className, icon: Icon } = STATUS_STYLE[status] ?? STATUS_STYLE.active;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${className}`}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function TenantAvatar({ name, logoUrl, size = 40 }: { name: string; logoUrl: string | null; size?: number }) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        className="shrink-0 rounded-xl border border-ink/[0.08] bg-white object-contain p-1"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-xl bg-[#EDEBE6] text-xs font-bold text-ink"
      style={{ width: size, height: size }}
    >
      {initials(name)}
    </span>
  );
}

export function Section({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`${cardClass} flex min-w-0 flex-col gap-4 p-5 ${className}`}>
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-faint">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function describeAudit(row: PlatformAuditRow) {
  if (row.action === "status_changed") {
    const to = STATUS_LABELS[row.details.to as SubscriptionStatus] ?? String(row.details.to);
    const note = row.details.note ? ` · “${String(row.details.note)}”` : "";
    return `Cambió el estado a ${to}${note}`;
  }
  if (row.action === "entered_tenant") return "Entró al panel del estudio";
  const amount = typeof row.details.amount === "number" ? `$${row.details.amount.toLocaleString("es-MX")}` : "";
  const until = row.details.paidUntil ? ` · pagado hasta ${String(row.details.paidUntil)}` : "";
  if (row.action === "payment_approved") return `Aprobó un pago de ${amount}${until}`;
  if (row.action === "payment_recorded") return `Registró un pago de ${amount}${until}`;
  if (row.action === "payment_rejected") return `Rechazó un comprobante de ${amount} · “${String(row.details.reason ?? "")}”`;
  if (row.action === "billing_updated" && row.details.plan) {
    const name = (id: unknown) => (typeof id === "string" && id in PLANS ? PLANS[id as PlanId].name : "sin plan");
    return `Cambió el plan de ${name(row.details.previousPlan)} a ${name(row.details.plan)}`;
  }
  if (row.action === "billing_updated") {
    return `Actualizó el plan: $${Number(row.details.monthlyPrice ?? 0).toLocaleString("es-MX")} / mes${until}`;
  }
  return row.action;
}

export function AuditList({ rows, tenantNames }: { rows: PlatformAuditRow[]; tenantNames?: Map<string, string> }) {
  if (rows.length === 0) {
    return (
      <p className="flex items-center gap-2 py-2 text-sm text-ink-faint">
        <History className="h-4 w-4" strokeWidth={1.8} /> Sin movimientos todavía.
      </p>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-ink/[0.06]">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
          <span className="text-sm text-ink">
            {tenantNames && row.tenantId && (
              <span className="font-semibold">{tenantNames.get(row.tenantId) ?? "Estudio eliminado"} · </span>
            )}
            {describeAudit(row)}
          </span>
          <span className="text-xs text-ink-faint">
            {row.byEmail || "—"} · {formatAgo(row.at)} ·{" "}
            {new Date(row.at).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className={`${cardClass} flex flex-col items-start gap-3 p-6`}>
      <p className="text-sm text-[#B42318]">{message}</p>
      <button onClick={onRetry} className="h-10 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black">
        Reintentar
      </button>
    </div>
  );
}
