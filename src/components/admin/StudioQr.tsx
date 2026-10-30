"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, QrCode, Share2 } from "lucide-react";

import { useTenant } from "@/lib/tenant/TenantProvider";
import { Modal } from "@/components/ui/Modal";

/**
 * The studio's QR code, ready to post or print: a feed post (1080×1350), a story
 * (1080×1920) or the bare code. Drawn on a canvas in the studio's colour; the code
 * itself is always dark-on-white so every phone can scan it.
 */

type Format = "post" | "story" | "qr";

const FORMATS: { key: Format; label: string; hint: string; w: number; h: number }[] = [
  { key: "post", label: "Publicación", hint: "Feed de Instagram y Facebook", w: 1080, h: 1350 },
  { key: "story", label: "Historia", hint: "Historias y estados de WhatsApp", w: 1080, h: 1920 },
  { key: "qr", label: "Solo QR", hint: "Para imprimir en recepción o flyers", w: 1200, h: 1200 },
];

const INK = "#16181d";

/** Black or white text, whichever reads better on the studio's colour. */
function inkOn(hex: string) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#ffffff";
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? INK : "#ffffff";
}

function cssFont(variable: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return value || fallback;
}

/** Splits `text` into lines that fit `maxWidth` at the current ctx.font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function renderQr(format: Format, url: string, name: string, color: string): Promise<string> {
  const spec = FORMATS.find((f) => f.key === format)!;
  const canvas = document.createElement("canvas");
  canvas.width = spec.w;
  canvas.height = spec.h;
  const ctx = canvas.getContext("2d")!;
  await document.fonts.ready;
  const display = cssFont("--font-display", "Georgia, serif");
  const sans = cssFont("--font-sans", "system-ui, sans-serif");

  if (format === "qr") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, spec.w, spec.h);
    const qr = document.createElement("canvas");
    await QRCode.toCanvas(qr, url, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 1000,
      color: { dark: INK, light: "#ffffff" },
    });
    ctx.drawImage(qr, 100, 60, 1000, 1000);
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.font = `600 44px ${sans}`;
    ctx.fillText(url.replace(/^https?:\/\//, ""), spec.w / 2, 1120);
    return canvas.toDataURL("image/png");
  }

  const fg = inkOn(color);
  const story = format === "story";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, spec.w, spec.h);
  ctx.textAlign = "center";
  ctx.fillStyle = fg;

  // Eyebrow + studio name.
  const top = story ? 300 : 150;
  ctx.globalAlpha = 0.8;
  ctx.font = `700 34px ${sans}`;
  ctx.fillText("ESCANEA Y RESERVA TU CLASE", spec.w / 2, top);
  ctx.globalAlpha = 1;
  ctx.font = `600 ${name.length > 18 ? 84 : 104}px ${display}`;
  const nameLines = wrap(ctx, name, spec.w - 160).slice(0, 2);
  const lineHeight = name.length > 18 ? 92 : 112;
  nameLines.forEach((line, i) => ctx.fillText(line, spec.w / 2, top + 120 + i * lineHeight));

  // QR on a white card.
  const card = 640;
  const cardX = (spec.w - card) / 2;
  const cardY = top + 120 + nameLines.length * lineHeight + (story ? 80 : 30);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, card, card, 48);
  ctx.fill();
  const qr = document.createElement("canvas");
  await QRCode.toCanvas(qr, url, {
    errorCorrectionLevel: "H",
    margin: 0,
    width: 540,
    color: { dark: INK, light: "#ffffff" },
  });
  ctx.drawImage(qr, cardX + 50, cardY + 50, 540, 540);

  // What you can do + the link, for whoever can't scan.
  ctx.fillStyle = fg;
  ctx.font = `600 38px ${sans}`;
  ctx.fillText("Horarios · Paquetes · Tu lugar en el reformer", spec.w / 2, cardY + card + 90);
  ctx.globalAlpha = 0.85;
  ctx.font = `500 32px ${sans}`;
  ctx.fillText(url.replace(/^https?:\/\//, ""), spec.w / 2, cardY + card + 145);
  ctx.globalAlpha = 1;
  return canvas.toDataURL("image/png");
}

function slugFile(name: string) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function StudioQrModal({ url, onClose }: { url: string; onClose: () => void }) {
  const { tenant } = useTenant();
  const [format, setFormat] = useState<Format>("post");
  const [image, setImage] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);
  const color = tenant.branding.primaryHex || "#1a594e";
  const fileName = `qr-${slugFile(tenant.name)}-${format}.png`;

  useEffect(() => {
    let cancelled = false;
    setImage(null);
    void renderQr(format, url, tenant.name, color).then((png) => {
      if (!cancelled) setImage(png);
    });
    return () => {
      cancelled = true;
    };
  }, [format, url, tenant.name, color]);

  useEffect(() => {
    setCanShare(typeof navigator.canShare === "function");
  }, []);

  async function share() {
    if (!image) return;
    const blob = await (await fetch(image)).blob();
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator
        .share({ files: [file], text: `Reserva tus clases en ${tenant.name}: ${url}` })
        .catch(() => undefined);
    }
  }

  return (
    <Modal title="Código QR del estudio" subtitle="Lleva a tu app de reservas" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F3F2EE] p-1">
          {FORMATS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFormat(f.key)}
              aria-pressed={format === f.key}
              className={`h-9 rounded-lg text-[13px] font-semibold ${
                format === f.key ? "bg-white text-ink shadow-sm" : "text-ink-soft"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <p className="-mt-2 text-center text-xs text-ink-faint">{FORMATS.find((f) => f.key === format)!.hint}</p>

        <div className="flex justify-center rounded-2xl bg-[#F7F6F3] p-3">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={image}
              alt={`Código QR de ${tenant.name}`}
              className="max-h-[52vh] w-auto rounded-xl shadow-[0_8px_24px_-12px_rgba(22,24,29,0.35)]"
            />
          ) : (
            <div className="flex aspect-[4/5] w-2/3 items-center justify-center text-ink-faint">
              <QrCode className="h-10 w-10 animate-pulse" strokeWidth={1.5} />
            </div>
          )}
        </div>

        <div className={`grid gap-2 ${canShare ? "grid-cols-2" : "grid-cols-1"}`}>
          <a
            href={image ?? undefined}
            download={fileName}
            aria-disabled={!image}
            className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink text-sm font-semibold text-white hover:bg-black aria-disabled:opacity-50"
          >
            <Download className="h-4 w-4" strokeWidth={2} /> Descargar imagen
          </a>
          {canShare && (
            <button
              onClick={() => void share()}
              disabled={!image}
              className="flex h-12 items-center justify-center gap-2 rounded-xl border border-ink/[0.14] bg-white text-sm font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-50"
            >
              <Share2 className="h-4 w-4" strokeWidth={2} /> Compartir
            </button>
          )}
        </div>
        <p className="text-center text-xs leading-snug text-ink-faint">
          Consejo: en tus historias agrega también el sticker de enlace con este link. Quien lo abra desde Instagram
          verá cómo abrirlo en su navegador.
        </p>
      </div>
    </Modal>
  );
}

/** Button that opens the QR generator. */
export function StudioQrButton({ url, className }: { url: string; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} disabled={!url} className={className}>
        <QrCode className="h-4 w-4" strokeWidth={2} /> Código QR
      </button>
      {open && <StudioQrModal url={url} onClose={() => setOpen(false)} />}
    </>
  );
}
