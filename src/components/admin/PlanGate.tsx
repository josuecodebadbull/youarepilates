"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Check, Lock } from "lucide-react";

import { useTenant } from "@/lib/tenant/TenantProvider";
import { FEATURE_LABELS, PLANS, planAllows, planFor, tenantPlan, type PlanFeature, type PlanId } from "@/lib/plans";
import { cardClass } from "@/components/admin/ui";

/** Which plan the studio is on and what it can use (a studio without a plan keeps everything). */
export function usePlanAccess() {
  const { tenant } = useTenant();
  const plan = tenantPlan(tenant);
  return {
    plan,
    def: plan ? PLANS[plan] : null,
    allows: (feature: PlanFeature) => planAllows(tenant, feature),
  };
}

/** Small "Pro" pill next to something the current plan doesn't include. */
export function PlanPill({ feature }: { feature: PlanFeature }) {
  const { allows } = usePlanAccess();
  if (allows(feature)) return null;
  return (
    <span className="rounded-full bg-[#F3E8FF] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#6D28D9]">
      {PLANS[planFor(feature)].name}
    </span>
  );
}

/** "Disponible en Pro": what the feature does and how to get it, instead of hiding it. */
export function UpgradeCard({
  feature,
  plan,
  title,
  description,
  points = [],
}: {
  /** The locked feature (picks the plan that has it)… */
  feature?: PlanFeature;
  /** …or the plan to suggest directly (e.g. for a limit). */
  plan?: PlanId;
  title: string;
  description: string;
  points?: string[];
}) {
  const needed = PLANS[plan ?? planFor(feature ?? "noBadge")];
  return (
    <section className={`${cardClass} flex flex-col items-start gap-4 p-6`}>
      <span className="flex items-center gap-2 rounded-full bg-[#F3E8FF] px-3 py-1 text-xs font-bold text-[#6D28D9]">
        <Lock className="h-3.5 w-3.5" strokeWidth={2.4} /> Disponible en {needed.name}
      </span>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-xl font-semibold text-ink">{title}</h2>
        <p className="max-w-xl text-sm leading-normal text-ink-soft">{description}</p>
      </div>
      {points.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {points.map((p) => (
            <li key={p} className="flex items-start gap-2 text-sm text-ink">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" strokeWidth={2.4} /> {p}
            </li>
          ))}
        </ul>
      )}
      <Link
        href="/admin/suscripcion"
        className="flex h-11 items-center rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black"
      >
        Ver planes · {needed.name} desde ${needed.price.toLocaleString("es-MX")}
        /mes
      </Link>
      {feature && (
        <p className="text-xs text-ink-faint">{FEATURE_LABELS[feature]} se activa en cuanto cambias de plan.</p>
      )}
    </section>
  );
}

/** Renders `children` when the plan includes `feature`; otherwise the upgrade card. */
export function PlanGate({
  feature,
  children,
  ...card
}: {
  feature: PlanFeature;
  children: ReactNode;
  title: string;
  description: string;
  points?: string[];
}) {
  const { allows } = usePlanAccess();
  return allows(feature) ? <>{children}</> : <UpgradeCard feature={feature} {...card} />;
}
