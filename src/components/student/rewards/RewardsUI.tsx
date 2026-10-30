"use client";

import Link from "next/link";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import {
  CalendarPlus,
  Check,
  Flag,
  Gem,
  Gift,
  Lock,
  PiggyBank,
  RefreshCw,
  RotateCcw,
  Star,
  TicketPlus,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { formatMxn, shortDate, type RewardEvent, type RewardsModel } from "@/lib/rewards";
import type { RewardsSettingsDoc } from "@/lib/types/firestore";

/** Campaign colors from the rewards handoff: green (Ritmo), amber (Flow), violet (Club). */
export const RW = {
  g: "#328a78",
  gD: "#1a594e",
  a: "#fbbf24",
  aD: "#d97706",
  aT: "#78350f",
  aL: "#fffbeb",
  v: "#8b5cf6",
  vD: "#6d28d9",
  vL: "#f3e8ff",
} as const;

type Model = RewardsModel;

/** "Chunky" game button: sits on a 5px shadow and sinks into it when pressed. */
export function Chunky({
  children,
  href,
  onClick,
  bg,
  shadow,
  color = "#fff",
  disabled,
}: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  bg: string;
  shadow: string;
  color?: string;
  disabled?: boolean;
}) {
  const className =
    "rw-chunky flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-[13px] text-[15px] font-extrabold uppercase tracking-[0.04em]";
  const style = {
    "--sh": shadow,
    background: disabled ? "#E6E4DF" : bg,
    color: disabled ? "#8A8D96" : color,
  } as CSSProperties;
  if (href && !disabled) {
    return (
      <Link href={href} className={className} style={style}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={className} style={style}>
      {children}
    </button>
  );
}

export function StatChip({
  icon: Icon,
  value,
  color,
  label,
}: {
  icon: LucideIcon;
  value: ReactNode;
  color: string;
  label: string;
}) {
  return (
    <span title={label} className="inline-flex items-center gap-1.5 text-[15px] font-extrabold" style={{ color }}>
      <Icon className="h-5 w-5" strokeWidth={2.4} aria-hidden />
      <span className="sr-only">{label}: </span>
      {value}
    </span>
  );
}

function Ring({ value, total, size = 124 }: { value: number; total: number; size?: number }) {
  const r = (size - 16) / 2;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <svg width={size} height={size} className="block -rotate-90" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth={14} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#fff"
        strokeWidth={14}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - pct)}
        style={{ transition: "stroke-dashoffset .7s cubic-bezier(.3,1.4,.5,1)" }}
      />
    </svg>
  );
}

function Eyebrow({ icon: Icon, children, color }: { icon: LucideIcon; children: ReactNode; color?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.08em]" style={{ color }}>
      <Icon className="h-[15px] w-[15px]" strokeWidth={2.6} aria-hidden />
      {children}
    </div>
  );
}

export function RitmoCard({ m, cfg, bookHref }: { m: Model; cfg: RewardsSettingsDoc["ritmo"]; bookHref: string }) {
  const { used, total, day, goal, ritmoState, validity } = m;
  const left = total - used;
  const daysToGoal = Math.max(0, goal - day);
  const copy = {
    done: [
      "¡Reto cumplido!",
      `Tu${cfg.bonusCredits === 1 ? " clase bonus te espera" : `s ${cfg.bonusCredits} clases bonus te esperan`} en tu siguiente paquete.`,
    ],
    ahead: [
      "¡Vas volando!",
      `Te faltan ${left} ${left === 1 ? "clase" : "clases"} y tienes ${daysToGoal} días para ganar tu bonus.`,
    ],
    tight: [
      "¡Acelera el ritmo!",
      `Te faltan ${left} ${left === 1 ? "clase" : "clases"} en ${daysToGoal} días. Reserva hoy.`,
    ],
    missed: ["Esta vez no se logró", "En tu siguiente paquete vuelves a intentarlo."],
  }[ritmoState];
  const missed = ritmoState === "missed";
  const goalPct = Math.min(100, (goal / validity) * 100);
  const dayPct = Math.min(100, (day / validity) * 100);

  return (
    <section
      className="rounded-3xl p-[18px] text-white"
      style={{ background: missed ? "#8A8D96" : RW.g, boxShadow: `0 5px 0 ${missed ? "#6B6E76" : RW.gD}` }}
    >
      <Eyebrow icon={Zap}>
        <span className="opacity-90">{cfg.name}</span>
      </Eyebrow>
      <div className="mt-3 flex items-center gap-4">
        <div className="relative shrink-0">
          <Ring value={used} total={total} />
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span key={used} className="rw-pop font-display text-4xl font-bold leading-none">
              {used}
              <span className="text-lg opacity-75">/{total}</span>
            </span>
            <span className="mt-0.5 text-[11px] font-bold opacity-85">CLASES</span>
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="font-display text-[22px] font-bold leading-tight">{copy[0]}</h3>
          <p className="mt-1.5 text-sm leading-snug">{copy[1]}</p>
        </div>
      </div>
      <div className="mt-4">
        <div className="relative h-3 rounded-full bg-black/[0.18]">
          <div
            className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
            style={{ width: `${dayPct}%`, background: day > goal ? "rgba(255,255,255,.5)" : "#fff" }}
          />
          <div
            className="absolute -top-2 flex h-[26px] w-[26px] items-center justify-center rounded-full border-[3px] border-white"
            style={{ left: `calc(${goalPct}% - 13px)`, background: RW.a, color: RW.aT }}
            aria-hidden
          >
            <Flag className="h-3 w-3" strokeWidth={3} />
          </div>
        </div>
        <div className="mt-2 flex justify-between text-xs font-bold opacity-90">
          <span>Día {day}</span>
          <span>Meta: día {goal}</span>
          <span>Vence día {validity}</span>
        </div>
      </div>
      <div className="mt-4">
        <Chunky
          bg="#fff"
          shadow="rgba(0,0,0,.2)"
          color={missed ? "#3B3E46" : RW.gD}
          href={bookHref}
          disabled={m.left <= 0 || m.expired}
        >
          <CalendarPlus className="h-[18px] w-[18px]" strokeWidth={2.6} />
          {m.left <= 0 ? "Paquete completo" : "Reservar clase"}
        </Chunky>
      </div>
    </section>
  );
}

/** Ritmo is on but this pass can't take part (bought before the feature, so no start date). */
export function RitmoPendingCard({ cfg, bookHref }: { cfg: RewardsSettingsDoc["ritmo"]; bookHref: string }) {
  return (
    <section className="rounded-3xl border-2 bg-white p-[18px]" style={{ borderColor: RW.g }}>
      <Eyebrow icon={Zap} color={RW.gD}>
        {cfg.name}
      </Eyebrow>
      <h3 className="mt-2.5 font-display text-[22px] font-bold leading-tight text-ink">
        Tu reto empieza con tu próximo paquete
      </h3>
      <p className="mb-4 mt-1.5 text-sm leading-snug text-ink-soft">
        Usa todas las clases de tu siguiente paquete antes de la meta y gana{" "}
        {cfg.bonusCredits === 1 ? "1 clase bonus" : `${cfg.bonusCredits} clases bonus`}. Mientras, sigue con tus clases.
      </p>
      <Chunky bg={RW.g} shadow={RW.gD} href={bookHref}>
        <CalendarPlus className="h-[18px] w-[18px]" strokeWidth={2.6} />
        Reservar clase
      </Chunky>
    </section>
  );
}

export function FlowCard({
  m,
  cfg,
  listPrice,
  discount,
  renewHref,
}: {
  m: Model;
  cfg: RewardsSettingsDoc["flow"];
  listPrice: number | null;
  /** MXN off the renewal package when buying on time (a % or the studio's fixed amount). */
  discount: number;
  renewHref: string;
}) {
  const off = listPrice ? discount : 0;
  const expiry = shortDate(m.expiresAt);

  if (m.expired) {
    return (
      <section className="rounded-3xl border-2 border-ink/[0.08] bg-white p-[18px]">
        <Eyebrow icon={RefreshCw} color="#8A8D96">
          {cfg.name}
        </Eyebrow>
        <p className="mb-3.5 mt-2.5 text-[15px] font-semibold text-ink">
          Tu paquete venció el {expiry}. Renueva{listPrice ? ` a precio de lista (${formatMxn(listPrice)})` : ""} y
          retoma tu ritmo.
        </p>
        <Chunky bg={RW.g} shadow={RW.gD} href={renewHref}>
          Renovar paquete
        </Chunky>
      </section>
    );
  }

  const hot = m.daysLeft <= cfg.noticeDays || m.left <= 1;
  return (
    <section
      className={`rounded-3xl p-[18px] ${hot ? "rw-wiggle" : "border-2"}`}
      style={{
        background: hot ? RW.a : RW.aL,
        borderColor: RW.a,
        color: RW.aT,
        boxShadow: hot ? `0 5px 0 ${RW.aD}` : "none",
      }}
    >
      <Eyebrow icon={RefreshCw}>{cfg.name}</Eyebrow>
      <div className="mt-3 flex items-center gap-3.5">
        <div
          className="flex h-[72px] w-[72px] shrink-0 flex-col items-center justify-center rounded-[20px]"
          style={{ background: hot ? "#fff" : RW.a }}
        >
          <span className="font-display text-[30px] font-bold leading-none">{m.daysLeft}</span>
          <span className="text-[11px] font-extrabold">{m.daysLeft === 1 ? "DÍA" : "DÍAS"}</span>
        </div>
        <div>
          <p className="text-[15px] font-bold leading-snug">
            Renueva antes del {expiry}
            {off > 0 ? ` y ahorra ${formatMxn(off)}` : " y mantén tu racha"}
          </p>
          {listPrice !== null && (
            <p className="mt-1.5 text-sm">
              <s className="opacity-70">{formatMxn(listPrice)}</s>{" "}
              <strong className="text-lg">{formatMxn(listPrice - off)}</strong>
            </p>
          )}
        </div>
      </div>
      <div className="mt-3.5">
        <Chunky bg={hot ? "#fff" : RW.a} shadow={hot ? "rgba(0,0,0,.18)" : RW.aD} color={RW.aT} href={renewHref}>
          {off > 0 ? `Renovar y ahorrar ${formatMxn(off)}` : "Renovar a tiempo"}
        </Chunky>
      </div>
    </section>
  );
}

const ZIGZAG = [0, 44, 0, -44];

export function ClubPath({
  cycle,
  cfg,
  streakBroken,
}: {
  cycle: number;
  cfg: RewardsSettingsDoc["club"];
  streakBroken: boolean;
}) {
  const n = cfg.cycles;
  const cur = Math.min(cycle, n);
  return (
    <section className="rounded-3xl border-2 border-ink/[0.08] bg-white px-[18px] pb-6 pt-[18px]">
      <Eyebrow icon={Gem} color={RW.vD}>
        {cfg.name}
      </Eyebrow>
      <p className="mt-2 text-[15px] font-bold leading-snug text-ink">
        {streakBroken
          ? `Tu paquete venció: al renovar empiezas de nuevo en el paquete 1 de ${n}.`
          : cur >= n
            ? `¡Completaste el club! Recoge tus ${cfg.reward} en recepción.`
            : `Paquete ${cur} de ${n}. Renueva sin que venza para ganar ${cfg.reward}.`}
      </p>
      <ol className="mt-12 flex flex-col items-center gap-12" aria-label={`Paquete ${cur} de ${n}`}>
        {Array.from({ length: n }, (_, idx) => idx + 1).map((i) => {
          const done = i < cur || (i === cur && cur >= n);
          const now = i === cur && cur < n;
          const last = i === n;
          const Icon = last ? Gift : done ? Check : now ? Star : Lock;
          const bg = last && !done ? (now ? RW.a : "#E6E4DF") : done || now ? RW.v : "#E6E4DF";
          const sh = last && !done ? (now ? RW.aD : "#D6D4CE") : done || now ? RW.vD : "#D6D4CE";
          return (
            <li key={i} className="relative" style={{ transform: `translateX(${ZIGZAG[(i - 1) % 4]}px)` }}>
              {now && (
                <span
                  className="rw-ring absolute -inset-2 rounded-full border-4"
                  style={{ borderColor: RW.v }}
                  aria-hidden
                />
              )}
              {now && (
                <span
                  className="rw-float absolute bottom-full left-1/2 mb-2.5 whitespace-nowrap rounded-[10px] border-2 border-ink/[0.08] bg-white px-2.5 py-1 text-xs font-extrabold"
                  style={{ color: RW.vD }}
                >
                  ESTÁS AQUÍ
                </span>
              )}
              <div
                className="flex items-center justify-center rounded-full"
                style={{
                  width: last ? 76 : 64,
                  height: last ? 70 : 58,
                  background: bg,
                  boxShadow: `0 6px 0 ${sh}`,
                  color: last && now ? RW.aT : done || now ? "#fff" : "#A5A7AE",
                }}
              >
                <Icon className={last ? "h-[30px] w-[30px]" : "h-[26px] w-[26px]"} strokeWidth={3} aria-hidden />
                <span className="sr-only">
                  Paquete {i}
                  {done ? ": completado" : now ? ": estás aquí" : ": bloqueado"}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ── Celebrations ──

interface CelebrationCopy {
  icon: LucideIcon;
  bg: string;
  fg: string;
  title: string;
  body: string;
}

export function celebrationFor(event: RewardEvent, settings: RewardsSettingsDoc): CelebrationCopy | null {
  const credits = (n: number) => (n === 1 ? "1 clase bonus" : `${n} clases bonus`);
  switch (event.kind) {
    case "ritmo_earned":
      return {
        icon: Zap,
        bg: RW.g,
        fg: RW.gD,
        title: "¡Reto Ritmo cumplido!",
        body: `Usaste tu paquete antes de la meta. Ganaste ${credits(event.value)} para tu siguiente paquete.`,
      };
    case "ritmo_applied":
      return {
        icon: TicketPlus,
        bg: RW.g,
        fg: RW.gD,
        title: `+${credits(event.value)}`,
        body: "Ya está sumada a tu nuevo paquete. ¡A seguir con ese ritmo!",
      };
    case "flow_discount":
      return {
        icon: PiggyBank,
        bg: RW.aD,
        fg: RW.aT,
        title: `¡Ahorraste ${formatMxn(event.value)}!`,
        body: `Renovaste a tiempo y te aplicamos el ${event.label}.`,
      };
    case "club_completed": {
      const [name, reward] = event.label.split(" · ");
      return {
        icon: Gift,
        bg: RW.v,
        fg: RW.vD,
        title: `¡Bienvenida al ${name || settings.club.name}!`,
        body: `${settings.club.cycles} paquetes seguidos. Recoge tus ${reward || settings.club.reward} en recepción.`,
      };
    }
    case "club_reset":
      return {
        icon: RotateCcw,
        bg: "#6B6E76",
        fg: "#3B3E46",
        title: "Empiezas de nuevo",
        body: `Tu paquete venció antes de renovar, así que ${event.label} vuelve al paquete 1. ¡Tú puedes!`,
      };
    default:
      return null;
  }
}

export function Celebration({ item, onClose }: { item: CelebrationCopy; onClose: () => void }) {
  const bits = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.6,
        rotate: Math.random() * 360,
        color: ["#fbbf24", "#fff", "#82bdaf", "#8b5cf6", "#f43f5e"][i % 5],
        size: 6 + Math.random() * 6,
      })),
    // New confetti per celebration: the page remounts this component (key) for each one.
    [],
  );
  const Icon = item.icon;
  return (
    <div
      role="dialog"
      aria-modal
      aria-labelledby="rw-celebration-title"
      className="rw-fade fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden px-7 text-center text-white"
      style={{ background: item.bg }}
    >
      {bits.map((b, i) => (
        <span
          key={i}
          aria-hidden
          className="rw-confetti absolute -top-5 rounded-sm"
          style={{
            left: `${b.left}%`,
            width: b.size,
            height: b.size * 1.6,
            background: b.color,
            animationDelay: `${b.delay}s`,
            transform: `rotate(${b.rotate}deg)`,
          }}
        />
      ))}
      <div
        className="rw-bounce flex h-[132px] w-[132px] items-center justify-center rounded-full bg-white"
        style={{ color: item.fg, boxShadow: "0 8px 0 rgba(0,0,0,.18)" }}
      >
        <Icon className="h-16 w-16" strokeWidth={2.4} aria-hidden />
      </div>
      <h2 id="rw-celebration-title" className="mt-8 font-display text-[30px] font-bold leading-tight">
        {item.title}
      </h2>
      <p className="mt-3 max-w-[300px] text-base leading-relaxed">{item.body}</p>
      <div className="mt-8 w-full max-w-[340px]">
        <Chunky bg="#fff" shadow="rgba(0,0,0,.2)" color={item.fg} onClick={onClose}>
          ¡Genial!
        </Chunky>
      </div>
    </div>
  );
}
