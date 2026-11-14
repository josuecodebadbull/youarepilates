import { ImageResponse } from "next/og";

import { WORDMARK } from "@/components/brand/LibreLogo";
import { loadOgFont } from "@/lib/ogFonts";

/**
 * The card WhatsApp, Facebook, LinkedIn and X show for estudiolibre.com links:
 * the LIBRE grid, the promise, and a "studio room" of reformer beds, some booked.
 * Studio pages (/s/...) have their own card.
 */

export const alt = "LIBRE · Software para estudios de Pilates";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BG = "#123F37";
const ON = "#6CC4A4";
const OFF = "rgba(255,255,255,0.045)";
const CREAM = "#FAF9F6";

/** A room of 4 × 3 beds; "x" = booked. */
const ROOM = ["xx.x", "x.xx", "xxx."];

export default async function OpenGraphImage() {
  const headline1 = "Llena tus reformers,";
  const headline2 = "no tu WhatsApp.";
  const sub = "Software para estudios de Pilates";
  const chips = ["Reserva por cama", "Paquetes", "App con tu marca"];
  const url = "estudiolibre.com";

  const [display, sans, sansBold] = await Promise.all([
    loadOgFont("Fraunces", 600, `${headline1}${headline2}`),
    loadOgFont("Plus Jakarta Sans", 600, `${sub}${chips.join("")}`),
    loadOgFont("Plus Jakarta Sans", 800, `${url}Libre`),
  ]);
  const fonts = [
    display && { name: "Fraunces", data: display, weight: 600 as const, style: "normal" as const },
    sans && { name: "Jakarta", data: sans, weight: 600 as const, style: "normal" as const },
    sansBold && { name: "Jakarta", data: sansBold, weight: 800 as const, style: "normal" as const },
  ].filter((f): f is NonNullable<typeof f> => Boolean(f));

  const TILE = 11;
  const GAP = 3;

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: BG,
        color: CREAM,
        fontFamily: sans ? "Jakarta" : undefined,
        padding: "64px 72px",
        position: "relative",
      }}
    >
      {/* Left: brand + promise */}
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 700 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: GAP }}>
          {WORDMARK.map((row, y) => (
            <div key={y} style={{ display: "flex", gap: GAP }}>
              {[...row].map((cell, x) => (
                <div
                  key={x}
                  style={{ width: TILE, height: TILE, borderRadius: 3, background: cell === "#" ? ON : OFF }}
                />
              ))}
            </div>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 600, color: "#9ED3C1", letterSpacing: 1 }}>{sub}</div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontFamily: display ? "Fraunces" : undefined,
              fontSize: 66,
              fontWeight: 600,
              lineHeight: 1.02,
              letterSpacing: -2,
            }}
          >
            <span>{headline1}</span>
            <span>{headline2}</span>
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
            {chips.map((c) => (
              <div
                key={c}
                style={{
                  display: "flex",
                  padding: "10px 20px",
                  borderRadius: 999,
                  border: "2px solid rgba(255,255,255,0.18)",
                  fontSize: 22,
                  fontWeight: 600,
                  color: CREAM,
                }}
              >
                {c}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right: a studio room — each tile is a reformer, lit = booked */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-end",
          flexGrow: 1,
          gap: 22,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 14,
            padding: 26,
            borderRadius: 32,
            background: "rgba(255,255,255,0.06)",
            border: "2px solid rgba(255,255,255,0.10)",
          }}
        >
          {ROOM.map((row, y) => (
            <div key={y} style={{ display: "flex", gap: 14 }}>
              {[...row].map((cell, x) => (
                <div
                  key={x}
                  style={{
                    width: 62,
                    height: 86,
                    borderRadius: 16,
                    background: cell === "x" ? ON : "rgba(255,255,255,0.10)",
                    display: "flex",
                    alignItems: "flex-end",
                    justifyContent: "center",
                    paddingBottom: 10,
                  }}
                >
                  <div
                    style={{
                      width: 30,
                      height: 6,
                      borderRadius: 3,
                      background: cell === "x" ? "rgba(18,63,55,0.45)" : "rgba(255,255,255,0.18)",
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>
        <div
          style={{
            display: "flex",
            padding: "14px 26px",
            borderRadius: 999,
            background: CREAM,
            color: BG,
            fontSize: 26,
            fontWeight: 800,
          }}
        >
          {url}
        </div>
      </div>
    </div>,
    { ...size, fonts: fonts.length ? fonts : undefined },
  );
}
