"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { Gem, Gift, RefreshCw, Zap, type LucideIcon } from "lucide-react";
import { PlanGate } from "@/components/admin/PlanGate";

import { auth, db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { formatMoney } from "@/lib/admin/data";
import {
  flowDiscountFor,
  goalDaysFor,
  useRewardsSettings,
  DAY_MS,
  type RewardEvent,
  packageRewardsEligible,
  campaignIncludes,
} from "@/lib/rewards";
import type { PackageDoc, RewardEventDoc, RewardsSettingsDoc, UserDoc } from "@/lib/types/firestore";
import { PageHeader } from "@/components/ui/PageHeader";
import { sheetInputClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { Switch, cardClass } from "@/components/admin/ui";

interface PackageItem extends PackageDoc {
  id: string;
}

type CampaignKey = keyof Pick<RewardsSettingsDoc, "ritmo" | "flow" | "club">;

export default function RecompensasPage() {
  return (
    <div className="flex max-w-[960px] flex-col">
      <PlanGate
        feature="rewards"
        title="Recompensas para tus alumnas"
        description="Premia la constancia: tus alumnas ganan clases bonus, descuentos por renovar a tiempo y regalos por seguir contigo. Todo se calcula solo, al vender cada paquete."
        points={[
          "Reto Ritmo: clases bonus si terminan su paquete a tiempo",
          "Flow: descuento por renovar antes de que venza",
          "Club: un regalo por renovar varios paquetes seguidos",
        ]}
      >
        <RewardsEditor />
      </PlanGate>
    </div>
  );
}

function RewardsEditor() {
  const { tenantId } = useTenant();
  const { claims } = useAuth();
  const toast = useToast();
  const isOwner = claims?.role === "tenant_owner" || claims?.role === "superadmin";
  const { settings, loaded } = useRewardsSettings(tenantId, { raw: true });
  const [draft, setDraft] = useState<RewardsSettingsDoc | null>(null);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();

  // Start editing from the saved settings once; after that the draft is the source of truth.
  useEffect(() => {
    if (loaded && !draft) setDraft(settings);
  }, [loaded, settings, draft]);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "tenants", tenantId, "packages"), where("active", "==", true), orderBy("price", "asc")),
        (snap) => setPackages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PackageDoc) }))),
      ),
    [tenantId],
  );

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  // Every edit saves on its own, debounced so typing a number is one write.
  function update<K extends CampaignKey>(key: K, patch: Partial<RewardsSettingsDoc[K]>) {
    if (!draft) return;
    const next = { ...draft, [key]: { ...draft[key], ...patch } };
    setDraft(next);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        await setDoc(doc(db, "tenants", tenantId, "settings", "rewards"), {
          ritmo: next.ritmo,
          flow: next.flow,
          club: next.club,
          updatedAt: serverTimestamp(),
          updatedBy: auth.currentUser?.uid ?? "",
        });
        toast("Recompensas guardadas");
      } catch {
        toast("No se pudo guardar. Revisa tu conexión.");
      }
    }, 700);
  }

  if (!isOwner) {
    return (
      <div className="flex max-w-[860px] flex-col gap-[18px]">
        <PageHeader title="Recompensas" />
        <p className={`${cardClass} p-5 text-sm text-ink-soft`}>
          Solo el dueño del estudio puede configurar las recompensas.
        </p>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="flex max-w-[860px] flex-col gap-4">
        <PageHeader title="Recompensas" />
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${cardClass} h-40 animate-pulse`} />
        ))}
      </div>
    );
  }

  const { ritmo, flow, club } = draft;
  // Clases sueltas/de prueba no cuentan para recompensas — no tiene sentido configurarles
  // una meta Ritmo o un descuento Flow.
  const rewardablePackages = packages.filter((p) => packageRewardsEligible(p));

  // Each campaign picks its own packages. Never stored as "undefined": the first switch
  // writes the full list, so "all of them" and "these ones" are both explicit.
  const inCampaign = (key: CampaignKey, id: string) => campaignIncludes(draft![key], id);
  function togglePackage(key: CampaignKey, id: string, on: boolean) {
    const current = draft![key].packageIds ?? rewardablePackages.map((p) => p.id);
    const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id);
    update(key, { packageIds: next } as Partial<RewardsSettingsDoc[typeof key]>);
  }
  const participates = (key: CampaignKey, p: PackageItem) => (
    <Switch
      key="on"
      checked={inCampaign(key, p.id)}
      onChange={(on) => togglePackage(key, p.id, on)}
      label={`${p.name} participa`}
    />
  );
  const off = <span className="text-ink-faint">—</span>;
  const goalByExpiry = ritmo.goalMode === "expiry";
  const flowByAmount = flow.discountType === "amount";

  return (
    <div className="flex max-w-[860px] flex-col gap-4">
      <PageHeader
        title="Recompensas"
        description="Campañas que premian la constancia de tus alumnas. Los cambios aplican de inmediato, también a los paquetes en curso; lo ya ganado se respeta. Solo cuentan los paquetes pagados con transferencia o efectivo."
      />

      <div className="-mt-6 flex flex-col gap-4">
        {packages.length > rewardablePackages.length && (
          <p className={`${cardClass} px-5 py-3.5 text-[13px] leading-snug text-ink-soft`}>
            <strong className="text-ink">No participan:</strong>{" "}
            {packages
              .filter((p) => !packageRewardsEligible(p))
              .map((p) => p.name)
              .join(", ")}
            . Las clases sueltas, de prueba y de cortesía no cuentan para Ritmo, Flow ni Club. Cámbialo en{" "}
            <Link href="/admin/paquetes" className="font-semibold text-brand-700 underline underline-offset-2">
              Paquetes
            </Link>{" "}
            → «Cuenta para recompensas».
          </p>
        )}
        <CampaignCard
          icon={Zap}
          iconClass="bg-brand-50 text-brand-700"
          name={ritmo.name}
          enabled={ritmo.enabled}
          onToggle={(enabled) => update("ritmo", { enabled })}
          onRename={(name) => update("ritmo", { name })}
          mechanic={
            goalByExpiry
              ? "Si la alumna usa todas sus clases antes de que venza el paquete, gana clases bonus en su siguiente paquete."
              : "Si la alumna usa todo su paquete antes de la meta, gana clases bonus en su siguiente paquete."
          }
          footer="Costo: una clase por alumna que cumple, normalmente en un lugar que iba a quedar libre."
        >
          <div className="mb-3 flex flex-wrap items-center gap-x-7 gap-y-2.5 text-sm text-ink">
            <span className="flex items-center gap-2.5">
              Regalo:
              <NumberField
                value={ritmo.bonusCredits}
                min={1}
                max={5}
                onChange={(bonusCredits) => update("ritmo", { bonusCredits })}
                suffix={ritmo.bonusCredits === 1 ? "clase bonus" : "clases bonus"}
                label="Clases bonus"
              />
            </span>
            <span className="flex items-center gap-2.5">
              Meta:
              <Segmented
                value={goalByExpiry ? "expiry" : "days"}
                onChange={(goalMode) => update("ritmo", { goalMode })}
                options={[
                  ["expiry", "Antes de que venza"],
                  ["days", "En ciertos días"],
                ]}
                label="Tipo de meta"
              />
            </span>
          </div>
          <PackageTable
            packages={rewardablePackages}
            head={["Paquete", "Participa", "Vigencia", "Meta Ritmo"]}
            row={(p) => [
              participates("ritmo", p),
              `${p.validityDays} días`,
              !inCampaign("ritmo", p.id) ? (
                off
              ) : goalByExpiry ? (
                `Antes de que venza (${p.validityDays} días)`
              ) : (
                <NumberField
                  key="goal"
                  value={goalDaysFor(draft, p.id, p.creditAmount, p.validityDays)}
                  min={1}
                  max={p.validityDays}
                  suffix="días o menos"
                  label={`Meta de ${p.name}`}
                  onChange={(days) =>
                    update("ritmo", {
                      goalDaysByPackage: {
                        ...ritmo.goalDaysByPackage,
                        [p.id]: days,
                      },
                    })
                  }
                />
              ),
            ]}
          />
          <p className="mt-2.5 text-xs text-ink-faint">
            Cuenta la fecha de su última clase: si la alumna reserva todo pero cancela después, el reto se recalcula.
          </p>
        </CampaignCard>

        <CampaignCard
          icon={RefreshCw}
          iconClass="bg-[#fffbeb] text-[#b45309]"
          name={flow.name}
          enabled={flow.enabled}
          onToggle={(enabled) => update("flow", { enabled })}
          onRename={(name) => update("flow", { name })}
          mechanic="Descuento directo al renovar antes o el mismo día que vence el paquete actual."
        >
          <div className="mb-3 flex flex-wrap items-center gap-x-7 gap-y-2.5 text-sm text-ink">
            <span className="flex items-center gap-2.5">
              Descuento:
              <Segmented
                value={flowByAmount ? "amount" : "percent"}
                onChange={(discountType) => update("flow", { discountType })}
                options={[
                  ["percent", "Porcentaje"],
                  ["amount", "Monto por paquete"],
                ]}
                label="Tipo de descuento"
              />
              {!flowByAmount && (
                <NumberField
                  value={flow.discountPct}
                  min={1}
                  max={30}
                  suffix="%"
                  label="Porcentaje de descuento"
                  onChange={(discountPct) => update("flow", { discountPct })}
                />
              )}
            </span>
            <span className="flex items-center gap-2.5">
              Avisar en la app:
              <NumberField
                value={flow.noticeDays}
                min={1}
                max={15}
                suffix="días antes de vencer"
                label="Días de aviso"
                onChange={(noticeDays) => update("flow", { noticeDays })}
              />
            </span>
          </div>
          <PackageTable
            packages={rewardablePackages}
            head={["Paquete", "Participa", "Precio lista", "Descuento", "Precio preferencial"]}
            row={(p) => {
              if (!inCampaign("flow", p.id)) return [participates("flow", p), formatMoney(p.price), off, off];
              const discount = flowDiscountFor(draft, p);
              return [
                participates("flow", p),
                formatMoney(p.price),
                flowByAmount ? (
                  <NumberField
                    key="amount"
                    value={flow.amountByPackage?.[p.id] ?? 0}
                    min={0}
                    max={p.price}
                    prefix="$"
                    label={`Descuento de ${p.name}`}
                    onChange={(amount) =>
                      update("flow", {
                        amountByPackage: {
                          ...(flow.amountByPackage ?? {}),
                          [p.id]: amount,
                        },
                      })
                    }
                  />
                ) : (
                  <span key="off" className="text-[#B42318]">
                    −{formatMoney(discount)}
                  </span>
                ),
                <span key="final" className="font-bold">
                  {formatMoney(p.price - discount)}
                </span>,
              ];
            }}
          />
        </CampaignCard>

        <CampaignCard
          icon={Gem}
          iconClass="bg-[#f3e8ff] text-[#6d28d9]"
          name={club.name}
          enabled={club.enabled}
          onToggle={(enabled) => update("club", { enabled })}
          onRename={(name) => update("club", { name })}
          mechanic="Premio físico por comprar paquetes consecutivos sin dejar que ninguno venza."
          footer={
            <>
              Costo real por premio: <strong>{formatMoney(club.unitCost)}</strong>. Si un paquete vence sin renovar, el
              conteo vuelve a 1.
            </>
          }
        >
          <div className="grid gap-4 text-sm sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 font-semibold text-ink">
              Paquetes consecutivos
              <NumberField
                value={club.cycles}
                min={2}
                max={12}
                suffix="paquetes"
                label="Paquetes consecutivos"
                onChange={(cycles) => update("club", { cycles })}
              />
            </label>
            <label className="flex flex-col gap-1.5 font-semibold text-ink">
              Premio
              <input
                value={club.reward}
                maxLength={80}
                onChange={(e) => update("club", { reward: e.target.value })}
                className={sheetInputClass}
              />
            </label>
            <label className="flex flex-col gap-1.5 font-semibold text-ink">
              Costo por premio
              <NumberField
                value={club.unitCost}
                min={0}
                max={5000}
                suffix="MXN"
                label="Costo por premio"
                onChange={(unitCost) => update("club", { unitCost })}
              />
            </label>
          </div>
          <div className="mt-4">
            <PackageTable
              packages={rewardablePackages}
              head={["Paquete", "Participa"]}
              row={(p) => [participates("club", p)]}
            />
          </div>
        </CampaignCard>

        <ClubDeliveries tenantId={tenantId} />
        <Results tenantId={tenantId} settings={draft} />
      </div>
    </div>
  );
}

function CampaignCard({
  icon: Icon,
  iconClass,
  name,
  enabled,
  onToggle,
  onRename,
  mechanic,
  footer,
  children,
}: {
  icon: LucideIcon;
  iconClass: string;
  name: string;
  enabled: boolean;
  onToggle: (next: boolean) => void;
  onRename: (next: string) => void;
  mechanic: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <header className="flex items-center gap-3.5 border-b border-ink/[0.06] px-5 py-4">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconClass}`}>
          <Icon className="h-5 w-5" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <input
            value={name}
            maxLength={60}
            onChange={(e) => onRename(e.target.value)}
            aria-label="Nombre de la campaña"
            className="w-full rounded-md bg-transparent font-display text-lg font-semibold text-ink outline-none focus:bg-[#F7F6F3]"
          />
          <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">{mechanic}</p>
        </div>
        <span className={`hidden text-xs font-semibold sm:inline ${enabled ? "text-brand-700" : "text-ink-faint"}`}>
          {enabled ? "Activa" : "Pausada"}
        </span>
        <Switch checked={enabled} onChange={onToggle} label={`Activar ${name}`} />
      </header>
      <div className={`px-5 py-4 transition-opacity ${enabled ? "" : "opacity-60"}`}>{children}</div>
      {footer && (
        <footer className="border-t border-ink/[0.06] bg-[#FAF9F6] px-5 py-3 text-[13px] text-ink-soft">
          {footer}
        </footer>
      )}
    </section>
  );
}

function PackageTable({
  packages,
  head,
  row,
}: {
  packages: PackageItem[];
  head: string[];
  row: (p: PackageItem) => ReactNode[];
}) {
  if (packages.length === 0) {
    return <p className="text-sm text-ink-faint">Crea paquetes activos en Paquetes para configurarlos aquí.</p>;
  }
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[480px] text-left text-sm">
        <thead>
          <tr className="border-b border-ink/[0.08] text-xs font-semibold uppercase tracking-[0.04em] text-ink-faint">
            {head.map((h) => (
              <th key={h} className="px-2 py-2.5 first:pl-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/[0.05]">
          {packages.map((p) => (
            <tr key={p.id}>
              <td className="py-2.5 pr-2 font-semibold text-ink">{p.name}</td>
              {row(p).map((cell, i) => (
                <td key={i} className="px-2 py-2.5 text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Two or three exclusive choices in a row (meta por vencimiento / por días, % / monto). */
function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (next: T) => void;
  options: [T, string][];
  label: string;
}) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex rounded-xl bg-[#F3F2EE] p-1">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={`h-8 rounded-lg px-3 text-[13px] font-semibold ${
            value === key ? "bg-white text-ink shadow-sm" : "text-ink-soft"
          }`}
        >
          {text}
        </button>
      ))}
    </span>
  );
}

function NumberField({
  value,
  min,
  max,
  onChange,
  prefix,
  suffix,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  prefix?: string;
  suffix?: string;
  label: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <span className="inline-flex items-center gap-2 font-normal">
      {prefix && <span className="text-[13px] font-semibold text-ink-soft">{prefix}</span>}
      <input
        type="number"
        inputMode="numeric"
        value={text}
        min={min}
        max={max}
        aria-label={label}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value === "") return;
          onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value)) || min)));
        }}
        onBlur={() => setText(String(value))}
        className="h-10 w-[72px] rounded-xl border border-ink/[0.14] bg-white px-2.5 text-sm font-semibold text-ink focus:border-brand-600 focus:outline-none"
      />
      {suffix && <span className="text-[13px] text-ink-soft">{suffix}</span>}
    </span>
  );
}

/** Club prizes won but not handed over yet. */
function ClubDeliveries({ tenantId }: { tenantId: string }) {
  const toast = useToast();
  const [events, setEvents] = useState<RewardEvent[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "tenants", tenantId, "rewardEvents"), where("kind", "==", "club_completed")),
        (snap) =>
          setEvents(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as RewardEventDoc) }))
              .filter((e) => !e.deliveredAt)
              .sort((a, b) => a.at.toMillis() - b.at.toMillis()),
          ),
      ),
    [tenantId],
  );

  useEffect(() => {
    const missing = [...new Set(events.map((e) => e.studentId))].filter((id) => !(id in names));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (id) => {
        const snap = await getDoc(doc(db, "users", id)).catch(() => null);
        const user = snap?.data() as UserDoc | undefined;
        return [id, user?.displayName || user?.email || "Alumna"] as const;
      }),
    ).then((pairs) => setNames((prev) => ({ ...prev, ...Object.fromEntries(pairs) })));
  }, [events, names]);

  async function deliver(eventId: string) {
    setBusy(eventId);
    try {
      await httpsCallable(functions, "markClubDelivered")({ eventId });
      toast("Premio entregado");
    } catch {
      toast("No se pudo marcar. Intenta de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  if (events.length === 0) return null;
  return (
    <section className={`${cardClass} flex flex-col gap-3 p-5`}>
      <div className="flex items-center gap-2.5">
        <Gift className="h-5 w-5 text-[#6d28d9]" strokeWidth={2} />
        <h2 className="text-lg font-semibold text-ink">Premios por entregar</h2>
        <span className="rounded-full bg-[#f3e8ff] px-2 py-0.5 text-xs font-bold text-[#6d28d9]">{events.length}</span>
      </div>
      <ul className="flex flex-col divide-y divide-ink/[0.06]">
        {events.map((e) => (
          <li key={e.id} className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink">{names[e.studentId] ?? "…"}</span>
              <span className="block truncate text-xs text-ink-soft">
                {e.label} · ganado el{" "}
                {e.at.toDate().toLocaleDateString("es-MX", {
                  day: "numeric",
                  month: "short",
                })}
              </span>
            </span>
            <button
              onClick={() => void deliver(e.id)}
              disabled={busy === e.id}
              className="h-10 shrink-0 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
            >
              {busy === e.id ? "Guardando…" : "Entregado"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the campaigns did in the last 30 days: how many students and what it cost. */
function Results({ tenantId, settings }: { tenantId: string; settings: RewardsSettingsDoc }) {
  const [events, setEvents] = useState<RewardEventDoc[]>([]);
  const since = useMemo(() => Timestamp.fromMillis(Date.now() - 30 * DAY_MS), []);

  useEffect(
    () =>
      onSnapshot(query(collection(db, "tenants", tenantId, "rewardEvents"), where("at", ">=", since)), (snap) =>
        setEvents(snap.docs.map((d) => d.data() as RewardEventDoc)),
      ),
    [tenantId, since],
  );

  const sum = (kind: RewardEventDoc["kind"]) => events.filter((e) => e.kind === kind).reduce((a, e) => a + e.value, 0);
  const count = (kind: RewardEventDoc["kind"]) => events.filter((e) => e.kind === kind).length;
  const tiles = [
    {
      label: settings.ritmo.name,
      value: `${count("ritmo_earned")}`,
      hint: `retos cumplidos · ${sum("ritmo_applied")} clases bonus dadas`,
    },
    {
      label: settings.flow.name,
      value: `${count("flow_discount")}`,
      hint: `renovaciones a tiempo · ${formatMoney(sum("flow_discount"))} en descuentos`,
    },
    {
      label: settings.club.name,
      value: `${count("club_completed")}`,
      hint: `premios ganados · ${formatMoney(sum("club_completed"))} de costo`,
    },
  ];

  return (
    <section className={`${cardClass} flex flex-col gap-3 p-5`}>
      <h2 className="text-lg font-semibold text-ink">Resultados · últimos 30 días</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl bg-[#F7F6F3] p-4">
            <p className="truncate text-[13px] text-ink-soft">{t.label}</p>
            <p className="font-display text-[28px] font-semibold leading-tight text-ink">{t.value}</p>
            <p className="text-xs text-ink-faint">{t.hint}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
