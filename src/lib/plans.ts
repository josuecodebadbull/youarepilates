/**
 * The platform's plans and what each one includes. Pure (no Firebase) and mirrored in
 * functions/src/platform/plans.ts — keep both in sync.
 *
 * A studio's plan lives on its tenant doc (`platform.plan`, written only by the platform
 * team). A studio without one keeps everything: it predates plans.
 */

export type PlanId = "founder" | "free" | "pro" | "premium";

/** Things a plan unlocks. Booking, schedules, packages, the student app and receipts are in every plan. */
export type PlanFeature =
  /** Reto Ritmo, Flow and Club. */
  | "rewards"
  /** Push and email copies of notifications (the in-app inbox is in every plan). */
  | "notifications"
  /** Emails sent from the studio's own Gmail. */
  | "studioEmail"
  /** No "Hecho con YouArePilates" in the student app. */
  | "noBadge"
  /** Wellhub / TotalPass: their members book the studio's classes from those apps. */
  | "aggregators";

export interface PlanDef {
  name: string;
  /** Suggested monthly price in MXN (IVA included). */
  price: number;
  /** Students before the owner is asked to upgrade (null = no limit). Never blocks anyone. */
  students: number | null;
  /** Sedes the studio can create (null = no limit). */
  branches: number | null;
  features: Record<PlanFeature, boolean>;
  /** Pays a monthly fee (the daily billing check and reminders apply). */
  billed: boolean;
  /** The platform team can suspend it for not paying. Founders are reminded, never cut off. */
  suspendable: boolean;
}

const ALL = { rewards: true, notifications: true, studioEmail: true, noBadge: true, aggregators: true };

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    name: "Gratis",
    price: 0,
    students: 25,
    branches: 1,
    features: { rewards: false, notifications: false, studioEmail: false, noBadge: false, aggregators: false },
    billed: false,
    suspendable: true,
  },
  pro: {
    name: "Pro",
    price: 699,
    students: 150,
    branches: 1,
    features: { rewards: true, notifications: true, studioEmail: true, noBadge: false, aggregators: false },
    billed: true,
    suspendable: true,
  },
  premium: { name: "Premium", price: 1299, students: null, branches: null, features: ALL, billed: true, suspendable: true },
  // Founding studios: everything included at a symbolic fee, locked for as long as they stay.
  // If they don't pay they get reminders, but the studio is never suspended.
  founder: { name: "Fundadora", price: 100, students: null, branches: null, features: ALL, billed: true, suspendable: false },
};

export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && value in PLANS;
}

/** The studio's plan, or null when it has none yet (keeps everything). */
export function tenantPlan(tenant: { platform?: { plan?: string } } | null | undefined): PlanId | null {
  const plan = tenant?.platform?.plan;
  return isPlanId(plan) ? plan : null;
}

export function planAllows(tenant: { platform?: { plan?: string } } | null | undefined, feature: PlanFeature) {
  const plan = tenantPlan(tenant);
  return plan === null || PLANS[plan].features[feature];
}

/** The cheapest plan that includes `feature` (for "Disponible en Pro"). */
export function planFor(feature: PlanFeature): PlanId {
  return (["pro", "premium"] as PlanId[]).find((id) => PLANS[id].features[feature]) ?? "premium";
}

/** Campaigns as they apply on this plan (mirrors rewardsForPlan in functions/src/rewards). */
export function rewardsForPlan<T extends { ritmo: { enabled: boolean }; flow: { enabled: boolean }; club: { enabled: boolean } }>(
  settings: T,
  tenant: { platform?: { plan?: string } } | null | undefined,
): T {
  if (planAllows(tenant, "rewards")) return settings;
  return {
    ...settings,
    ritmo: { ...settings.ritmo, enabled: false },
    flow: { ...settings.flow, enabled: false },
    club: { ...settings.club, enabled: false },
  };
}

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  rewards: "Recompensas (Reto Ritmo, Flow y Club)",
  notifications: "Avisos al celular y por correo",
  studioEmail: "Correos desde tu Gmail",
  noBadge: "App sin la marca YouArePilates",
  aggregators: "Conexión con Wellhub y TotalPass",
};
