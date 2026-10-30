"use client";

import { useEffect, useState } from "react";
import { doc, Timestamp, updateDoc } from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { ExternalLink, FileText, TriangleAlert } from "lucide-react";

import { db, storage } from "@/lib/firebase/client";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { LEGAL_KINDS, resolveLegalDoc, usePlatformLegalDocs } from "@/lib/legal";
import type { LegalDocKind, TenantLegalDoc } from "@/lib/types/firestore";
import { FileInput } from "@/components/ui/FileInput";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/admin/Toast";
import { Tag, cardClass, textareaClass } from "@/components/admin/ui";

const KINDS = Object.keys(LEGAL_KINDS) as LegalDocKind[];
const MAX_PDF_BYTES = 10 * 1024 * 1024;

export default function LegalPage() {
  return (
    <div className="flex max-w-[860px] flex-col gap-[18px]">
      <PageHeader
        title="Aviso de privacidad y términos"
        description="Tus alumnos los ven en la app. Si no publicas los tuyos, se muestra la plantilla de YouArePilates con el nombre de tu estudio."
      />

      <div className="flex gap-2.5 rounded-2xl bg-[#FEF7E6] px-4 py-3.5 text-[13px] leading-normal text-amber-900">
        <TriangleAlert className="mt-px h-[18px] w-[18px] shrink-0" strokeWidth={2} />
        <span>
          La plantilla es genérica, no asesoría legal. Lo ideal es que un abogado revise o redacte tus documentos y los
          subas aquí.
        </span>
      </div>

      {KINDS.map((kind) => (
        <LegalCard key={kind} kind={kind} />
      ))}
    </div>
  );
}

function LegalCard({ kind }: { kind: LegalDocKind }) {
  const { tenantId, tenant } = useTenant();
  const toast = useToast();
  const platform = usePlatformLegalDocs();
  const own = tenant.legal?.[kind];
  const label = LEGAL_KINDS[kind].title;

  const [editing, setEditing] = useState(false);
  const [format, setFormat] = useState<"text" | "pdf">(own?.format ?? "text");
  const [text, setText] = useState(own?.text ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [reaccept, setReaccept] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Follow the stored document unless the owner is mid-edit.
  useEffect(() => {
    if (editing) return;
    setFormat(own?.format ?? "text");
    setText(own?.text ?? "");
    setFile(null);
  }, [editing, own?.format, own?.text]);

  const shown = resolveLegalDoc(kind, tenant, platform ?? null);
  const live = shown.source === "studio";
  const hasOwn = !!own && (own.format === "pdf" ? !!own.fileUrl : !!own.text.trim());
  const viewHref = `/s/${tenant.slug}/legal/${LEGAL_KINDS[kind].slug}`;

  async function save(published: boolean) {
    setError(null);
    if (format === "text" && !text.trim()) return setError("Escribe el texto o sube un PDF.");
    if (format === "pdf" && !file && !own?.fileUrl) return setError("Sube el archivo PDF.");
    if (file && file.size > MAX_PDF_BYTES) return setError("El PDF pesa más de 10 MB.");

    setSaving(true);
    try {
      let { fileUrl = null, filePath = null, fileName = null } = own ?? {};
      if (format === "pdf" && file) {
        // A fresh name each time so a re-upload is never served from a stale cache.
        const path = `tenants/${tenantId}/legal/${kind}-${Date.now()}.pdf`;
        const fileRef = ref(storage, path);
        await uploadBytes(fileRef, file, { contentType: "application/pdf" });
        const previous = filePath;
        fileUrl = await getDownloadURL(fileRef);
        filePath = path;
        fileName = file.name;
        if (previous) await deleteObject(ref(storage, previous)).catch(() => undefined);
      }
      const next: TenantLegalDoc = {
        format,
        text: text.trim() ? text : "",
        fileUrl,
        filePath,
        fileName,
        published,
        // A live document that changes asks students to accept again, unless it was just a typo fix.
        version: !own ? 1 : (own.version ?? 0) + (own.published && !reaccept ? 0 : 1),
        updatedAt: Timestamp.now(),
      };
      await updateDoc(doc(db, "tenants", tenantId), { [`legal.${kind}`]: next });
      toast(published ? `${label} publicado en tu app` : "Borrador guardado");
      setEditing(false);
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  async function unpublish() {
    setSaving(true);
    try {
      await updateDoc(doc(db, "tenants", tenantId), { [`legal.${kind}.published`]: false });
      toast("Se muestra de nuevo la plantilla de la plataforma");
    } finally {
      setSaving(false);
    }
  }

  const segClass = (active: boolean) =>
    `h-10 flex-1 rounded-[10px] text-sm font-semibold ${active ? "bg-white text-ink shadow-sm" : "text-ink-soft"}`;

  return (
    <section className={`flex flex-col gap-3.5 p-5 ${cardClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-bold text-ink">{label}</h2>
        <div className="flex items-center gap-2">
          <Tag tone={live ? "brand" : "neutral"}>{live ? "Documento propio publicado" : "Plantilla de la plataforma"}</Tag>
          <a
            href={viewHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-[13px] font-semibold text-brand-700 hover:underline"
          >
            Ver en la app <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
          </a>
        </div>
      </div>

      {!editing ? (
        <>
          {hasOwn && !own!.published && (
            <p className="rounded-xl bg-[#F3F2EE] px-3.5 py-2.5 text-[13px] text-ink-soft">
              Tienes un borrador sin publicar. Tus alumnos siguen viendo la plantilla.
            </p>
          )}
          {shown.format === "pdf" ? (
            <a
              href={shown.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2.5 rounded-xl border border-ink/[0.1] px-3.5 py-3 text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
            >
              <FileText className="h-5 w-5 text-brand-700" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 truncate">{shown.fileName}</span>
              <ExternalLink className="h-4 w-4 text-ink-faint" strokeWidth={2} />
            </a>
          ) : (
            <p className="max-h-40 overflow-hidden whitespace-pre-line rounded-xl bg-canvas p-3.5 text-[13px] leading-relaxed text-ink-soft [mask-image:linear-gradient(to_bottom,black_60%,transparent)]">
              {shown.text}
            </p>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={() => setEditing(true)}
              className="h-11 rounded-xl bg-ink px-5 text-sm font-semibold text-white"
            >
              {hasOwn ? "Editar mi documento" : "Usar mi propio documento"}
            </button>
            {live && (
              <button
                onClick={unpublish}
                disabled={saving}
                className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink disabled:opacity-50"
              >
                Volver a la plantilla
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex gap-1 rounded-xl bg-[#F3F2EE] p-1">
            <button type="button" onClick={() => setFormat("text")} className={segClass(format === "text")}>
              Escribir texto
            </button>
            <button type="button" onClick={() => setFormat("pdf")} className={segClass(format === "pdf")}>
              Subir PDF
            </button>
          </div>

          {format === "text" ? (
            <textarea
              rows={14}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Pega aquí el texto de tu ${label.toLowerCase()}`}
              className={`${textareaClass} leading-[1.7] font-normal`}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {own?.fileUrl && !file && (
                <a
                  href={own.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-[13px] font-semibold text-brand-700 hover:underline"
                >
                  <FileText className="h-4 w-4" strokeWidth={1.8} /> Archivo actual: {own.fileName}
                </a>
              )}
              <FileInput
                id={`legal-${kind}`}
                accept="application/pdf"
                buttonLabel={own?.fileUrl ? "Reemplazar PDF" : "Elegir PDF"}
                onChange={setFile}
              />
              <p className="text-xs text-ink-soft">Solo PDF, máximo 10 MB.</p>
            </div>
          )}

          {own?.published && (
            <label className="flex items-start gap-2.5 text-[13px] text-ink">
              <input
                type="checkbox"
                checked={reaccept}
                onChange={(e) => setReaccept(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span>
                <span className="font-semibold">Pedir a los alumnos que lo acepten de nuevo.</span> Desmárcalo solo si
                corregiste un error de dedo.
              </span>
            </label>
          )}

          {error && <p className="text-[13px] text-red-600">{error}</p>}

          <div className="flex flex-wrap gap-2.5">
            <button
              onClick={() => save(true)}
              disabled={saving}
              className="h-11 rounded-xl bg-ink px-5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Publicar en mi app"}
            </button>
            <button
              onClick={() => save(false)}
              disabled={saving}
              className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink disabled:opacity-50"
            >
              Guardar borrador
            </button>
            <button
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
              disabled={saving}
              className="h-11 rounded-xl px-4 text-sm font-semibold text-ink-soft"
            >
              Cancelar
            </button>
          </div>
        </>
      )}
    </section>
  );
}
