/**
 * LIBRE's logo, drawn from its grid: every tile is a reformer bed, lit (taken) or off.
 * The same patterns render the app icons (scripts/generate-icons.cjs) — keep them in sync.
 */

/** "LIBRE", 29 × 7 tiles. "#" = lit. */
export const WORDMARK = [
  "#.....#####.####..####..#####",
  "#.......#...#...#.#...#.#....",
  "#.......#...#...#.#...#.#....",
  "#.......#...####..####..####.",
  "#.......#...#...#.#.#...#....",
  "#.......#...#...#.#..#..#....",
  "#####.#####.####..#...#.#####",
];

/** The "L" mark, 5 × 7 tiles. */
export const MARK = ["#....", "#....", "#....", "#....", "#....", "#....", "#####"];

const TILE = 72;
const GAP = 20;
const STEP = TILE + GAP;
const RADIUS = 14;

function Tiles({ rows, on, off }: { rows: string[]; on: string; off: string }) {
  return (
    <>
      {rows.flatMap((row, y) =>
        [...row].map((cell, x) => (
          <rect
            key={`${x}-${y}`}
            x={x * STEP}
            y={y * STEP}
            width={TILE}
            height={TILE}
            rx={RADIUS}
            fill={cell === "#" ? on : off}
          />
        )),
      )}
    </>
  );
}

/** The full "LIBRE" grid. `off` tiles can be hidden with "transparent". */
export function LibreWordmark({
  height = 32,
  on = "#1A594E",
  off = "#EEEFF1",
  className,
}: {
  height?: number;
  on?: string;
  off?: string;
  className?: string;
}) {
  const width = WORDMARK[0]!.length * STEP - GAP;
  const h = WORDMARK.length * STEP - GAP;
  return (
    <svg
      viewBox={`0 0 ${width} ${h}`}
      height={height}
      width={(height * width) / h}
      role="img"
      aria-label="LIBRE"
      className={className}
    >
      <Tiles rows={WORDMARK} on={on} off={off} />
    </svg>
  );
}

/** The app icon: the "L" on a rounded green square. */
export function LibreMark({ size = 32, className }: { size?: number; className?: string }) {
  // 800-unit square like the original artwork; the 5 × 7 grid sits centered in it.
  const gridW = 5 * STEP - GAP;
  const gridH = 7 * STEP - GAP;
  return (
    <svg viewBox="0 0 800 800" width={size} height={size} aria-hidden className={className}>
      <rect width={800} height={800} rx={176} fill="#1A594E" />
      <g transform={`translate(${(800 - gridW) / 2} ${(800 - gridH) / 2})`}>
        <Tiles rows={MARK} on="#FAF9F6" off="rgba(250,249,246,0.14)" />
      </g>
    </svg>
  );
}
