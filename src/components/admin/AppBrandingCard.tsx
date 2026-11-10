"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";

import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  previewIcon,
  removeAppIcon,
  removeLogo,
  saveAppIcon,
  saveAppName,
  saveLogo,
  type IconFit,
} from "@/lib/appIcon";
import { sheetInputClass } from "@/components/ui/FormField";
import { cardClass, fieldLabelClass } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";

const MAX_FILE = 5 * 1024 * 1024;
const outlineButton =
  "h-10 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-50";

/**
 * What the studio's students see as "their" app: the logo at the top, and the name + icon
 * on their phone's home screen. Each part saves on its own and is live right away.
 */
export function AppBrandingCard() {
  const { tenantId, tenant } = useTenant();
  const toast = useToast();
  const logoInput = useRef<HTMLInputElement>(null);
  const iconInput = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState<"logo" | "icon" | "name" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [appName, setAppName] = useState(tenant.branding.appName ?? "");
  const savedName = tenant.branding.appName ?? "";

  // New icon being prepared: the file, how it fits and its background, with a live preview.
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [fit, setFit] = useState<IconFit>(tenant.branding.appIcon?.fit ?? "contain");
  const [background, setBackground] = useState(tenant.branding.appIcon?.background ?? "#FFFFFF");
  const [iconPreview, setIconPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!iconFile) return setIconPreview(null);
    let url: string | null = null;
    let cancelled = false;
    void previewIcon(iconFile, fit, background).then((u) => {
      if (cancelled) URL.revokeObjectURL(u);
      else setIconPreview((url = u));
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [iconFile, fit, background]);

  async function run(kind: "logo" | "icon" | "name", task: () => Promise<void>, done: string) {
    setBusy(kind);
    setError(null);
    try {
      await task();
      toast(done);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo guardar. Intenta de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  function pick(file: File | undefined, onFile: (f: File) => void) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Elige una imagen (PNG o JPG).");
    if (file.size > MAX_FILE) return setError("La imagen pesa más de 5 MB. Usa una más ligera.");
    setError(null);
    onFile(file);
  }

  const shownName = (appName.trim() || tenant.name).slice(0, 30);
  const currentIcon = tenant.branding.appIcon?.url192 ?? "/icons/icon-192.png";

  return (
    <section className={`${cardClass} flex flex-col gap-5 p-5`}>
      <div>
        <h2 className="text-xl font-semibold text-ink">Marca y app de tus alumnas</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Tu logo, y el nombre e ícono con que tus alumnas guardan tu app en su celular. Los cambios se publican al
          momento.
        </p>
      </div>

      {/* Logo */}
      <div className="flex flex-wrap items-center gap-4 border-t border-ink/[0.06] pt-4">
        <div className="flex h-16 w-40 items-center justify-center rounded-2xl border border-ink/[0.08] bg-[#FAF9F6] p-2">
          {tenant.branding.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={tenant.branding.logoUrl} alt="Logo" className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="truncate text-sm font-semibold text-ink-soft">{tenant.name}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-semibold text-ink">Logo</span>
          <span className="text-xs text-ink-faint">
            Aparece arriba en tu app y en tu panel. Mejor horizontal y con fondo transparente (PNG).
          </span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => logoInput.current?.click()}
            className={outlineButton}
          >
            {busy === "logo" ? "Subiendo…" : tenant.branding.logoUrl ? "Cambiar" : "Subir logo"}
          </button>
          {tenant.branding.logoUrl && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run("logo", () => removeLogo(tenantId), "Logo quitado")}
              className="h-10 px-2 text-[13px] font-semibold text-[#B42318] disabled:opacity-50"
            >
              Quitar
            </button>
          )}
        </div>
        <input
          ref={logoInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0], (f) => void run("logo", () => saveLogo(tenantId, f), "Logo actualizado"));
            e.target.value = "";
          }}
        />
      </div>

      {/* Name + icon, with a home-screen preview */}
      <div className="grid gap-5 border-t border-ink/[0.06] pt-4 md:grid-cols-[minmax(0,1fr)_200px]">
        <div className="flex flex-col gap-4">
          <label className={fieldLabelClass}>
            Nombre de la app
            <span className="flex gap-2">
              <input
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                maxLength={30}
                placeholder={tenant.name}
                className={sheetInputClass}
              />
              <button
                type="button"
                disabled={busy !== null || appName.trim() === savedName}
                onClick={() => void run("name", () => saveAppName(tenantId, appName), "Nombre de la app guardado")}
                className={`${outlineButton} h-12 shrink-0`}
              >
                {busy === "name" ? "Guardando…" : "Guardar"}
              </button>
            </span>
            <span className="text-xs font-normal text-ink-faint">
              Así aparece debajo del ícono. En el celular se ven completas unas 12 letras. Vacío = el nombre de tu
              estudio.
            </span>
          </label>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-semibold text-ink">Ícono de la app</span>
            <span className="text-xs text-ink-faint">
              Sube tu logo o una imagen cuadrada (mínimo 512 × 512). También se usa en la pestaña del navegador.
            </span>
            {iconFile ? (
              <div className="flex flex-col gap-3 rounded-2xl bg-[#FAF9F6] p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ["contain", "Con margen"],
                      ["cover", "Llenar el cuadro"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFit(key)}
                      aria-pressed={fit === key}
                      className={`h-9 rounded-full px-3 text-[13px] font-semibold ${
                        fit === key ? "bg-ink text-white" : "border border-ink/[0.12] bg-white text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <label className="ml-1 flex items-center gap-2 text-[13px] font-semibold text-ink">
                    Fondo
                    <input
                      type="color"
                      value={background}
                      onChange={(e) => setBackground(e.target.value)}
                      className="h-9 w-12 cursor-pointer rounded-lg border border-ink/[0.12] bg-white p-1"
                    />
                  </label>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        "icon",
                        async () => {
                          await saveAppIcon(tenantId, iconFile, fit, background);
                          setIconFile(null);
                        },
                        "Ícono de la app publicado",
                      )
                    }
                    className="h-10 rounded-xl bg-ink px-4 text-[13px] font-semibold text-white disabled:opacity-50"
                  >
                    {busy === "icon" ? "Publicando…" : "Publicar ícono"}
                  </button>
                  <button type="button" onClick={() => setIconFile(null)} className={outlineButton}>
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => iconInput.current?.click()}
                  className={`${outlineButton} flex items-center gap-2 self-start`}
                >
                  <ImagePlus className="h-4 w-4" strokeWidth={2} />
                  {tenant.branding.appIcon ? "Cambiar ícono" : "Subir ícono"}
                </button>
                {tenant.branding.appIcon && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void run("icon", () => removeAppIcon(tenantId), "Ícono quitado")}
                    className="h-10 px-2 text-[13px] font-semibold text-[#B42318] disabled:opacity-50"
                  >
                    Usar el ícono genérico
                  </button>
                )}
              </div>
            )}
            <input
              ref={iconInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                pick(e.target.files?.[0], setIconFile);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        <PhonePreview icon={iconPreview ?? currentIcon} name={shownName} draft={!!iconPreview} />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-[#B42318]">
          {error}
        </p>
      )}
      <p className="text-xs text-ink-faint">
        Quien ya instaló tu app verá el ícono nuevo cuando su celular la actualice (puede tardar unos días), o al
        quitarla y volver a agregarla.
      </p>
    </section>
  );
}

/** How the icon and name look on a phone's home screen. */
function PhonePreview({ icon, name, draft }: { icon: string; name: string; draft: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex h-[200px] w-[200px] flex-col items-center justify-center gap-2 rounded-[28px] bg-gradient-to-br from-[#3b4a6b] to-[#1f2937] p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={icon} alt="" className="h-[72px] w-[72px] rounded-[18px] shadow-[0_6px_16px_rgba(0,0,0,0.35)]" />
        <span className="max-w-[110px] truncate text-center text-[13px] font-medium text-white">{name}</span>
      </div>
      <span className="text-xs text-ink-faint">
        {draft ? "Vista previa (sin publicar)" : "Así se ve en el celular"}
      </span>
    </div>
  );
}
