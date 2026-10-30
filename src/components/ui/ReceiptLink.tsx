"use client";

import { useEffect, useState } from "react";
import { getDownloadURL, ref } from "firebase/storage";
import { FileText } from "lucide-react";

import { storage } from "@/lib/firebase/client";

/** Opens a private receipt (photo or PDF) stored at `path`; Storage rules decide who can. */
export function ReceiptLink({ path, label = "Comprobante" }: { path: string; label?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    getDownloadURL(ref(storage, path))
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (failed) return <span className="text-xs text-ink-faint">No se pudo abrir el comprobante</span>;
  if (!url) return <span className="text-xs text-ink-faint">Cargando comprobante…</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Ver comprobante"
      className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-ink/[0.08] bg-white p-1 pr-3 text-[13px] font-semibold text-brand-700 hover:border-brand-600"
    >
      {path.endsWith(".pdf") ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50">
          <FileText className="h-5 w-5" />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-11 w-11 rounded-lg object-cover" />
      )}
      {label}
    </a>
  );
}
