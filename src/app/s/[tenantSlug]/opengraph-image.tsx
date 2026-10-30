import { ImageResponse } from "next/og";

import { getTenantBySlug } from "@/lib/tenant/resolveTenant";

/**
 * The card shown when the studio's link is pasted in Instagram, Facebook, WhatsApp…:
 * the studio's name on its own colour, with its tagline. Typographic on purpose — the
 * studio's photos are stored as WebP, which link previews (and this renderer) don't
 * handle reliably.
 */

export const alt = "Reserva tus clases";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** A Google Font subset with only the glyphs used; null falls back to the default font. */
async function loadFont(family: string, weight: number, text: string): Promise<ArrayBuffer | null> {
  try {
    const css = await (
      await fetch(
        `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}&text=${encodeURIComponent(text)}`,
      )
    ).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

/** Black or white text, whichever reads better on the studio's colour. */
function inkOn(hex: string) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#ffffff";
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? "#16181d" : "#ffffff";
}

export default async function OpenGraphImage({ params }: { params: { tenantSlug: string } }) {
  const tenant = await getTenantBySlug(params.tenantSlug);
  const name = tenant?.data.name ?? "Pilates";
  const tagline = tenant?.data.profile?.tagline?.trim() || "Reserva tus clases en línea";
  const bg = tenant?.data.branding.primaryHex || "#1a594e";
  const fg = inkOn(bg);
  const cta = "Reserva tus clases";
  const detail = "Horarios · Paquetes · Tu lugar";
  const upperTagline = tagline.toUpperCase().slice(0, 60);
  // Each text gets exactly one family: Fraunces for the name, Jakarta for the rest.
  const [display, sans, sansBold] = await Promise.all([
    loadFont("Fraunces", 600, name),
    loadFont("Plus Jakarta Sans", 600, `${upperTagline}${detail}`),
    loadFont("Plus Jakarta Sans", 800, cta),
  ]);
  const fonts = [
    display && { name: "Fraunces", data: display, weight: 600 as const, style: "normal" as const },
    sans && { name: "Jakarta", data: sans, weight: 600 as const, style: "normal" as const },
    sansBold && { name: "Jakarta", data: sansBold, weight: 800 as const, style: "normal" as const },
  ].filter((f): f is NonNullable<typeof f> => Boolean(f));

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "72px 80px",
        background: bg,
        color: fg,
        fontFamily: sans ? "Jakarta" : undefined,
      }}
    >
      <div style={{ display: "flex", fontSize: 30, fontWeight: 600, opacity: 0.8, letterSpacing: 2 }}>
        {upperTagline}
      </div>
      <div
        style={{
          display: "flex",
          fontFamily: display ? "Fraunces" : undefined,
          fontSize: name.length > 22 ? 88 : 112,
          fontWeight: 600,
          lineHeight: 1.02,
          letterSpacing: -2,
        }}
      >
        {name}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 32 }}>
        <div
          style={{
            display: "flex",
            padding: "16px 32px",
            borderRadius: 999,
            background: fg,
            color: bg,
            fontWeight: 800,
            flexShrink: 0,
            whiteSpace: "nowrap",
          }}
        >
          {cta}
        </div>
        <div style={{ display: "flex", opacity: 0.8, whiteSpace: "nowrap" }}>{detail}</div>
      </div>
    </div>,
    {
      ...size,
      fonts: fonts.length ? fonts : undefined,
    },
  );
}
