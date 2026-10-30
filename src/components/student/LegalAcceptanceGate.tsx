"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { currentLegalVersions, recordLegalAcceptance, useHasAcceptedLegal, usePlatformLegalDocs } from "@/lib/legal";

/**
 * Blocks a signed-in student until they accept the privacy notice and terms currently in
 * force — the first time, and again whenever the platform or the studio publishes a new
 * version. The legal pages themselves stay readable.
 */
export function LegalAcceptanceGate() {
  const { tenantId, tenant } = useTenant();
  const { user, claims } = useAuth();
  const pathname = usePathname();
  const platform = usePlatformLegalDocs();
  const versions = platform === undefined ? null : currentLegalVersions(tenant, platform);
  const isStudent = !!user && claims?.role === "student";
  const accepted = useHasAcceptedLegal(tenantId, isStudent ? user.uid : undefined, versions);

  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The versions this student just accepted here: closes the prompt as soon as the write
  // is saved, without depending on the live listener catching up.
  const [justAccepted, setJustAccepted] = useState<string | null>(null);
  const versionKey = versions ? `${versions.privacy}|${versions.terms}` : null;

  if (!isStudent || accepted !== false || !versions || pathname.includes("/legal/")) return null;
  if (justAccepted && justAccepted === versionKey) return null;

  async function accept() {
    setSaving(true);
    setError(null);
    try {
      await recordLegalAcceptance({ tenantId, studentId: user!.uid, versions: versions!, via: "prompt" });
      setJustAccepted(versionKey);
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  const base = `/s/${tenant.slug}/legal`;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/50 p-4 sm:items-center">
      <div role="dialog" aria-modal aria-label="Aviso de privacidad y términos" className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-bold text-gray-900">Antes de continuar</h2>
        <p className="mt-2 text-sm leading-relaxed text-gray-600">
          {tenant.name} tiene un aviso de privacidad y términos y condiciones. Léelos y acéptalos para seguir usando la
          app.
        </p>
        <div className="mt-4 flex flex-col gap-2 text-sm font-semibold">
          <Link href={`${base}/terminos`} target="_blank" className="rounded-xl border border-gray-200 px-4 py-3 text-brand-700">
            Términos y condiciones ↗
          </Link>
          <Link href={`${base}/privacidad`} target="_blank" className="rounded-xl border border-gray-200 px-4 py-3 text-brand-700">
            Aviso de privacidad ↗
          </Link>
        </div>
        <label className="mt-4 flex items-start gap-2.5 text-sm text-gray-800">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--tenant-primary)]"
          />
          He leído y acepto los términos y condiciones y el aviso de privacidad.
        </label>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <button
          onClick={accept}
          disabled={!checked || saving}
          className="mt-4 h-12 w-full rounded-xl text-sm font-semibold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--tenant-primary)" }}
        >
          {saving ? "Guardando..." : "Aceptar y continuar"}
        </button>
      </div>
    </div>
  );
}
