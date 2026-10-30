/**
 * Reward rules with no Firebase or React in them: eligibility, Flow discount, Club step,
 * Reto Ritmo progress. The web app previews with these (src/lib/rewards.ts re-exports
 * them) and tests/rewards-rules.test.mjs checks them. The server applies the same rules
 * in functions/src/rewards/rewards.ts — keep both in sync.
 */
import type { PaymentMethod, RewardsSettingsDoc, StudentPassDoc } from "./types/firestore";

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Mexico City has had no DST since 2022: a fixed UTC−6. */
const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;

export const DEFAULT_REWARDS: RewardsSettingsDoc = {
  ritmo: { enabled: false, name: "Reto Ritmo You Are", bonusCredits: 1, goalDaysByPackage: {} },
  flow: { enabled: false, name: "Beneficio Flow Continuo", discountPct: 5, noticeDays: 5 },
  club: { enabled: false, name: "Club Transforma", cycles: 3, reward: "Prenda deportiva Grip You Are", unitCost: 45 },
};

export function normalizeRewards(raw: Partial<RewardsSettingsDoc> | undefined | null): RewardsSettingsDoc {
  return {
    ritmo: { ...DEFAULT_REWARDS.ritmo, ...(raw?.ritmo ?? {}) },
    flow: { ...DEFAULT_REWARDS.flow, ...(raw?.flow ?? {}) },
    club: { ...DEFAULT_REWARDS.club, ...(raw?.club ?? {}) },
  };
}

export function anyRewardEnabled(settings: RewardsSettingsDoc) {
  return settings.ritmo.enabled || settings.flow.enabled || settings.club.enabled;
}

export function defaultGoalDays(credits: number, validityDays: number): number {
  const byCredits: Record<number, number> = { 4: 15, 8: 25, 12: 40, 16: 50, 18: 50 };
  return Math.min(validityDays, byCredits[credits] ?? Math.max(1, Math.round(validityDays / 2)));
}

/** Ritmo goal in days for a package: its whole validity ("antes de que venza") or a set number of days. */
export function goalDaysFor(settings: RewardsSettingsDoc, packageId: string, credits: number, validityDays: number) {
  if (settings.ritmo.goalMode === "expiry") return validityDays;
  return settings.ritmo.goalDaysByPackage[packageId] ?? defaultGoalDays(credits, validityDays);
}

/** Each campaign can be limited to some packages; undefined = all that count for rewards. */
export function campaignIncludes(campaign: { packageIds?: string[] }, packageId: string) {
  return !campaign.packageIds || campaign.packageIds.includes(packageId);
}

export type CampaignKey = "ritmo" | "flow" | "club";

/** What the rules need to know about a package. */
export interface RewardPackage {
  id: string;
  creditAmount: number;
  price: number;
  validityDays: number;
  rewardsEligible?: boolean;
}

/** Calendar day number in Mexico City (for "día 5 de 30" and "vence en 3 días"). */
function cdmxDay(ms: number) {
  return Math.floor((ms - CDMX_OFFSET_MS) / DAY_MS);
}

export function endOfDayCdmx(ms: number) {
  return (cdmxDay(ms) + 1) * DAY_MS + CDMX_OFFSET_MS - 1;
}

/** Flow discount in MXN for buying `pkg` on time: a % of its price, or the amount set for it. */
export function flowDiscountFor(settings: RewardsSettingsDoc, pkg: { id: string; price: number }) {
  if (!campaignIncludes(settings.flow, pkg.id)) return 0;
  if (settings.flow.discountType === "amount") {
    return Math.max(0, Math.min(pkg.price, Math.round(settings.flow.amountByPackage?.[pkg.id] ?? 0)));
  }
  return Math.round((pkg.price * settings.flow.discountPct) / 100);
}

export interface Pass extends StudentPassDoc {
  id: string;
}

/** Passes without a purchase date predate every dated one (dates were added later). */
const LEGACY_SHIFT_MS = 100 * 365 * DAY_MS;

/** Sort key for "which pass is newest". Undated passes sort before all dated ones, by expiry. */
function createdMs(pass: StudentPassDoc) {
  return pass.createdAt?.toMillis() ?? pass.expiresAt.toMillis() - LEGACY_SHIFT_MS;
}

export function latestPass(passes: Pass[]): Pass | null {
  return [...passes].sort((a, b) => createdMs(b) - createdMs(a))[0] ?? null;
}

/**
 * Whether a package takes part in Ritmo/Flow/Club: the owner's choice in Admin → Paquetes,
 * or — never configured — only if it has more than one class. Mirrors the server
 * (functions/src/rewards/rewards.ts).
 */
export function packageRewardsEligible(pkg: { rewardsEligible?: boolean; creditAmount: number } | undefined) {
  if (!pkg) return false;
  return pkg.rewardsEligible ?? pkg.creditAmount > 1;
}

/** Same rule for a pass already sold. Courtesy passes ($0) never count. */
/** Rewards only count for packages paid in cash or by transfer (mirrors the server). */
export const REWARD_PAYMENT_METHODS: readonly PaymentMethod[] = ["cash", "transfer"];

export function methodEarnsRewards(method: PaymentMethod | null | undefined) {
  return !!method && REWARD_PAYMENT_METHODS.includes(method);
}

/** Shown wherever a reward is offered. */
export const REWARDS_PAYMENT_NOTE = "*Solo aplican para pagos con transferencia y efectivo.";

export function passRewardsEligible(pass: StudentPassDoc) {
  if (pass.pricePaid === 0) return false;
  return pass.rewardsEligible ?? pass.initialCredits - (pass.bonusCredits ?? 0) > 1;
}

/** Whether `pkg` is in a campaign: it counts for rewards and the campaign includes it. */
export function inCampaign(settings: RewardsSettingsDoc, key: CampaignKey, pkg: RewardPackage) {
  return packageRewardsEligible(pkg) && campaignIncludes(settings[key], pkg.id);
}

/**
 * The Ritmo goal (days) this pass plays for, or null if its package isn't in the reto.
 * Always the studio's CURRENT configuration (same as the server).
 */
export function passRitmoGoal(settings: RewardsSettingsDoc, pass: StudentPassDoc, validityDays: number): number | null {
  if (!passRewardsEligible(pass) || !campaignIncludes(settings.ritmo, pass.packageId)) return null;
  return goalDaysFor(settings, pass.packageId, pass.initialCredits - (pass.bonusCredits ?? 0), validityDays);
}

/**
 * Latest pass that counts for Flow/Club: a clase suelta/de prueba bought in between two real
 * packages is neutral, so it's skipped when looking for "the previous one". Mirrors the server
 * (functions/src/rewards/rewards.ts, planPassCreation).
 */
function latestEligiblePass(passes: Pass[]): Pass | null {
  return [...passes].sort((a, b) => createdMs(b) - createdMs(a)).find(passRewardsEligible) ?? null;
}

/** What buying `pkg` now would give this student. The server recomputes it on purchase. */
export function previewRenewal(settings: RewardsSettingsDoc, passes: Pass[], pkg: RewardPackage, now = Date.now()) {
  const eligible = packageRewardsEligible(pkg);
  const prev = latestEligiblePass(passes);
  const onTime = prev ? now <= endOfDayCdmx(prev.expiresAt.toMillis()) : false;
  const discount = settings.flow.enabled && onTime && pkg.price > 0 && eligible ? flowDiscountFor(settings, pkg) : 0;
  const pendingBonus = !eligible
    ? undefined
    : [...passes]
        .sort((a, b) => createdMs(a) - createdMs(b))
        .find((p) => p.ritmoEarned && !p.ritmoAppliedPassId && (p.ritmoBonus ?? 0) > 0);
  const inClub = settings.club.enabled && eligible && campaignIncludes(settings.club, pkg.id);
  const prevCycle = prev?.clubCycle ?? 1;
  const nextClubCycle = inClub ? (prev && onTime ? (prevCycle >= settings.club.cycles ? 1 : prevCycle + 1) : 1) : null;
  return {
    hasPrevious: latestPass(passes) !== null,
    onTime,
    discount,
    price: Math.max(0, pkg.price - discount),
    bonus: pendingBonus?.ritmoBonus ?? 0,
    nextClubCycle,
    /** The streak breaks: they had one going and are buying after it expired. */
    clubResets: inClub && !!prev && !onTime && prevCycle > 1,
  };
}

export type RitmoState = "ahead" | "tight" | "done" | "missed";

/**
 * When the pass started counting for Ritmo. Passes sold before purchase dates were stored
 * get an estimate: expiry − the package's validity (same rule as the server). Null when
 * even that is unknown (custom pass or deleted package).
 */
export function passStartMs(pass: StudentPassDoc, validityByPackage: Record<string, number> = {}): number | null {
  if (pass.createdAt) return pass.createdAt.toMillis();
  const validity = validityByPackage[pass.packageId];
  return validity ? pass.expiresAt.toMillis() - validity * DAY_MS : null;
}

/** Everything the "Premios" screen shows about the student's current pass. */
export function studentRewardsModel(
  settings: RewardsSettingsDoc,
  passes: Pass[],
  now = Date.now(),
  /** packageId → validityDays, to estimate the start of passes without a purchase date. */
  validityByPackage: Record<string, number> = {},
) {
  const usable = passes.filter(
    (p) => p.status === "active" && p.remainingCredits > 0 && now <= endOfDayCdmx(p.expiresAt.toMillis()),
  );
  const pass = latestPass(usable) ?? latestPass(passes);
  const credits = usable.reduce((sum, p) => sum + p.remainingCredits, 0);
  const pendingBonus = passes.find((p) => p.ritmoEarned && !p.ritmoAppliedPassId)?.ritmoBonus ?? 0;
  if (!pass) return { pass: null, credits, pendingBonus } as const;

  const start = passStartMs(pass, validityByPackage);
  const expires = pass.expiresAt.toMillis();
  // Unknown start (tracksRitmo = false): Ritmo is hidden, so any placeholder works here.
  const created = start ?? expires;
  const total = pass.initialCredits;
  const used = Math.max(0, total - pass.remainingCredits);
  const validity = Math.max(1, Math.round((expires - created) / DAY_MS));
  const day = Math.max(0, cdmxDay(now) - cdmxDay(created));
  const expired = now > endOfDayCdmx(expires);
  const daysLeft = expired ? 0 : Math.max(0, cdmxDay(expires) - cdmxDay(now));
  const ritmoGoal = start === null ? null : passRitmoGoal(settings, pass, validity);
  // Placeholder when the pass isn't in the reto (tracksRitmo = false hides the card).
  const goal = ritmoGoal ?? validity;

  let ritmoState: RitmoState;
  if (pass.ritmoEarned) ritmoState = "done";
  else if (pass.remainingCredits === 0 || expired || day > goal) ritmoState = "missed";
  else ritmoState = used / total >= day / goal - 0.05 ? "ahead" : "tight";

  return {
    pass,
    credits,
    pendingBonus,
    total,
    used,
    left: pass.remainingCredits,
    day,
    validity,
    goal,
    expired,
    daysLeft,
    expiresAt: new Date(expires),
    createdAt: new Date(created),
    /** No usable credits left: it's time to buy. */
    needsRenewal: usable.length === 0,
    ritmoState,
    /** Only passes created with the feature know their date; older ones skip Ritmo. */
    tracksRitmo: ritmoGoal !== null,
    clubCycle: pass.clubCycle ?? 1,
  } as const;
}

/** The model when the student has (or had) a pass. */
export type RewardsModel = Extract<ReturnType<typeof studentRewardsModel>, { total: number }>;

export function withPass(m: ReturnType<typeof studentRewardsModel>): RewardsModel | null {
  return m.pass ? (m as RewardsModel) : null;
}
