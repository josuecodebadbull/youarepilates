import type { CSSProperties } from "react";

/**
 * Animated side-view reformer: the carriage glides out against the springs and returns,
 * like one breath ("Exhala / Inhala"). Ported from the design system
 * (components/feedback/ReformerLoader.jsx); keyframes live in globals.css (`yap-rl-*`).
 *
 * `overlay` covers the whole screen with a blurred canvas — used for route loads and
 * server calls (see GlobalLoader).
 */

const SIZES = { sm: 120, md: 200, lg: 300 } as const;
const SPRING = "M0 0l2.25-4 4.5 8 4.5-8 4.5 8 4.5-8 4.5 8 4.5-8 4.5 8 2.25-4";

function Carriage({ opacity = 1, delay = 0 }: { opacity?: number; delay?: number }) {
  return (
    <g className="yap-rl-anim yap-rl-car" style={{ opacity, animationDelay: `${delay}s` }}>
      <rect x="84" y="37" width="70" height="7" rx="3.5" fill="currentColor" opacity=".45" />
      <rect x="80" y="42" width="80" height="13" rx="4" fill="currentColor" />
      <rect x="139" y="25" width="7" height="15" rx="2.5" fill="currentColor" />
      <rect x="152" y="31" width="14" height="7" rx="3.5" fill="currentColor" opacity=".8" />
    </g>
  );
}

export function ReformerLoader({
  label = "Cargando",
  size = "md",
  color,
  breath = true,
  overlay = false,
  duration = 2.8,
  className,
}: {
  label?: string;
  size?: keyof typeof SIZES | number;
  color?: string;
  breath?: boolean;
  overlay?: boolean;
  /** Seconds per breath. */
  duration?: number;
  className?: string;
}) {
  const w = typeof size === "number" ? size : SIZES[size];
  const fs = w < 150 ? 12 : w < 250 ? 14 : 16;

  const content = (
    <div
      role="status"
      aria-live="polite"
      aria-label={label || "Cargando"}
      className={`inline-flex flex-col items-center ${className ?? ""}`}
      style={{ gap: Math.round(w * 0.06), color: color ?? "#1a594e", "--yap-rl-dur": `${duration}s` } as CSSProperties}
    >
      <svg
        viewBox="0 0 240 92"
        width={w}
        height={(w * 92) / 240}
        fill="none"
        aria-hidden
        className="block overflow-visible"
      >
        <ellipse className="yap-rl-anim yap-rl-sh" cx="120" cy="88" rx="104" ry="3" fill="currentColor" />
        <g fill="currentColor" opacity=".32">
          <rect x="20" y="64" width="6" height="20" rx="2" />
          <rect x="214" y="64" width="6" height="20" rx="2" />
          <rect x="208" y="30" width="5" height="30" rx="2.5" />
          <circle cx="210.5" cy="29" r="4.5" />
        </g>
        <rect x="12" y="57" width="216" height="8" rx="4" fill="currentColor" opacity=".5" />
        <g className="yap-rl-anim yap-rl-bar">
          <line
            x1="34"
            y1="58"
            x2="27"
            y2="20"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            opacity=".7"
          />
          <circle cx="27" cy="18" r="6.5" fill="currentColor" />
        </g>
        <rect x="40" y="42" width="4" height="15" rx="2" fill="currentColor" opacity=".7" />
        <g transform="translate(44 47)">
          <path
            className="yap-rl-anim yap-rl-spr"
            d={SPRING}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
        <g transform="translate(44 52) scale(1 .6)">
          <path
            className="yap-rl-anim yap-rl-spr"
            d={SPRING}
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity=".5"
          />
        </g>
        <Carriage opacity={0.08} delay={0.14} />
        <Carriage opacity={0.16} delay={0.07} />
        <Carriage />
      </svg>
      {(label || breath) && (
        <div className="grid justify-items-center gap-1 font-sans">
          {breath && (
            <div
              className="relative w-[10em] font-mono uppercase tracking-[.18em]"
              style={{ height: fs, fontSize: fs - 3 }}
              aria-hidden
            >
              <span className="yap-rl-anim yap-rl-exh absolute inset-0 text-center opacity-0">Exhala</span>
              <span className="yap-rl-anim yap-rl-inh absolute inset-0 text-center opacity-0">Inhala</span>
            </div>
          )}
          {label && (
            <div className="flex items-baseline font-medium text-ink-soft" style={{ fontSize: fs }}>
              {label}
              {[0, 1, 2].map((i) => (
                <span key={i} className="yap-rl-dot" style={{ animationDelay: `${i * 0.2}s` }}>
                  .
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (!overlay) return content;
  return (
    <div className="yap-rl-overlay fixed inset-0 z-[60] grid place-items-center bg-canvas/[0.84] backdrop-blur-[6px]">
      {content}
    </div>
  );
}
