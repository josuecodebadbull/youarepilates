"use client";

import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";

import { db } from "@/lib/firebase/client";
import type { RewardEventDoc, RewardsSettingsDoc, StudentPassDoc } from "@/lib/types/firestore";
import { DEFAULT_REWARDS, normalizeRewards, type Pass } from "@/lib/rewardsRules";
import { rewardsForPlan } from "@/lib/plans";
import { useOptionalTenant } from "@/lib/tenant/TenantProvider";

/**
 * Reward campaigns (Admin → Recompensas, student → Premios). The SERVER decides every
 * reward (functions/src/rewards) — this file only previews and displays. Keep the math
 * here in sync with functions/src/rewards/rewards.ts.
 */

export * from "./rewardsRules";

// ── Live data ──

/**
 * The studio's campaigns as they apply: on a plan without rewards (Gratis) they all read as
 * off, whatever was saved — the server does the same. `raw` keeps the saved switches (for
 * the editor in Admin → Recompensas).
 */
export function useRewardsSettings(tenantId: string, { raw = false }: { raw?: boolean } = {}) {
  const tenant = useOptionalTenant()?.tenant;
  const [stored, setSettings] = useState<RewardsSettingsDoc>(DEFAULT_REWARDS);
  const settings = raw ? stored : rewardsForPlan(stored, tenant);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "tenants", tenantId, "settings", "rewards"),
        (snap) => {
          setSettings(normalizeRewards(snap.data() as Partial<RewardsSettingsDoc> | undefined));
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [tenantId],
  );
  return { settings, loaded };
}

export function useStudentPasses(tenantId: string, studentId: string | undefined) {
  const [passes, setPasses] = useState<Pass[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!studentId) return;
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "studentPasses"), where("studentId", "==", studentId)),
      (snap) => {
        setPasses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as StudentPassDoc) })));
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [tenantId, studentId]);
  return { passes, loaded };
}

export interface RewardEvent extends RewardEventDoc {
  id: string;
}

/** The student's own reward events (for celebrations), oldest first. */
export function useMyRewardEvents(tenantId: string, studentId: string | undefined) {
  const [events, setEvents] = useState<RewardEvent[]>([]);
  useEffect(() => {
    if (!studentId) return;
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "rewardEvents"), where("studentId", "==", studentId)),
      (snap) =>
        setEvents(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as RewardEventDoc) }))
            .sort((a, b) => a.at.toMillis() - b.at.toMillis()),
        ),
      () => undefined,
    );
  }, [tenantId, studentId]);
  return events;
}

export const CELEBRATED_KINDS: RewardEventDoc["kind"][] = [
  "ritmo_earned",
  "ritmo_applied",
  "flow_discount",
  "club_completed",
  "club_reset",
];

export function formatMxn(amount: number) {
  return `$${Math.round(amount).toLocaleString("es-MX")}`;
}

export function shortDate(date: Date) {
  return date
    .toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "America/Mexico_City" })
    .replace(".", "");
}
