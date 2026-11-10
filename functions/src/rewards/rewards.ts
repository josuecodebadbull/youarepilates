import type { DocumentReference, Transaction } from "firebase-admin/firestore";

import { Timestamp } from "../lib/admin";
import { planAllows } from "../platform/plans";
import type {
  PaymentMethod,
  TenantDoc,
  RewardEventDoc,
  RewardEventKind,
  RewardsSettingsDoc,
  SaleDoc,
  StudentPassDoc,
} from "../lib/types";

/**
 * Reward campaigns (Admin → Recompensas), all decided here on the server:
 *
 *  - Reto Ritmo: use up a package within N days of buying it → bonus credits on the next one.
 *  - Flow Continuo: buy the next package on or before the day the current one expires → % off.
 *  - Club Transforma: N packages in a row, each bought before the previous expired → a prize.
 *
 * Everything that depends on the purchase (discount, bonus, club position) is computed in
 * the same transaction that creates the pass (`planPassCreation`), never trusted from the
 * client. Ritmo is decided when a pass runs out (`onStudentPassUpdated`). Config changes
 * apply from then on; past passes are never recalculated.
 *
 * The web app mirrors the preview math in src/lib/rewards.ts — keep both in sync.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Mexico City has had no DST since 2022: a fixed UTC−6. */
const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;

export const DEFAULT_REWARDS: RewardsSettingsDoc = {
  ritmo: { enabled: false, name: "Reto Ritmo You Are", bonusCredits: 1, goalDaysByPackage: {} },
  flow: { enabled: false, name: "Beneficio Flow Continuo", discountPct: 5, noticeDays: 5 },
  club: { enabled: false, name: "Club Transforma", cycles: 3, reward: "Prenda deportiva Grip You Are", unitCost: 45 },
};

/**
 * The studio's campaigns as they apply: a plan without rewards (Gratis) runs none, whatever
 * the saved switches say. A bonus already won is still honored by planPassCreation.
 */
export function rewardsForPlan(settings: RewardsSettingsDoc, tenant: TenantDoc | undefined): RewardsSettingsDoc {
  if (planAllows(tenant, "rewards")) return settings;
  return {
    ...settings,
    ritmo: { ...settings.ritmo, enabled: false },
    flow: { ...settings.flow, enabled: false },
    club: { ...settings.club, enabled: false },
  };
}

export function rewardsRef(tenantRef: DocumentReference) {
  return tenantRef.collection("settings").doc("rewards");
}

/** Fills anything missing (a studio that never opened Recompensas has everything off). */
export function normalizeRewards(raw: Partial<RewardsSettingsDoc> | undefined): RewardsSettingsDoc {
  return {
    ritmo: { ...DEFAULT_REWARDS.ritmo, ...(raw?.ritmo ?? {}) },
    flow: { ...DEFAULT_REWARDS.flow, ...(raw?.flow ?? {}) },
    club: { ...DEFAULT_REWARDS.club, ...(raw?.club ?? {}) },
  };
}

/** Default Ritmo goal when the owner hasn't set one: the plan's goals, else half the validity. */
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

/** Flow discount in MXN for buying a package on time: a % of its price, or the amount set for it. */
export function flowDiscountFor(settings: RewardsSettingsDoc, packageId: string, price: number) {
  if (!campaignIncludes(settings.flow, packageId)) return 0;
  if (settings.flow.discountType === "amount") {
    return Math.max(0, Math.min(price, Math.round(settings.flow.amountByPackage?.[packageId] ?? 0)));
  }
  return Math.round((price * settings.flow.discountPct) / 100);
}

/** The Flow discount for buying `packageId` right now; `prev` is the student's latest pass that counts. */
export function flowDiscountOnPurchase(
  settings: RewardsSettingsDoc,
  prev: StudentPassDoc | undefined,
  packageId: string,
  listPrice: number,
  at: number,
) {
  if (!settings.flow.enabled || !prev || listPrice <= 0) return 0;
  if (at > endOfDayCdmx(prev.expiresAt.toMillis())) return 0;
  return flowDiscountFor(settings, packageId, listPrice);
}

/**
 * The Ritmo goal (days) a pass plays for, or null if its package isn't in the reto. Always
 * the studio's CURRENT configuration: a change applies to every pass still in progress.
 */
export function passRitmoGoal(settings: RewardsSettingsDoc, pass: StudentPassDoc, validityDays: number): number | null {
  if (!passRewardsEligible(pass) || !campaignIncludes(settings.ritmo, pass.packageId)) return null;
  return goalDaysFor(settings, pass.packageId, pass.initialCredits - (pass.bonusCredits ?? 0), validityDays);
}

/** 23:59:59.999 (Mexico City) of the day `ms` falls on. "On time" = on or before that. */
export function endOfDayCdmx(ms: number): number {
  const local = new Date(ms - CDMX_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 23, 59, 59, 999) + CDMX_OFFSET_MS;
}

/** Passes without a purchase date predate every dated one (dates were added later). */
const LEGACY_SHIFT_MS = 100 * 365 * DAY_MS;

/** Sort key for "which pass is newest". Undated passes sort before all dated ones, by expiry. */
function createdMs(pass: StudentPassDoc) {
  return pass.createdAt?.toMillis() ?? pass.expiresAt.toMillis() - LEGACY_SHIFT_MS;
}

/**
 * Whether a package takes part in Ritmo/Flow/Club. The owner decides per package in
 * Admin → Paquetes; packages never configured default to "only if it has more than one
 * class" — a clase suelta or a trial class isn't a package to finish or renew.
 */
export function packageRewardsEligible(pkg: { rewardsEligible?: boolean; creditAmount: number } | undefined) {
  if (!pkg) return false;
  return pkg.rewardsEligible ?? pkg.creditAmount > 1;
}

/** Same rule for a pass already sold (snapshot at purchase). Courtesy passes ($0) never count. */
/** Rewards only count for packages paid in cash or by transfer (not card, not courtesy). */
export const REWARD_PAYMENT_METHODS: readonly PaymentMethod[] = ["cash", "transfer"];

export function methodEarnsRewards(method: PaymentMethod | null | undefined) {
  return !!method && REWARD_PAYMENT_METHODS.includes(method);
}

export function passRewardsEligible(pass: StudentPassDoc) {
  if (pass.pricePaid === 0) return false;
  return pass.rewardsEligible ?? pass.initialCredits - (pass.bonusCredits ?? 0) > 1;
}

export interface NewPassInput {
  tenantRef: DocumentReference;
  studentId: string;
  /** "manual" for custom passes (no list price, so no Flow discount). */
  packageId: string;
  packageName: string;
  credits: number;
  validityDays: number;
  /** Package list price (0 for custom passes). */
  listPrice: number;
  method: PaymentMethod;
  source: SaleDoc["source"];
  branchId: string | null;
  purchaseIntentId: string | null;
  soldBy: string;
  /** When the purchase counts as made, for "renewed on time" (an app request: when it was requested). */
  purchasedAt: Timestamp;
  /** Front desk typed a different amount than the suggested one. */
  amountOverride?: number | null;
  /** The package's rewardsEligible (false for clases sueltas/de prueba, and for "manual" passes). */
  rewardsEligible: boolean;
}

export interface NewPassResult {
  passId: string;
  saleId: string;
  amount: number;
  listPrice: number;
  flowDiscount: number;
  bonusCredits: number;
  clubCycle: number | null;
}

/**
 * Reads everything a new pass needs (rewards config + the student's passes) and returns
 * `apply()`, which does all the writes. Call before any other write in the transaction.
 */
export async function planPassCreation(tx: Transaction, input: NewPassInput) {
  const { tenantRef, studentId } = input;
  const [settingsSnap, passesSnap, tenantSnap] = await Promise.all([
    tx.get(rewardsRef(tenantRef)),
    tx.get(tenantRef.collection("studentPasses").where("studentId", "==", studentId)),
    tx.get(tenantRef),
  ]);
  const settings = rewardsForPlan(
    normalizeRewards(settingsSnap.data() as Partial<RewardsSettingsDoc> | undefined),
    tenantSnap.data() as TenantDoc | undefined,
  );
  const passes = passesSnap.docs
    .map((d) => ({ ref: d.ref, pass: d.data() as StudentPassDoc }))
    .sort((a, b) => createdMs(b.pass) - createdMs(a.pass));
  // For Flow/Club "was the previous one on time", a clase suelta/de prueba bought in between
  // two real packages doesn't count as "previous" — it should neither break nor advance them.
  const prev = passes.find(({ pass }) => passRewardsEligible(pass))?.pass;
  const at = input.purchasedAt.toMillis();
  const onTime = prev ? at <= endOfDayCdmx(prev.expiresAt.toMillis()) : false;
  const isPackage = input.packageId !== "manual" && input.listPrice > 0;
  // Only cash/transfer sales take part. A courtesy (a gift) or a card payment neither earns
  // nor advances anything — like a clase suelta, the streak just skips it.
  const eligible = input.rewardsEligible && methodEarnsRewards(input.method);

  // Flow: discount on the list price when renewing on time (a % or a fixed amount per package).
  const flowDiscount =
    isPackage && eligible ? flowDiscountOnPurchase(settings, prev, input.packageId, input.listPrice, at) : 0;
  const suggested = Math.max(0, input.listPrice - flowDiscount);
  const amount =
    input.method === "courtesy"
      ? 0
      : Math.max(0, Math.round(input.amountOverride ?? (isPackage ? suggested : input.listPrice)));

  // Ritmo: a bonus earned by an earlier pass and not yet given (oldest first). Honored even
  // if the campaign was paused since — it was already won.
  // Only a package that takes part receives it: a clase suelta bought in between keeps it waiting.
  const earned = !eligible
    ? undefined
    : [...passes]
        .reverse()
        .find(({ pass }) => pass.ritmoEarned === true && !pass.ritmoAppliedPassId && (pass.ritmoBonus ?? 0) > 0);
  const bonusCredits = earned ? (earned.pass.ritmoBonus ?? 0) : 0;

  // Club: position in the streak of on-time renewals. A clase suelta/de prueba doesn't
  // participate — it's neutral, the streak just skips it.
  const club = settings.club;
  const prevCycle = prev?.clubCycle ?? 1;
  const inClub = club.enabled && eligible && campaignIncludes(club, input.packageId);
  const clubCycle = inClub ? (prev && onTime ? (prevCycle >= club.cycles ? 1 : prevCycle + 1) : 1) : null;

  return {
    apply(): NewPassResult {
      const now = Timestamp.now();
      const passRef = tenantRef.collection("studentPasses").doc();
      const saleRef = tenantRef.collection("sales").doc();
      const total = input.credits + bonusCredits;

      tx.set(passRef, {
        studentId,
        packageId: input.packageId,
        initialCredits: total,
        remainingCredits: total,
        expiresAt: Timestamp.fromMillis(now.toMillis() + input.validityDays * DAY_MS),
        status: "active",
        createdAt: now,
        pricePaid: amount,
        saleId: saleRef.id,
        ...(bonusCredits ? { bonusCredits } : {}),
        ...(flowDiscount ? { flowDiscount } : {}),
        ...(clubCycle !== null ? { clubCycle } : {}),
        ...(eligible ? {} : { rewardsEligible: false }),
      } satisfies StudentPassDoc);
      tx.set(saleRef, {
        studentId,
        packageId: input.packageId,
        packageName: input.packageName,
        credits: total,
        amount,
        method: input.method,
        source: input.source,
        branchId: input.branchId,
        passId: passRef.id,
        purchaseIntentId: input.purchaseIntentId,
        soldAt: now,
        soldBy: input.soldBy,
        ...(isPackage ? { listPrice: input.listPrice, flowDiscount } : {}),
      } satisfies SaleDoc);

      const event = (kind: RewardEventKind, value: number, label: string) =>
        tx.set(tenantRef.collection("rewardEvents").doc(), {
          studentId,
          passId: passRef.id,
          kind,
          value,
          at: now,
          label,
          seenAt: null,
          ...(kind === "club_completed" ? { deliveredAt: null, deliveredBy: null } : {}),
        } satisfies RewardEventDoc);

      if (flowDiscount && input.method !== "courtesy") event("flow_discount", flowDiscount, settings.flow.name);
      if (earned) {
        tx.update(earned.ref, { ritmoAppliedPassId: passRef.id });
        event("ritmo_applied", bonusCredits, settings.ritmo.name);
      }
      if (clubCycle !== null) {
        if (clubCycle === club.cycles) event("club_completed", club.unitCost, `${club.name} · ${club.reward}`);
        else if (clubCycle === 1 && prev && !onTime && prevCycle > 1) event("club_reset", 0, club.name);
      }

      return {
        passId: passRef.id,
        saleId: saleRef.id,
        amount,
        listPrice: input.listPrice,
        flowDiscount,
        bonusCredits,
        clubCycle,
      };
    },
  };
}

/**
 * For a pass that didn't count when it was sold (it was recorded as paid by card) and now
 * does: what it would have received at that moment — Flow discount, Club position, and a
 * pending Ritmo bonus. Same rules as planPassCreation, judged at the pass's purchase date.
 * Reads only; the caller writes.
 */
export async function planRetroactiveRewards(
  tx: Transaction,
  tenantRef: DocumentReference,
  passId: string,
  pass: StudentPassDoc,
  listPrice: number,
) {
  const [settingsSnap, passesSnap, tenantSnap] = await Promise.all([
    tx.get(rewardsRef(tenantRef)),
    tx.get(tenantRef.collection("studentPasses").where("studentId", "==", pass.studentId)),
    tx.get(tenantRef),
  ]);
  const settings = rewardsForPlan(
    normalizeRewards(settingsSnap.data() as Partial<RewardsSettingsDoc> | undefined),
    tenantSnap.data() as TenantDoc | undefined,
  );
  const at = createdMs(pass);
  const others = passesSnap.docs
    .filter((d) => d.id !== passId)
    .map((d) => ({ ref: d.ref, pass: d.data() as StudentPassDoc }))
    .sort((a, b) => createdMs(b.pass) - createdMs(a.pass));
  const prev = others.find(({ pass: p }) => createdMs(p) < at && passRewardsEligible(p))?.pass;
  const onTime = prev ? at <= endOfDayCdmx(prev.expiresAt.toMillis()) : false;
  const isPackage = pass.packageId !== "manual" && listPrice > 0;

  const flowDiscount = isPackage ? flowDiscountOnPurchase(settings, prev, pass.packageId, listPrice, at) : 0;
  const club = settings.club;
  const prevCycle = prev?.clubCycle ?? 1;
  const clubCycle =
    club.enabled && campaignIncludes(club, pass.packageId)
      ? prev && onTime
        ? prevCycle >= club.cycles
          ? 1
          : prevCycle + 1
        : 1
      : null;
  const earned = [...others]
    .reverse()
    .find(({ pass: p }) => p.ritmoEarned === true && !p.ritmoAppliedPassId && (p.ritmoBonus ?? 0) > 0);
  return {
    settings,
    flowDiscount,
    clubCycle,
    earned: earned ?? null,
    bonusCredits: earned ? (earned.pass.ritmoBonus ?? 0) : 0,
  };
}

/**
 * Flow preview for an app purchase request, at the moment it was made: what the student
 * should transfer. Confirmation recomputes the same thing inside its transaction.
 */
export async function flowPriceFor(
  tenantRef: DocumentReference,
  studentId: string,
  packageId: string,
  listPrice: number,
  at: number,
  eligible: boolean,
) {
  const [settingsSnap, passesSnap, tenantSnap] = await Promise.all([
    rewardsRef(tenantRef).get(),
    tenantRef.collection("studentPasses").where("studentId", "==", studentId).get(),
    tenantRef.get(),
  ]);
  const settings = rewardsForPlan(
    normalizeRewards(settingsSnap.data() as Partial<RewardsSettingsDoc> | undefined),
    tenantSnap.data() as TenantDoc | undefined,
  );
  const prev = passesSnap.docs
    .map((d) => d.data() as StudentPassDoc)
    .filter(passRewardsEligible)
    .sort((a, b) => createdMs(b) - createdMs(a))[0];
  const discount = eligible ? flowDiscountOnPurchase(settings, prev, packageId, listPrice, at) : 0;
  return { discount, price: listPrice - discount };
}
