"use client";

import { useEffect, useState } from "react";
import { doc, setDoc, Timestamp } from "firebase/firestore";
import { TriangleAlert } from "lucide-react";

import { db } from "@/lib/firebase/client";
import { DEFAULT_LEGAL_TEXT, LEGAL_KINDS, STUDIO_PLACEHOLDER, usePlatformLegalDocs } from "@/lib/legal";
import type { LegalDocKind } from "@/lib/types/firestore";
import { cardClass, textareaClass } from "@/components/admin/ui";
import { chipClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { PageHead } from "@/components/superadmin/SuperShell";

const KINDS = Object.keys(LEGAL_KINDS) as LegalDocKind[];

export default function LegalPlatformPage() {
  const docs = usePlatformLegalDocs();
  const [kind, setKind] = useState<LegalDocKind>("privacy");

  return (
    <div className="flex max-w-[860px] flex-col gap-[18px]">
      <PageHead
        title="Aviso de privacidad y términos"
        subtitle="Los textos por defecto que ven los alumnos de todos los estudios. Cada estudio puede publicar los suyos y reemplazarlos."
      />

      <div className="flex gap-2">
        {KINDS.map((k) => (
          <button key={k} onClick={() => setKind(k)} className={chipClass(kind === k)}>
            {LEGAL_KINDS[k].title}
          </button>
        ))}
      </div>

      <div className="flex gap-2.5 rounded-2xl bg-[#FEF7E6] px-4 py-3.5 text-[13px] leading-normal text-amber-900">
        <TriangleAlert className="mt-px h-[18px] w-[18px] shrink-0" strokeWidth={2} />
        <span>
          Usa <code className="font-semibold">{STUDIO_PLACEHOLDER}</code> donde deba ir el nombre del estudio; cada app lo
          sustituye por el suyo. Es una plantilla, no asesoría legal: pídele a un abogado que la revise.
        </span>
      </div>

      {docs === undefined ? (
        <div className="p-6 text-sm text-ink-soft">Cargando…</div>
      ) : (
        <DefaultEditor key={kind} kind={kind} saved={docs?.[kind]} />
      )}
    </div>
  );
}

function DefaultEditor({
  kind,
  saved,
}: {
  kind: LegalDocKind;
  saved: { text: string; version: number; updatedAt: Timestamp } | undefined;
}) {
  const toast = useToast();
  const current = saved?.text ?? DEFAULT_LEGAL_TEXT[kind];
  const [text, setText] = useState(current);
  const [reaccept, setReaccept] = useState(true);
  const [saving, setSaving] = useState(false);

  // Someone else (or a save from this page) changed the stored text: follow it.
  useEffect(() => setText(current), [current]);

  const changed = text !== current;
  const version = saved?.version ?? 0;

  async function save(next: string) {
    setSaving(true);
    try {
      await setDoc(
        doc(db, "platformSettings", "legalDocs"),
        { [kind]: { text: next, version: reaccept ? version + 1 : version, updatedAt: Timestamp.now() } },
        { merge: true },
      );
      toast("Plantilla publicada para todos los estudios");
    } catch {
      toast("No se pudo guardar. Intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`flex flex-col gap-3.5 p-5 ${cardClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px] font-bold text-ink">{LEGAL_KINDS[kind].title}</span>
        <span className="text-xs text-ink-soft">
          {saved
            ? `v${saved.version} · actualizado ${saved.updatedAt.toDate().toLocaleDateString("es-MX")}`
            : "Usando la plantilla incluida (aún no guardada)"}
        </span>
      </div>
      <textarea
        rows={20}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={`${textareaClass} leading-[1.7] font-normal`}
      />
      <label className="flex items-start gap-2.5 text-[13px] text-ink">
        <input
          type="checkbox"
          checked={reaccept}
          onChange={(e) => setReaccept(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        <span>
          <span className="font-semibold">Pedir aceptar de nuevo</span> a los alumnos de los estudios que usan esta
          plantilla. Desmárcalo solo para corregir errores de dedo.
        </span>
      </label>
      <div className="flex flex-wrap gap-2.5">
        <button
          onClick={() => save(text)}
          disabled={!changed || !text.trim() || saving}
          className="h-11 rounded-xl bg-ink px-5 text-sm font-semibold text-white disabled:cursor-default disabled:bg-[#E7E5E0] disabled:text-ink-faint"
        >
          {saving ? "Guardando..." : "Publicar para todos los estudios"}
        </button>
        <button
          onClick={() => setText(DEFAULT_LEGAL_TEXT[kind])}
          disabled={saving || text === DEFAULT_LEGAL_TEXT[kind]}
          className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink disabled:opacity-50"
        >
          Restaurar plantilla original
        </button>
      </div>
    </div>
  );
}
