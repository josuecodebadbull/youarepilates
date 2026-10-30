"use client";

import { useState, type ReactNode } from "react";

/**
 * Small, dependency-free charts for the finance dashboard. One series each, drawn in
 * the brand color (identity comes from the labels, never from color alone), thin marks
 * with rounded data-ends, hairline grid, and a hover/focus tooltip on every mark. The
 * same numbers are always reachable without hovering (labels or the sales table).
 */

const SERIES = "#206F60"; // brand-600
const SERIES_HOVER = "#16473F"; // brand-800

interface Tip {
  x: number;
  y: number;
  value: string;
  label: string;
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-center shadow-lg"
      style={{ left: tip.x, top: tip.y - 8 }}
    >
      <div className="text-sm font-semibold tabular-nums text-white">{tip.value}</div>
      <div className="text-[11px] text-white/70">{tip.label}</div>
    </div>
  );
}

/** Rounds a max value up to a clean axis top (1, 2, 2.5, 5 × 10ⁿ). */
function niceMax(max: number) {
  if (max <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(max)));
  const f = max / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

export function compactMoney(value: number) {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 10_000) return `$${Math.round(value / 1000)}K`;
  if (value >= 1000) return `$${(value / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return `$${value}`;
}

/** Vertical columns over time (e.g. revenue per day). */
export function ColumnChart({
  data,
  formatValue,
  formatTick = compactMoney,
  height = 180,
}: {
  data: { key: string; label: string; tick?: string; value: number }[];
  formatValue: (v: number) => string;
  /** Axis labels; money by default, pass e.g. String for counts. */
  formatTick?: (v: number) => string;
  height?: number;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const top = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [top, top / 2, 0];

  function show(el: HTMLElement, d: (typeof data)[number]) {
    const box = el.getBoundingClientRect();
    const parent = el.closest("[data-chart]")!.getBoundingClientRect();
    setHovered(d.key);
    setTip({ x: box.left - parent.left + box.width / 2, y: box.top - parent.top, value: formatValue(d.value), label: d.label });
  }
  function hide() {
    setHovered(null);
    setTip(null);
  }

  return (
    <div data-chart className="relative flex gap-2" onPointerLeave={hide}>
      <div className="flex shrink-0 flex-col justify-between pb-5 text-right text-[11px] tabular-nums text-ink-faint" style={{ height }}>
        {ticks.map((t) => (
          <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
            {formatTick(t)}
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative" style={{ height: height - 20 }}>
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 border-t border-ink/[0.07]"
              style={{ top: `${(1 - t / top) * 100}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d) => (
              <button
                key={d.key}
                type="button"
                aria-label={`${d.label}: ${formatValue(d.value)}`}
                onPointerEnter={(e) => show(e.currentTarget, d)}
                onFocus={(e) => show(e.currentTarget, d)}
                onBlur={hide}
                className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
              >
                <span
                  className="block w-full max-w-[24px] rounded-t-[4px] transition-colors group-focus-visible:ring-2 group-focus-visible:ring-brand-400"
                  style={{
                    height: d.value > 0 ? `max(2px, ${(d.value / top) * 100}%)` : 0,
                    background: hovered === d.key ? SERIES_HOVER : SERIES,
                  }}
                />
              </button>
            ))}
          </div>
        </div>
        <div className="flex h-5 items-end gap-[2px] text-[10px] tabular-nums text-ink-faint">
          {data.map((d) => (
            <span key={d.key} className="min-w-0 flex-1 text-center">
              {d.tick ?? ""}
            </span>
          ))}
        </div>
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}

/** Ranked horizontal bars with the value at the tip (e.g. revenue per package). */
export function BarList({
  rows,
  formatValue,
  empty = "Sin datos en este periodo.",
}: {
  rows: { key: string; label: string; value: number; detail?: string }[];
  formatValue: (v: number) => string;
  empty?: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  if (rows.length === 0) return <p className="py-4 text-sm text-ink-faint">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <li
          key={row.key}
          tabIndex={0}
          onPointerEnter={() => setHovered(row.key)}
          onPointerLeave={() => setHovered(null)}
          onFocus={() => setHovered(row.key)}
          onBlur={() => setHovered(null)}
          className="flex flex-col gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        >
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="truncate font-medium text-ink">{row.label}</span>
            <span className="shrink-0 tabular-nums text-ink-soft">
              <span className="font-semibold text-ink">{formatValue(row.value)}</span>
              {row.detail ? ` · ${row.detail}` : ""}
            </span>
          </div>
          <div className="h-2.5 rounded-r-[4px]">
            <div
              className="h-full rounded-r-[4px] transition-colors"
              style={{
                width: `${Math.max(row.value > 0 ? 1.5 : 0, (row.value / max) * 100)}%`,
                background: hovered === row.key ? SERIES_HOVER : SERIES,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Sequential single-hue ramp (brand), light → dark, for magnitude cells. */
const HEAT_RAMP = ["#EEF6F4", "#D7EAE6", "#B0D5CC", "#82BDAF", "#55A491", "#328A78", "#206F60", "#16473F"];

function heatColor(ratio: number) {
  const i = Math.min(HEAT_RAMP.length - 1, Math.max(0, Math.round(ratio * (HEAT_RAMP.length - 1))));
  return HEAT_RAMP[i]!;
}

/** Rows × columns of cells colored by a 0–1 ratio (e.g. occupancy by weekday and hour). */
export function Heatmap({
  rows,
  columns,
  cell,
  legend,
}: {
  rows: { key: string; label: string }[];
  columns: { key: string; label: string }[];
  /** null = no data in that cell (drawn empty). */
  cell: (row: string, column: string) => { ratio: number; tip: string } | null;
  legend: [string, string];
}) {
  const [tip, setTip] = useState<Tip | null>(null);

  function show(el: HTMLElement, value: string, label: string) {
    const box = el.getBoundingClientRect();
    const parent = el.closest("[data-chart]")!.getBoundingClientRect();
    setTip({ x: box.left - parent.left + box.width / 2, y: box.top - parent.top, value, label });
  }

  return (
    <div data-chart className="relative overflow-x-auto" onPointerLeave={() => setTip(null)}>
      <table className="w-full border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th />
            {columns.map((c) => (
              <th key={c.key} scope="col" className="pb-1 text-[11px] font-semibold text-ink-faint">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="pr-2 text-right text-[11px] font-medium tabular-nums text-ink-faint">
                {r.label}
              </th>
              {columns.map((c) => {
                const value = cell(r.key, c.key);
                const label = `${c.label} ${r.label}`;
                return (
                  <td key={c.key} className="p-0">
                    {value ? (
                      <button
                        type="button"
                        aria-label={`${label}: ${value.tip}`}
                        onPointerEnter={(e) => show(e.currentTarget, value.tip, label)}
                        onFocus={(e) => show(e.currentTarget, value.tip, label)}
                        onBlur={() => setTip(null)}
                        className="block h-7 w-full min-w-[28px] rounded-[4px] outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ink"
                        style={{ background: heatColor(value.ratio) }}
                      />
                    ) : (
                      <span className="block h-7 w-full min-w-[28px] rounded-[4px] bg-[#F7F6F3]" />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-faint">
        <span>{legend[0]}</span>
        <span className="flex overflow-hidden rounded-[3px]">
          {HEAT_RAMP.map((c) => (
            <span key={c} className="h-2.5 w-5" style={{ background: c }} />
          ))}
        </span>
        <span>{legend[1]}</span>
      </div>
      <Tooltip tip={tip} />
    </div>
  );
}

export function StatTile({
  label,
  value,
  delta,
  hint,
}: {
  label: string;
  value: string;
  /** Signed change vs the previous period; `good` says whether up is good. */
  delta?: { text: string; direction: "up" | "down" | "flat"; good: boolean } | null;
  hint?: ReactNode;
}) {
  const deltaColor =
    !delta || delta.direction === "flat"
      ? "text-ink-faint"
      : (delta.direction === "up") === delta.good
        ? "text-brand-700"
        : "text-[#B42318]";
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[20px] border border-ink/[0.08] bg-white p-4">
      <span className="text-[13px] text-ink-soft">{label}</span>
      <span className="font-sans text-[28px] font-semibold leading-[1.05] tracking-[-0.02em] text-ink">{value}</span>
      {delta && (
        <span className={`text-xs font-semibold ${deltaColor}`}>
          {delta.direction === "up" ? "▲" : delta.direction === "down" ? "▼" : "•"} {delta.text}
        </span>
      )}
      {hint && <span className="text-xs text-ink-faint">{hint}</span>}
    </div>
  );
}
