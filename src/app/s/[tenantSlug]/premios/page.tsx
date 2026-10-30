"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, Timestamp, updateDoc } from "firebase/firestore";
import { Gem, Hourglass, Ticket, Trophy } from "lucide-react";

import { db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  CELEBRATED_KINDS,
  anyRewardEnabled,
  shortDate,
  studentRewardsModel,
  useMyRewardEvents,
  useRewardsSettings,
  useStudentPasses,
  withPass,
  packageRewardsEligible,
  passRewardsEligible,
  previewRenewal,
  REWARDS_PAYMENT_NOTE,
} from "@/lib/rewards";
import type { PackageDoc, UserDoc } from "@/lib/types/firestore";
import {
  Celebration,
  Chunky,
  ClubPath,
  FlowCard,
  RW,
  RitmoCard,
  RitmoPendingCard,
  StatChip,
  celebrationFor,
} from "@/components/student/rewards/RewardsUI";
import { RewardsExplainer, RewardsHelpButton } from "@/components/student/rewards/RewardsExplainer";

interface PackageItem extends PackageDoc {
  id: string;
}

export default function PremiosPage() {
  const { tenantId, tenant } = useTenant();
  const { user, loading } = useAuth();
  const base = `/s/${tenant.slug}`;
  const { settings, loaded: settingsLoaded } = useRewardsSettings(tenantId);
  const { passes, loaded: passesLoaded } = useStudentPasses(tenantId, user?.uid);
  const events = useMyRewardEvents(tenantId, user?.uid);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [firstName, setFirstName] = useState("");
  // "¿Cómo funcionan tus premios?" — opens by itself the first time on this device.
  const [helpOpen, setHelpOpen] = useState(false);
  const introKey = `yap-rewards-intro-${tenantId}`;
  useEffect(() => {
    if (!settingsLoaded || !user || !anyRewardEnabled(settings)) return;
    let seen = true;
    try {
      seen = localStorage.getItem(introKey) === "1";
    } catch {
      /* storage blocked: don't auto-open */
    }
    if (!seen) setHelpOpen(true);
  }, [settingsLoaded, user, settings, introKey]);
  // Celebrations closed in this session (Firestore's seenAt catches up a moment later).
  const [closed, setClosed] = useState<Set<string>>(new Set());

  useEffect(
    () =>
      // All packages (also retired ones) so old passes can be dated; only active ones are sold.
      onSnapshot(collection(db, "tenants", tenantId, "packages"), (snap) =>
        setPackages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PackageDoc) }))),
      ),
    [tenantId],
  );

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "users", user.uid), (snap) => {
      const name = ((snap.data() as UserDoc | undefined)?.displayName ?? "").trim().split(/\s+/)[0] ?? "";
      setFirstName(name);
    });
  }, [user]);

  const queue = useMemo(
    () =>
      events
        .filter((e) => CELEBRATED_KINDS.includes(e.kind) && !e.seenAt && !closed.has(e.id))
        .map((e) => ({ event: e, copy: celebrationFor(e, settings) }))
        .filter((c): c is { event: (typeof events)[number]; copy: NonNullable<typeof c.copy> } => c.copy !== null),
    [events, closed, settings],
  );

  function closeCelebration(eventId: string) {
    setClosed((prev) => new Set(prev).add(eventId));
    void updateDoc(doc(db, "tenants", tenantId, "rewardEvents", eventId), { seenAt: Timestamp.now() }).catch(
      () => undefined,
    );
  }

  if (!loading && !user) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <Trophy className="h-12 w-12" style={{ color: RW.g }} strokeWidth={2} />
        <h1 className="font-display text-2xl font-bold text-ink">Tus premios</h1>
        <p className="max-w-xs text-sm text-ink-soft">
          Ingresa para ver tus retos, descuentos y el club de {tenant.name}.
        </p>
        <Link
          href={`${base}/login`}
          className="h-11 rounded-full bg-ink px-6 text-sm font-semibold leading-[44px] text-white"
        >
          Ingresar
        </Link>
      </div>
    );
  }

  if (!settingsLoaded || !passesLoaded) {
    return (
      <div className="flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-3xl bg-white" />
        ))}
      </div>
    );
  }

  const validityByPackage = Object.fromEntries(packages.map((p) => [p.id, p.validityDays]));
  const m = studentRewardsModel(settings, passes, Date.now(), validityByPackage);
  const full = withPass(m);
  // The reward cards only look at packages that take part: a clase suelta, a trial class or
  // a courtesy pass never shows a goal, a discount or a club step.
  const rewardFull = withPass(
    studentRewardsModel(settings, passes.filter(passRewardsEligible), Date.now(), validityByPackage),
  );
  const { ritmo, flow, club } = settings;
  const current = m.pass;
  const pkg = current ? packages.find((p) => p.id === current.packageId) : undefined;
  const rewardPkg = rewardFull ? packages.find((p) => p.id === rewardFull.pass.packageId) : undefined;
  // Renewal price: the same package if it's still sold (and takes part), otherwise the cheapest one that does.
  const renewPkg =
    (rewardPkg?.active ? rewardPkg : undefined) ??
    [...packages].filter((p) => p.active && packageRewardsEligible(p)).sort((a, b) => a.price - b.price)[0];
  // Exactly what the server would discount if she bought that package right now.
  const renewDiscount = renewPkg ? previewRenewal(settings, passes, renewPkg).discount : 0;
  const celebration = queue[0];

  function closeHelp() {
    setHelpOpen(false);
    try {
      localStorage.setItem(introKey, "1");
    } catch {
      /* private mode: it just shows again next time */
    }
  }

  return (
    <div className="flex flex-col gap-[18px] pb-6">
      <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-ink/[0.06] bg-white px-4 py-3">
        <StatChip icon={Ticket} value={m.credits} color={RW.g} label="Créditos disponibles" />
        <StatChip
          icon={Hourglass}
          value={full && !full.needsRenewal ? full.daysLeft : 0}
          color={RW.aD}
          label="Días de vigencia"
        />
        {club.enabled && (
          <StatChip
            icon={Gem}
            value={`${rewardFull ? Math.min(rewardFull.clubCycle, club.cycles) : 0}/${club.cycles}`}
            color={RW.v}
            label={club.name}
          />
        )}
      </div>

      <div>
        <h1 className="font-display text-[26px] font-bold text-ink">Hola{firstName ? `, ${firstName}` : ""}</h1>
        {full ? (
          <p className="mt-1 text-sm text-ink-soft">
            {pkg?.name ?? "Pase personalizado"}
            {full.pass.bonusCredits ? ` + ${full.pass.bonusCredits} bonus` : ""} ·{" "}
            {full.tracksRitmo ? `comprado el ${shortDate(full.createdAt)}` : `vence el ${shortDate(full.expiresAt)}`}
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-soft">Compra tu primer paquete para empezar a ganar premios.</p>
        )}
      </div>

      {anyRewardEnabled(settings) && <RewardsHelpButton onClick={() => setHelpOpen(true)} />}

      {!anyRewardEnabled(settings) && (
        <p className="px-6 py-10 text-center text-sm text-ink-soft">
          Tu estudio no tiene recompensas activas por ahora.
        </p>
      )}

      {m.pendingBonus > 0 && (
        <p className="rounded-2xl px-4 py-3 text-sm font-bold text-white" style={{ background: RW.g }}>
          Tienes {m.pendingBonus === 1 ? "1 clase bonus" : `${m.pendingBonus} clases bonus`} esperándote en tu siguiente
          paquete.
        </p>
      )}

      {full ? (
        <>
          {ritmo.enabled &&
            (rewardFull && !rewardFull.needsRenewal && rewardFull.tracksRitmo ? (
              <RitmoCard m={rewardFull} cfg={ritmo} bookHref={base} />
            ) : (
              !full.needsRenewal && <RitmoPendingCard cfg={ritmo} bookHref={base} />
            ))}
          {flow.enabled && rewardFull ? (
            <FlowCard
              m={rewardFull}
              cfg={flow}
              listPrice={renewPkg?.price ?? null}
              discount={renewDiscount}
              renewHref={`${base}/precios`}
            />
          ) : (
            full.needsRenewal && (
              <Chunky bg={RW.g} shadow={RW.gD} href={`${base}/precios`}>
                {rewardFull ? "Renovar paquete" : "Ver paquetes"}
              </Chunky>
            )
          )}
          {club.enabled && rewardFull && (
            <ClubPath cycle={rewardFull.clubCycle} cfg={club} streakBroken={rewardFull.expired} />
          )}
        </>
      ) : (
        anyRewardEnabled(settings) && (
          <Chunky bg={RW.g} shadow={RW.gD} href={`${base}/precios`}>
            Ver paquetes
          </Chunky>
        )
      )}

      {anyRewardEnabled(settings) && <p className="px-1 text-xs text-ink-soft">{REWARDS_PAYMENT_NOTE}</p>}

      {helpOpen && (
        <RewardsExplainer
          settings={settings}
          packages={packages.filter((p) => p.active && packageRewardsEligible(p)).sort((a, b) => a.price - b.price)}
          onClose={closeHelp}
        />
      )}

      {celebration && !helpOpen && (
        <Celebration
          key={celebration.event.id}
          item={celebration.copy}
          onClose={() => closeCelebration(celebration.event.id)}
        />
      )}
    </div>
  );
}
