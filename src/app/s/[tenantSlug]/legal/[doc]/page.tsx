"use client";

import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { ArrowLeft, ExternalLink, FileText } from "lucide-react";

import { useTenant } from "@/lib/tenant/TenantProvider";
import { LEGAL_KINDS, legalKindFromSlug, resolveLegalDoc, usePlatformLegalDocs } from "@/lib/legal";

/** Public (no login needed): the studio's privacy notice or terms, or the platform default. */
export default function LegalDocPage() {
  const { doc: slug } = useParams<{ doc: string }>();
  const { tenant } = useTenant();
  const platform = usePlatformLegalDocs();
  const kind = legalKindFromSlug(slug);
  if (!kind) notFound();

  const { title } = LEGAL_KINDS[kind];
  // A studio PDF doesn't need the platform doc; wait for it only to show the default text.
  const own = tenant.legal?.[kind];
  const waiting = platform === undefined && !(own?.published && own.format === "pdf");
  const shown = waiting ? null : resolveLegalDoc(kind, tenant, platform ?? null);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10">
      <Link
        href={`/s/${tenant.slug}`}
        className="flex w-fit items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Volver
      </Link>
      <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
      <p className="-mt-2 text-sm text-gray-500">{tenant.name}</p>

      {!shown ? (
        <p className="text-sm text-gray-500">Cargando…</p>
      ) : shown.format === "pdf" ? (
        <div className="flex flex-col gap-3">
          <a
            href={shown.fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2.5 rounded-xl border border-gray-200 bg-white px-4 py-3.5 text-sm font-semibold text-gray-900"
          >
            <FileText className="h-5 w-5 text-brand-700" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 truncate">{shown.fileName}</span>
            <span className="flex items-center gap-1 text-brand-700">
              Abrir PDF <ExternalLink className="h-4 w-4" strokeWidth={2} />
            </span>
          </a>
          <iframe
            src={shown.fileUrl}
            title={title}
            className="hidden h-[70vh] w-full rounded-xl border border-gray-200 bg-white md:block"
          />
        </div>
      ) : (
        <article className="whitespace-pre-line rounded-xl border border-gray-200 bg-white p-5 text-sm leading-relaxed text-gray-700">
          {shown.text}
        </article>
      )}
    </div>
  );
}
