"use client";

import { useEffect, useState } from "react";
import { addDoc, collection, doc, onSnapshot, query, Timestamp, where } from "firebase/firestore";

import { db } from "@/lib/firebase/client";
import type { LegalAcceptanceDoc, LegalDocKind, PlatformLegalDocs, TenantDoc } from "@/lib/types/firestore";

/** Route segment (student app) and labels for each document. */
export const LEGAL_KINDS: Record<LegalDocKind, { slug: string; title: string; short: string }> = {
  privacy: { slug: "privacidad", title: "Aviso de privacidad", short: "Privacidad" },
  terms: { slug: "terminos", title: "Términos y condiciones", short: "Términos" },
};

export function legalKindFromSlug(slug: string): LegalDocKind | null {
  return (Object.keys(LEGAL_KINDS) as LegalDocKind[]).find((k) => LEGAL_KINDS[k].slug === slug) ?? null;
}

/** `{{estudio}}` in the platform default becomes each studio's own name. */
export const STUDIO_PLACEHOLDER = "{{estudio}}";

const NOT_LEGAL_ADVICE = "Plantilla genérica: debe ser revisada por un abogado antes de publicarse.";

export const DEFAULT_LEGAL_TEXT: Record<LegalDocKind, string> = {
  privacy: `AVISO DE PRIVACIDAD

${STUDIO_PLACEHOLDER} (en adelante, "el Estudio") es responsable del tratamiento de tus datos personales, en términos de la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.

1. Datos que recabamos
   Nombre, correo electrónico, teléfono, contacto de emergencia, notas médicas o lesiones que decidas compartirnos, historial de reservas y de pagos, y la firma de la carta responsiva.

2. Para qué los usamos
   Crear y administrar tu cuenta, gestionar tus reservas y paquetes, enviarte avisos sobre tus clases, cuidar tu seguridad durante la práctica y cumplir obligaciones legales y fiscales.

3. Con quién los compartimos
   No vendemos tus datos. Solo los compartimos con proveedores que nos ayudan a operar (alojamiento de la aplicación, correo electrónico y procesadores de pago) y con autoridades cuando la ley lo exige.

4. Tus derechos
   Puedes acceder, rectificar o cancelar tus datos, oponerte a su uso o revocar tu consentimiento en cualquier momento, escribiendo al Estudio por los medios de contacto publicados en esta aplicación.

5. Cambios a este aviso
   Publicaremos cualquier modificación en esta misma aplicación.

${NOT_LEGAL_ADVICE}`,
  terms: `TÉRMINOS Y CONDICIONES

Al crear una cuenta y reservar clases en ${STUDIO_PLACEHOLDER} (en adelante, "el Estudio") aceptas estos términos.

1. Paquetes y créditos
   Cada clase consume los créditos que indica su tipo. Los paquetes tienen una vigencia a partir de la fecha de compra; al terminar, los créditos no utilizados vencen. Los paquetes son personales e intransferibles.

2. Reservas y cancelaciones
   Las reservas están sujetas a disponibilidad. Puedes cancelar sin costo dentro del plazo que el Estudio indica en la aplicación; después de ese plazo, o si no asistes, se descuentan los créditos que correspondan.

3. Lista de espera
   Si se libera un lugar, se te reservará automáticamente y se te avisará. Puedes cancelarlo dentro del mismo plazo de cancelación.

4. Pagos y reembolsos
   Los pagos se realizan por los medios que el Estudio habilita. Salvo error del Estudio, los paquetes ya adquiridos no son reembolsables.

5. Salud y seguridad
   Declaras estar en condiciones de participar y avisar al instructor de cualquier lesión o malestar. Aceptas la carta responsiva vigente del Estudio.

6. Uso de las instalaciones
   Sigue las indicaciones del personal y cuida el equipo. El Estudio puede negar el acceso ante un uso indebido.

7. Cambios
   El Estudio puede modificar estos términos; la versión vigente es la publicada en esta aplicación.

${NOT_LEGAL_ADVICE}`,
};

/** What a student is shown for a document, and who wrote it. */
export type ResolvedLegalDoc = (
  | { source: "studio"; format: "text"; text: string }
  | { source: "studio"; format: "pdf"; fileUrl: string; fileName: string }
  | { source: "platform"; format: "text"; text: string }
) & {
  /** Identifies this exact document; a student's acceptance is only valid for the same key. */
  version: string;
};

/**
 * The studio's own published document if it has a usable one, else the platform default
 * (already personalised with the studio's name).
 */
export function resolveLegalDoc(
  kind: LegalDocKind,
  tenant: Pick<TenantDoc, "name" | "legal">,
  platform: PlatformLegalDocs | null,
): ResolvedLegalDoc {
  const own = tenant.legal?.[kind];
  if (own?.published) {
    if (own.format === "pdf" && own.fileUrl) {
      return {
        source: "studio",
        format: "pdf",
        fileUrl: own.fileUrl,
        fileName: own.fileName ?? "documento.pdf",
        version: `studio-${own.version ?? 1}`,
      };
    }
    if (own.format === "text" && own.text.trim()) {
      return { source: "studio", format: "text", text: own.text, version: `studio-${own.version ?? 1}` };
    }
  }
  const base = platform?.[kind]?.text?.trim() ? platform[kind]!.text : DEFAULT_LEGAL_TEXT[kind];
  return {
    source: "platform",
    format: "text",
    text: base.split(STUDIO_PLACEHOLDER).join(tenant.name),
    version: `platform-${platform?.[kind]?.version ?? 0}`,
  };
}

export type LegalVersions = Pick<LegalAcceptanceDoc, "privacy" | "terms">;

/** The versions a student must have accepted right now. */
export function currentLegalVersions(
  tenant: Pick<TenantDoc, "name" | "legal">,
  platform: PlatformLegalDocs | null,
): LegalVersions {
  return {
    privacy: resolveLegalDoc("privacy", tenant, platform).version,
    terms: resolveLegalDoc("terms", tenant, platform).version,
  };
}

/**
 * Whether the student's latest acceptance covers `current`. `undefined` while loading.
 * Filtered client-side (a student has a handful of records) so no composite index is needed.
 */
export function useHasAcceptedLegal(
  tenantId: string,
  studentId: string | undefined,
  current: LegalVersions | null,
): boolean | undefined {
  const [latest, setLatest] = useState<LegalVersions | null | undefined>(undefined);
  // Bumped to resubscribe after a listener error.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!studentId) {
      setLatest(undefined);
      return;
    }
    const mine = query(collection(db, "tenants", tenantId, "legalAcceptances"), where("studentId", "==", studentId));
    let retry: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onSnapshot(
      mine,
      (snap) => {
        const newest = snap.docs
          .map((d) => d.data() as LegalAcceptanceDoc)
          .sort((a, b) => b.acceptedAt.toMillis() - a.acceptedAt.toMillis())[0];
        setLatest(newest ? { privacy: newest.privacy, terms: newest.terms } : null);
      },
      (err) => {
        // A failed listener is dead for good (e.g. it started while the sign-in was still
        // settling). Treat it as "not accepted yet" and listen again shortly, instead of
        // freezing — that froze the acceptance prompt on "Guardando..." until a reload.
        console.warn("legalAcceptances listener failed, retrying", err);
        setLatest(null);
        retry = setTimeout(() => setAttempt((a) => a + 1), 1500);
      },
    );
    return () => {
      clearTimeout(retry);
      unsubscribe();
    };
  }, [tenantId, studentId, attempt]);

  if (latest === undefined || !current) return undefined;
  return !!latest && latest.privacy === current.privacy && latest.terms === current.terms;
}

export async function recordLegalAcceptance(params: {
  tenantId: string;
  studentId: string;
  versions: LegalVersions;
  via: LegalAcceptanceDoc["via"];
}) {
  await addDoc(collection(db, "tenants", params.tenantId, "legalAcceptances"), {
    studentId: params.studentId,
    ...params.versions,
    acceptedAt: Timestamp.now(),
    via: params.via,
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent.slice(0, 300),
  } satisfies LegalAcceptanceDoc);
}

/** Live `platformSettings/legalDocs`; `undefined` while loading, `null` if it doesn't exist yet. */
export function usePlatformLegalDocs(): PlatformLegalDocs | null | undefined {
  const [docs, setDocs] = useState<PlatformLegalDocs | null | undefined>(undefined);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "platformSettings", "legalDocs"),
        (snap) => setDocs(snap.exists() ? (snap.data() as PlatformLegalDocs) : null),
        () => setDocs(null),
      ),
    [],
  );
  return docs;
}
