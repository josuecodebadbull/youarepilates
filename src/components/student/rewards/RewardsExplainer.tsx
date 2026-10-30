"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Gift, RotateCcw, Target, X, type LucideIcon } from "lucide-react";

import { campaignIncludes, flowDiscountFor, formatMxn, goalDaysFor } from "@/lib/rewards";
import type { PackageDoc, RewardsSettingsDoc } from "@/lib/types/firestore";
import { Chunky } from "@/components/student/rewards/RewardsUI";

/**
 * "¿Cómo funcionan tus premios?" — one page per active campaign, with our own SVG
 * illustrations, how to earn it, the prize, and the detail (goal per package, prices
 * with the discount, the club's gifts). Built from the studio's real settings, so what
 * it explains is exactly what the server applies.
 */

const EX = {
  ritmo: { c: "#328a78", d: "#1a594e", l: "#eef6f4", m: "#b0d5cc", t: undefined },
  flow: { c: "#fbbf24", d: "#d97706", l: "#fffbeb", m: "#fde68a", t: "#78350f" },
  club: { c: "#8b5cf6", d: "#6d28d9", l: "#f3e8ff", m: "#ddd0fb", t: undefined },
} as const;
type Palette = (typeof EX)[keyof typeof EX];

function Sparkle({ x, y, s = 1, fill }: { x: number; y: number; s?: number; fill: string }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0 -9 Q1.5 -1.5 9 0 Q1.5 1.5 0 9 Q-1.5 1.5 -9 0 Q-1.5 -1.5 0 -9Z"
      fill={fill}
    />
  );
}

function IlluRitmo({ bonus }: { bonus: number }) {
  const k = EX.ritmo;
  return (
    <svg viewBox="0 0 320 200" width="100%" className="block" aria-hidden>
      <circle cx="160" cy="104" r="86" fill={k.m} opacity=".45" />
      <g transform="translate(92 74)">
        <rect x="-9" y="-50" width="18" height="12" rx="4" fill={k.d} />
        <rect x="24" y="-40" width="12" height="9" rx="3" fill={k.d} transform="rotate(40 30 -36)" />
        <circle r="42" fill="#fff" stroke={k.d} strokeWidth="7" />
        <path d="M0 0 L0 -32 A32 32 0 0 1 30.4 9.9 Z" fill={k.c} />
        <circle r="5" fill={k.d} />
        <line x1="0" y1="0" x2="0" y2="-26" stroke={k.d} strokeWidth="5" strokeLinecap="round" />
      </g>
      <rect x="24" y="148" width="272" height="18" rx="9" fill="#fff" />
      <rect x="24" y="148" width="168" height="18" rx="9" fill={k.c} />
      {[44, 76, 108, 140, 172].map((x) => (
        <circle key={x} cx={x} cy="157" r="5" fill="#fff" />
      ))}
      <circle cx="252" cy="157" r="5" fill={k.m} />
      <circle cx="278" cy="157" r="5" fill={k.m} />
      <line x1="214" y1="102" x2="214" y2="162" stroke={k.d} strokeWidth="5" strokeLinecap="round" />
      <path d="M216 102 L246 112 L216 124 Z" fill={EX.flow.c} />
      <g transform="translate(248 58) rotate(-12)">
        <path d="M-40 -24 H40 V-8 A8 8 0 0 0 40 8 V24 H-40 V8 A8 8 0 0 0 -40 -8 Z" fill={EX.flow.c} />
        <line
          x1="-18"
          y1="-18"
          x2="-18"
          y2="18"
          stroke={EX.flow.t}
          strokeWidth="2"
          strokeDasharray="4 4"
          opacity=".5"
        />
        <text
          x="12"
          y="6"
          textAnchor="middle"
          fontFamily="var(--font-display)"
          fontWeight="700"
          fontSize="26"
          fill={EX.flow.t}
        >
          +{bonus}
        </text>
        <text
          x="12"
          y="18"
          textAnchor="middle"
          fontFamily="var(--font-sans)"
          fontWeight="800"
          fontSize="8"
          letterSpacing="1"
          fill={EX.flow.t}
        >
          {bonus === 1 ? "CLASE" : "CLASES"}
        </text>
      </g>
      <Sparkle x={292} y={22} fill={k.c} />
      <Sparkle x={200} y={34} s={0.6} fill={EX.flow.d} />
      <Sparkle x={36} y={120} s={0.7} fill={k.d} />
    </svg>
  );
}

function IlluFlow({ label }: { label: string }) {
  const k = EX.flow;
  const cells = Array.from({ length: 12 }, (_, i) => ({ x: 60 + (i % 4) * 26, y: 96 + Math.floor(i / 4) * 24, i }));
  return (
    <svg viewBox="0 0 320 200" width="100%" className="block" aria-hidden>
      <circle cx="150" cy="104" r="86" fill={k.m} opacity=".55" />
      <path
        d="M48 58 A96 96 0 0 1 222 40"
        fill="none"
        stroke={k.d}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray="2 12"
      />
      <path d="M214 26 L230 42 L210 50 Z" fill={k.d} />
      <rect x="44" y="54" width="126" height="120" rx="16" fill="#fff" />
      <path d="M44 70 A16 16 0 0 1 60 54 H154 A16 16 0 0 1 170 70 V84 H44 Z" fill={k.c} />
      <rect x="70" y="44" width="8" height="22" rx="4" fill={k.t} />
      <rect x="136" y="44" width="8" height="22" rx="4" fill={k.t} />
      {cells.map((c) => (
        <rect
          key={c.i}
          x={c.x - 9}
          y={c.y - 8}
          width="18"
          height="16"
          rx="4"
          fill={c.i === 6 ? EX.ritmo.c : c.i === 9 ? "#fff" : "#f3f4f6"}
        />
      ))}
      <circle cx="112" cy="144" r="14" fill="none" stroke="#ef4444" strokeWidth="4" />
      <path
        d="M103 97 l4 4 l8 -8"
        transform="translate(5 3)"
        fill="none"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g transform="translate(244 118) rotate(14)">
        <path d="M-34 -40 H18 L40 0 L18 40 H-34 A10 10 0 0 1 -44 30 V-30 A10 10 0 0 1 -34 -40 Z" fill={k.d} />
        <circle cx="20" cy="0" r="6" fill={k.l} />
        <text
          x="-14"
          y="4"
          textAnchor="middle"
          fontFamily="var(--font-display)"
          fontWeight="700"
          // "5%" fits big; "$60" or "$120" need a smaller size to clear the tag's hole.
          fontSize={label.length <= 2 ? 30 : label.length === 3 ? 24 : 19}
          fill="#fff"
        >
          {label}
        </text>
        <text
          x="-12"
          y="22"
          textAnchor="middle"
          fontFamily="var(--font-sans)"
          fontWeight="800"
          fontSize="11"
          letterSpacing="2"
          fill="#fff"
        >
          OFF
        </text>
      </g>
      <path d="M270 62 Q282 70 276 84" fill="none" stroke={k.t} strokeWidth="2.5" />
      <Sparkle x={290} y={170} fill={k.d} />
      <Sparkle x={196} y={176} s={0.6} fill={k.c} />
      <Sparkle x={30} y={150} s={0.7} fill={k.d} />
    </svg>
  );
}

function Tee({ x = 0, y = 0, s = 1 }: { x?: number; y?: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path
        d="M-14 -24 L-5 -27 Q0 -20 5 -27 L14 -24 L30 -10 L21 0 L15 -5 L15 24 L-15 24 L-15 -5 L-21 0 L-30 -10 Z"
        fill="#a8977f"
      />
      <path d="M-5 -27 Q0 -20 5 -27" fill="none" stroke="#8c7b64" strokeWidth="3" />
      <rect x="-6" y="-2" width="12" height="7" rx="2" fill="#8c7b64" />
    </g>
  );
}

function Sock({ x = 0, y = 0, s = 1 }: { x?: number; y?: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-10 -30 H10 V6 Q10 12 18 14 Q28 17 26 26 Q24 32 14 31 L-4 30 Q-12 29 -12 20 Z" fill="#efe4d6" />
      <rect x="-10" y="-30" width="20" height="9" rx="2" fill="#5b4a3a" opacity=".25" />
      {[
        [-4, 22],
        [3, 24],
        [10, 25],
        [17, 26],
        [-4, 14],
        [3, 16],
      ].map(([a, b], i) => (
        <circle key={i} cx={a} cy={b} r="1.8" fill="#5b4a3a" />
      ))}
    </g>
  );
}

function Band({ x = 0, y = 0, s = 1, fill = "#b07a5a" }: { x?: number; y?: number; s?: number; fill?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s}) rotate(-14)`}>
      <ellipse rx="26" ry="11" fill="none" stroke={fill} strokeWidth="9" />
      <rect x="-7" y="-15" width="14" height="9" rx="2" fill="#16181d" />
    </g>
  );
}

function IlluClub({ cycles }: { cycles: number }) {
  const k = EX.club;
  // Steps climb to the gift box. Long clubs draw three steps; the last one shows the total.
  const drawn = Math.min(cycles, 3);
  const steps = Array.from({ length: drawn }, (_, i) => ({
    x: 42 + i * 50,
    y: 160 - i * 26,
    n: i === drawn - 1 ? cycles : i + 1,
  }));
  const last = steps[steps.length - 1]!;
  return (
    <svg viewBox="0 0 320 200" width="100%" className="block" aria-hidden>
      <circle cx="210" cy="100" r="86" fill={k.m} opacity=".55" />
      <path
        d={`M${steps.map((p) => `${p.x} ${p.y}`).join(" L")} L218 130`}
        fill="none"
        stroke={k.d}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="2 9"
      />
      {steps.map((p) => (
        <g key={p.n}>
          <circle cx={p.x} cy={p.y + 4} r="19" fill={k.d} />
          <circle cx={p.x} cy={p.y} r="19" fill={k.c} />
          <text
            x={p.x}
            y={p.y + 7}
            textAnchor="middle"
            fontFamily="var(--font-display)"
            fontWeight="700"
            fontSize="20"
            fill="#fff"
          >
            {p.n}
          </text>
        </g>
      ))}
      <Tee x={204} y={50} s={0.95} />
      <Sock x={262} y={50} s={0.9} />
      <Band x={176} y={92} s={0.62} fill="#4b5563" />
      <Band x={288} y={98} s={0.55} />
      <rect x="196" y="120" width="96" height="62" rx="8" fill={k.c} />
      <rect x="186" y="104" width="116" height="22" rx="6" fill={k.d} transform="rotate(-6 244 115)" />
      <rect x="236" y="120" width="16" height="62" fill={EX.flow.c} />
      <path
        d="M244 110 q-22 -22 -30 -4 q6 10 30 4 q24 6 30 -4 q-8 -18 -30 4Z"
        fill={EX.flow.c}
        transform="rotate(-6 244 110)"
      />
      <Sparkle x={306} y={30} fill={k.c} />
      <Sparkle x={176} y={24} s={0.6} fill={EX.flow.d} />
      <Sparkle x={last.x - 30} y={last.y - 22} s={0.6} fill={k.d} />
    </svg>
  );
}

function Block({
  icon: Icon,
  k,
  label,
  children,
}: {
  icon: LucideIcon;
  k: Palette;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
        style={{ background: k.l, color: k.t ?? k.d, boxShadow: `inset 0 0 0 2px ${k.m}` }}
      >
        <Icon className="h-5 w-5" strokeWidth={2.4} />
      </span>
      <div className="min-w-0">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.08em]" style={{ color: k.t ?? k.d }}>
          {label}
        </div>
        <p className="mt-0.5 text-[15px] font-semibold leading-snug text-ink">{children}</p>
      </div>
    </div>
  );
}

interface PackageItem extends PackageDoc {
  id: string;
}

function RitmoGoals({ packages, settings }: { packages: PackageItem[]; settings: RewardsSettingsDoc }) {
  const k = EX.ritmo;
  return (
    <div className="grid gap-2.5">
      <div className="text-[13px] font-extrabold text-ink">
        {settings.ritmo.goalMode === "expiry" ? "Los paquetes que participan" : "Tu día meta según tu paquete"}
      </div>
      {packages.map((p) => {
        const goal = goalDaysFor(settings, p.id, p.creditAmount, p.validityDays);
        const pct = Math.min(100, (goal / p.validityDays) * 100);
        return (
          <div key={p.id} className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2.5">
            <span className="font-display text-lg font-bold leading-none text-ink">
              {p.creditAmount}
              <span className="font-sans text-[11px] font-semibold text-ink-faint"> clases</span>
            </span>
            <div>
              <div className="relative h-3 rounded-full bg-[#F3F4F6]">
                <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: k.c }} />
                <span
                  className="absolute -top-[3px] h-[18px] w-[18px] rounded-full border-[3px] border-white"
                  style={{ left: `calc(${pct}% - 9px)`, background: EX.flow.c }}
                />
              </div>
              <div className="mt-1 flex justify-between text-[11px] font-semibold text-ink-faint">
                {settings.ritmo.goalMode === "expiry" ? (
                  <span className="font-extrabold" style={{ color: k.d }}>
                    Tienes sus {p.validityDays} días de vigencia
                  </span>
                ) : (
                  <>
                    <span className="font-extrabold" style={{ color: k.d }}>
                      Meta: día {goal}
                    </span>
                    <span>Vence día {p.validityDays}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FlowTable({ packages, settings }: { packages: PackageItem[]; settings: RewardsSettingsDoc }) {
  const k = EX.flow;
  return (
    <div className="overflow-hidden rounded-2xl" style={{ border: `2px solid ${k.m}` }}>
      <div
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 px-3 py-2.5 text-[11px] font-extrabold uppercase tracking-[0.04em]"
        style={{ background: k.c, color: k.t }}
      >
        <span>Paquete</span>
        <span className="w-[64px] text-right">Ahorras</span>
        <span className="w-[72px] text-right">Pagas</span>
      </div>
      {packages.map((p, i) => {
        const off = flowDiscountFor(settings, p);
        return (
          <div
            key={p.id}
            className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-3 py-2.5"
            style={{ background: i % 2 ? k.l : "#fff" }}
          >
            <span className="text-sm font-bold leading-snug text-ink">{p.name}</span>
            <span className="w-[64px] text-right text-sm font-extrabold" style={{ color: EX.ritmo.d }}>
              −{formatMxn(off)}
            </span>
            <span className="w-[72px] text-right leading-tight">
              <s className="text-[11px] text-ink-faint">{formatMxn(p.price)}</s>
              <br />
              <b className="text-base text-ink">{formatMxn(p.price - off)}</b>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ClubGifts({
  reward,
  cycles,
  packageNames,
}: {
  reward: string;
  cycles: number;
  /** Set when the club is limited to some packages. */
  packageNames: string[] | null;
}) {
  const k = EX.club;
  return (
    <div className="grid gap-2.5">
      <div className="flex items-center gap-3 rounded-2xl border-2 border-ink/[0.08] bg-white p-3">
        <svg viewBox="-40 -40 80 80" width="64" height="64" aria-hidden className="shrink-0">
          <circle r="36" fill={k.l} />
          <Sock x={-12} y={2} s={0.8} />
          <Tee x={16} y={-4} s={0.62} />
        </svg>
        <div className="min-w-0">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.08em]" style={{ color: k.d }}>
            Tu premio
          </div>
          <p className="text-[15px] font-bold leading-snug text-ink">{reward}</p>
          <p className="text-xs text-ink-faint">Lo recoges en recepción.</p>
        </div>
      </div>
      {packageNames && packageNames.length > 0 && (
        <p className="text-[13px] leading-snug text-ink-soft">
          <strong className="text-ink">Aplica para:</strong> {packageNames.join(", ")}.
        </p>
      )}
      <div className="flex items-center gap-2.5 rounded-[14px] bg-[#F3F4F6] px-3 py-2.5 text-[13px] leading-snug text-ink-soft">
        <RotateCcw className="h-[18px] w-[18px] shrink-0" strokeWidth={2.4} />
        <span>
          Si un paquete vence antes de renovar, el club vuelve al paso 1. Al completar {cycles}, empiezas un nuevo
          ciclo.
        </span>
      </div>
    </div>
  );
}

export function RewardsExplainer({
  settings,
  packages,
  start = 0,
  onClose,
}: {
  settings: RewardsSettingsDoc;
  packages: PackageItem[];
  start?: number;
  onClose: () => void;
}) {
  const { ritmo, flow, club } = settings;
  const bonusText = ritmo.bonusCredits === 1 ? "1 clase bonus" : `${ritmo.bonusCredits} clases bonus`;
  // Each campaign explains only its own packages.
  const of = (campaign: { packageIds?: string[] }) => packages.filter((p) => campaignIncludes(campaign, p.id));
  const ritmoPackages = of(ritmo);
  const flowPackages = of(flow);
  const clubPackages = of(club);
  const flowAmounts = flowPackages.map((p) => flowDiscountFor(settings, p)).filter((n) => n > 0);
  const byAmount = flow.discountType === "amount";
  const flowLabel = byAmount ? formatMxn(Math.max(0, ...flowAmounts)) : `${flow.discountPct}%`;
  const flowGift = byAmount
    ? flowAmounts.length > 1 && Math.min(...flowAmounts) !== Math.max(...flowAmounts)
      ? `De ${formatMxn(Math.min(...flowAmounts))} a ${formatMxn(Math.max(...flowAmounts))} de descuento directo, según tu paquete.`
      : `${flowLabel} de descuento directo en tu siguiente paquete.`
    : `${flow.discountPct}% de descuento directo en tu siguiente compra.`;
  const pages = [
    ritmo.enabled && {
      key: "ritmo",
      k: EX.ritmo,
      name: ritmo.name,
      illu: <IlluRitmo bonus={ritmo.bonusCredits} />,
      how:
        ritmo.goalMode === "expiry"
          ? "Termina todas las clases de tu paquete antes de que venza."
          : "Termina todas las clases de tu paquete antes de tu día meta.",
      gift: `${bonusText} gratis en tu siguiente paquete.`,
      extra: ritmoPackages.length > 0 && <RitmoGoals packages={ritmoPackages} settings={settings} />,
    },
    flow.enabled && {
      key: "flow",
      k: EX.flow,
      name: flow.name,
      illu: <IlluFlow label={flowLabel} />,
      how: "Renueva antes o el mismo día en que vence tu paquete actual.",
      gift: flowGift,
      extra: flowPackages.length > 0 && <FlowTable packages={flowPackages} settings={settings} />,
    },
    club.enabled && {
      key: "club",
      k: EX.club,
      name: club.name,
      illu: <IlluClub cycles={club.cycles} />,
      how: `Compra ${club.cycles} paquetes seguidos, renovando cada uno antes de que venza el anterior.`,
      gift: `${club.reward}, de regalo al completar el club.`,
      extra: (
        <ClubGifts
          reward={club.reward}
          cycles={club.cycles}
          packageNames={clubPackages.length < packages.length ? clubPackages.map((p) => p.name) : null}
        />
      ),
    },
  ].filter(Boolean) as {
    key: string;
    k: Palette;
    name: string;
    illu: ReactNode;
    how: string;
    gift: string;
    extra: ReactNode;
  }[];

  const [index, setIndex] = useState(Math.min(start, Math.max(0, pages.length - 1)));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  if (pages.length === 0) return null;
  const page = pages[index]!;
  const k = page.k;
  const isLast = index === pages.length - 1;

  return (
    <div
      role="dialog"
      aria-modal
      aria-label="Cómo funcionan tus premios"
      className="rw-fade fixed inset-0 z-50 flex justify-center bg-ink/40"
    >
      {/* dvh: the height that's really visible, with mobile browser bars taken into account. */}
      <div className="flex h-full max-h-[100dvh] w-full max-w-md flex-col bg-white">
        <div className="flex items-center gap-2.5 px-4 pb-2.5 pt-3.5">
          <div className="flex flex-1 gap-1.5">
            {pages.map((p, j) => (
              <button
                key={p.key}
                onClick={() => setIndex(j)}
                aria-label={p.name}
                className="h-1.5 flex-1 rounded-full transition-colors"
                style={{ background: j <= index ? k.c : "#E5E7EB" }}
              />
            ))}
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F3F4F6] text-ink-soft"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.6} />
          </button>
        </div>

        <main
          key={page.key}
          // Blocks never shrink to fit: whatever doesn't fit scrolls (a squeezed table would
          // hide its rows). overscroll-contain keeps the page behind from scrolling instead.
          className="rw-slide flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-[18px] pb-6 pt-1 [&>*]:shrink-0"
        >
          <div>
            <div
              className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.08em]"
              style={{ color: k.t ?? k.d }}
            >
              <span
                className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full text-xs"
                style={{ background: k.c, color: k.t ?? "#fff" }}
              >
                {index + 1}
              </span>
              Beneficio {index + 1} de {pages.length}
            </div>
            <h2 className="mt-2 font-display text-[28px] font-bold leading-[1.1] text-ink">{page.name}</h2>
          </div>
          {/* On short phones the illustration gives up height so the text and table come up sooner. */}
          <div className="rounded-3xl px-1.5 pb-1 pt-2.5 [&>svg]:max-h-[26dvh]" style={{ background: k.l }}>
            {page.illu}
          </div>
          <div className="grid gap-3.5">
            <Block icon={Target} k={k} label="Cómo lo ganas">
              {page.how}
            </Block>
            <Block icon={Gift} k={k} label="Tu regalo">
              {page.gift}
            </Block>
          </div>
          {page.extra}
        </main>

        {/* The fade above the buttons hints that the page scrolls (iOS hides scrollbars). */}
        <div className="relative flex shrink-0 gap-2.5 border-t-2 border-[#F3F4F6] px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-3 before:pointer-events-none before:absolute before:inset-x-0 before:-top-8 before:h-7 before:bg-gradient-to-t before:from-white before:to-transparent">
          {index > 0 && (
            <button
              onClick={() => setIndex(index - 1)}
              aria-label="Anterior"
              className="rw-chunky flex w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-[#E5E7EB] bg-white text-ink-soft"
              style={{ ["--sh" as string]: "#D1D5DB" }}
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={2.6} />
            </button>
          )}
          <Chunky
            bg={k.c}
            shadow={k.d}
            color={k.t ?? "#fff"}
            onClick={() => (isLast ? onClose() : setIndex(index + 1))}
          >
            {isLast ? "¡Entendido!" : "Siguiente"}
            {!isLast && <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2.6} />}
          </Chunky>
        </div>
      </div>
    </div>
  );
}

/** Entry point on the Premios screen. */
export function RewardsHelpButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-[18px] border-2 border-ink/[0.08] bg-white py-2.5 pl-2.5 pr-3.5 text-left"
    >
      <span className="flex shrink-0">
        {[EX.ritmo.c, EX.flow.c, EX.club.c].map((c, i) => (
          <span
            key={c}
            className="h-[26px] w-[26px] rounded-full border-[3px] border-white"
            style={{ background: c, marginLeft: i ? -9 : 0 }}
          />
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-sm text-ink">¿Cómo funcionan tus premios?</b>
        <span className="text-xs text-ink-faint">Beneficios por ser constante</span>
      </span>
      <ArrowRight className="h-5 w-5 text-ink-faint" strokeWidth={2.4} />
    </button>
  );
}
