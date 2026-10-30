"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { ArrowRight, CheckCircle2, Clock, TriangleAlert, Upload } from "lucide-react";

import { db } from "@/lib/firebase/client";
import { folioFor } from "@/lib/payments";
import type { PurchaseIntentDoc } from "@/lib/types/firestore";

export interface Purchase extends PurchaseIntentDoc {
  id: string;
}

/** Every purchase request this student made at this studio, newest first. */
export function useMyPurchases(tenantId: string, studentId: string | undefined) {
  const [purchases, setPurchases] = useState<Purchase[]>([]);

  useEffect(() => {
    if (!studentId) return;
    // Equality-only filters: served without a composite index; sorted client-side.
    const mine = query(
      collection(db, "purchaseIntents"),
      where("tenantId", "==", tenantId),
      where("studentId", "==", studentId),
    );
    return onSnapshot(mine, (snap) =>
      setPurchases(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as PurchaseIntentDoc) }))
          .sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis()),
      ),
    );
  }, [tenantId, studentId]);

  return purchases;
}

/** How long a confirmed/rejected purchase keeps showing up as news. */
const NEWS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function resolvedMillis(p: Purchase) {
  return (p.resolvedAt ?? p.createdAt).toMillis();
}

/**
 * Status of the student's recent purchases, for their Perfil: what still needs a
 * receipt, what's under review, and what was just confirmed — so they find out even
 * if the confirmation email never reached them.
 */
export function PurchaseNotices({ purchases, preciosHref }: { purchases: Purchase[]; preciosHref: string }) {
  const now = Date.now();
  const notices = purchases.filter(
    (p) =>
      p.status === "pending" || ((p.status === "paid" || p.status === "failed") && now - resolvedMillis(p) < NEWS_WINDOW_MS),
  );
  if (notices.length === 0) return null;

  return (
    <section className="space-y-2">
      {notices.map((p) => {
        const tone =
          p.status === "paid"
            ? { box: "border-brand-200 bg-brand-50 text-brand-900", Icon: CheckCircle2 }
            : p.status === "failed"
              ? { box: "border-red-200 bg-red-50 text-red-900", Icon: TriangleAlert }
              : p.receiptPath
                ? { box: "border-gray-200 bg-white text-ink", Icon: Clock }
                : { box: "border-amber-200 bg-amber-50 text-amber-900", Icon: Upload };
        const title =
          p.status === "paid"
            ? `Pago confirmado · ${p.creditAmount} ${p.creditAmount === 1 ? "crédito" : "créditos"} activados`
            : p.status === "failed"
              ? "No pudimos confirmar tu pago"
              : p.receiptPath
                ? "Tu pago está en revisión"
                : "Falta tu comprobante de pago";
        const detail =
          p.status === "failed"
            ? "Si ya pagaste, contacta al estudio con tu folio."
            : p.status === "pending" && !p.receiptPath
              ? "Súbelo para que el estudio active tus créditos."
              : null;

        return (
          <Link
            key={p.id}
            href={preciosHref}
            className={`flex items-center gap-3 rounded-xl border p-3.5 text-sm ${tone.box}`}
          >
            <tone.Icon className="h-5 w-5 shrink-0" strokeWidth={1.9} />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{title}</span>
              <span className="block text-xs opacity-80">
                {p.packageName} · Folio {folioFor(p.id)}
                {detail ? ` · ${detail}` : ""}
              </span>
            </span>
            {p.status === "pending" && <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2} />}
          </Link>
        );
      })}
    </section>
  );
}
