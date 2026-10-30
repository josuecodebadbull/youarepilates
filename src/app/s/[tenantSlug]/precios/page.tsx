"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { addDoc, collection, doc, onSnapshot, orderBy, query, Timestamp, updateDoc, where } from "firebase/firestore";
import { Check, Clock, Copy, FileText, MessageCircle, Ticket, Upload } from "lucide-react";

import { db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { folioFor, groupDigits, hasBankDetails, studioWhatsapp, uploadReceipt, whatsappLink } from "@/lib/payments";
import { REWARDS_PAYMENT_NOTE, previewRenewal, useRewardsSettings, useStudentPasses } from "@/lib/rewards";
import type { PackageDoc, PurchaseIntentDoc } from "@/lib/types/firestore";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useMyPurchases, type Purchase } from "@/components/student/PurchaseNotices";
import { InAppBrowserGate } from "@/components/student/InAppBrowserNotice";

interface PackageItem extends PackageDoc {
  id: string;
}

// Confirmed/rejected purchases stay visible this long so the student sees the outcome.
const RESOLVED_VISIBLE_MS = 14 * 24 * 60 * 60 * 1000;

function money(amount: number) {
  return `$${amount.toLocaleString("es-MX")}`;
}

export default function PreciosPage() {
  return (
    <Suspense>
      <PreciosContent />
    </Suspense>
  );
}

function PreciosContent() {
  const { tenantId, tenant } = useTenant();
  const { user } = useAuth();
  const router = useRouter();

  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [checkoutId, setCheckoutId] = useState<string | null>(null);

  // "Apartar y pagar" lands here with ?pagar=<purchase> — open that checkout right away.
  const searchParams = useSearchParams();
  const pagar = searchParams.get("pagar");
  useEffect(() => {
    if (!pagar) return;
    setCheckoutId(pagar);
    router.replace(`/s/${tenant.slug}/precios`);
  }, [pagar, router, tenant.slug]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const packagesQuery = query(
      collection(db, "tenants", tenantId, "packages"),
      where("active", "==", true),
      orderBy("price", "asc"),
    );
    return onSnapshot(packagesQuery, (snap) =>
      setPackages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PackageDoc) }))),
    );
  }, [tenantId]);

  const purchases = useMyPurchases(tenantId, user?.uid);
  // Flow preview (the server applies the real price to the request right after it's created).
  const { settings: rewards } = useRewardsSettings(tenantId);
  const { passes: myPasses } = useStudentPasses(tenantId, user?.uid);
  const renewal = (pkg: PackageItem) => previewRenewal(rewards, myPasses, pkg);

  async function handleBuy(pkg: PackageItem) {
    if (!user) {
      router.push(`/s/${tenant.slug}/login`);
      return;
    }

    setError(null);
    setBuyingId(pkg.id);
    try {
      const ref = await addDoc(collection(db, "purchaseIntents"), {
        tenantId,
        studentId: user.uid,
        packageId: pkg.id,
        packageName: pkg.name,
        creditAmount: pkg.creditAmount,
        price: pkg.price,
        validityDays: pkg.validityDays,
        status: "pending",
        createdAt: Timestamp.now(),
      } satisfies PurchaseIntentDoc);
      setCheckoutId(ref.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar la compra.");
    } finally {
      setBuyingId(null);
    }
  }

  const now = Date.now();
  const visiblePurchases = purchases.filter(
    (p) => p.status === "pending" || (p.status !== "canceled" && now - p.createdAt.toMillis() < RESOLVED_VISIBLE_MS),
  );
  const checkout = checkoutId ? purchases.find((p) => p.id === checkoutId) : undefined;

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Precios</h1>
      <p className="mt-1 text-sm text-ink-soft">
        Elige tu paquete, paga por transferencia y envía tu comprobante. En cuanto el estudio lo valide, tus créditos se
        activan solos.
      </p>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {visiblePurchases.length > 0 && (
        <section className="mt-5">
          <h2 className="text-sm font-semibold text-ink">Tus compras</h2>
          <ul className="mt-2 space-y-2">
            {visiblePurchases.map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => p.status === "pending" && setCheckoutId(p.id)}
                  disabled={p.status !== "pending"}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 text-left shadow-card enabled:hover:border-gray-300"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{p.packageName}</p>
                    <p className="text-xs text-ink-soft">
                      {money(p.price)} · Folio {folioFor(p.id)}
                      {p.holdLabel && p.holdStatus === "held" && p.status === "pending" && (
                        <span className="mt-0.5 flex items-center gap-1 text-amber-800">
                          <Clock className="h-3 w-3" strokeWidth={2} /> Apartaste: {p.holdLabel}
                        </span>
                      )}
                    </p>
                  </div>
                  <PurchaseStatus purchase={p} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-5 space-y-3 pb-4">
        {packages.map((pkg) => (
          <div key={pkg.id} className="rounded-xl border border-gray-200 bg-white p-5 shadow-card">
            <div className="flex items-baseline justify-between">
              <p className="font-semibold text-ink">{pkg.name}</p>
              {renewal(pkg).discount > 0 ? (
                <p className="text-right">
                  <s className="mr-1.5 text-sm text-ink-faint">{money(pkg.price)}</s>
                  <span className="text-2xl font-semibold text-ink">{money(renewal(pkg).price)}</span>
                </p>
              ) : (
                <p className="text-2xl font-semibold text-ink">{money(pkg.price)}</p>
              )}
            </div>
            {renewal(pkg).discount > 0 && (
              <p className="mt-1.5 inline-flex rounded-full bg-[#fffbeb] px-2.5 py-1 text-xs font-bold text-[#78350f]">
                {rewards.flow.name}: ahorras {money(renewal(pkg).discount)} si compras antes de que venza tu paquete*
              </p>
            )}
            {renewal(pkg).discount > 0 && <p className="mt-1 text-xs text-ink-faint">{REWARDS_PAYMENT_NOTE}</p>}
            <p className="mt-1 text-sm text-ink-soft">
              {pkg.creditAmount} créditos · vigencia {pkg.validityDays} días desde que se confirma tu pago
            </p>
            <Button onClick={() => handleBuy(pkg)} disabled={buyingId === pkg.id} className="mt-3 w-full">
              {buyingId === pkg.id ? "Un momento..." : "Comprar"}
            </Button>
          </div>
        ))}

        {packages.length === 0 && (
          <EmptyState
            icon={<Ticket className="h-7 w-7" strokeWidth={1.75} />}
            title="Todavía no hay paquetes disponibles"
            description="Vuelve pronto — el estudio está configurando sus paquetes de créditos."
          />
        )}
      </div>

      {checkout && user && (
        <CheckoutSheet
          purchase={checkout}
          studentId={user.uid}
          studentName={user.displayName ?? ""}
          onClose={() => setCheckoutId(null)}
        />
      )}
    </div>
  );
}

function PurchaseStatus({ purchase }: { purchase: Purchase }) {
  if (purchase.status === "paid") {
    return (
      <span className="flex shrink-0 items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800">
        <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> Confirmado
      </span>
    );
  }
  if (purchase.status === "failed") {
    return (
      <span className="shrink-0 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">
        No confirmado
      </span>
    );
  }
  return purchase.receiptUrl ? (
    <span className="shrink-0 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-700">
      En revisión
    </span>
  ) : (
    <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
      Falta comprobante
    </span>
  );
}

function CopyRow({ label, value, display }: { label: string; value: string; display?: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs text-ink-soft">{label}</p>
        <p className="truncate font-mono text-sm font-semibold text-ink">{display ?? value}</p>
      </div>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-gray-100 px-3 text-xs font-semibold text-ink hover:bg-gray-200"
      >
        {copied ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

function CheckoutSheet({
  purchase,
  studentId,
  studentName,
  onClose,
}: {
  purchase: Purchase;
  studentId: string;
  studentName: string;
  onClose: () => void;
}) {
  const { tenantId, tenant } = useTenant();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const info = tenant.paymentInfo;
  const folio = folioFor(purchase.id);
  const whatsapp = studioWhatsapp(tenant);
  const message = `Hola, soy ${studentName || "alumno(a)"}. Pagué el paquete "${purchase.packageName}" por ${money(
    purchase.price,
  )}. Mi folio es ${folio}. Te comparto mi comprobante.`;

  async function handleFile(file: File | null) {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      await uploadReceipt({ tenantId, studentId, purchaseIntentId: purchase.id, file });
    } catch {
      setUploadError("No se pudo subir. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleCancel() {
    setCanceling(true);
    try {
      await updateDoc(doc(db, "purchaseIntents", purchase.id), { status: "canceled", resolvedAt: Timestamp.now() });
      onClose();
    } catch {
      setUploadError("No se pudo cancelar. Intenta de nuevo.");
      setCanceling(false);
    }
  }

  const isPdf = purchase.receiptPath?.endsWith(".pdf");
  const isHold = !!purchase.holdLabel && purchase.holdStatus === "held";

  return (
    <Modal
      title={isHold ? "Haz tu pago y manda el comprobante" : "Completa tu pago"}
      subtitle={`${purchase.packageName} · Folio ${folio}`}
      onClose={onClose}
    >
      <div className="space-y-5">
        <div className="rounded-xl bg-ink p-4 text-white">
          <p className="text-xs font-semibold uppercase tracking-wide text-white/60">Total a pagar</p>
          <p className="mt-1 font-display text-4xl font-semibold">{money(purchase.price)}</p>
          {!!purchase.flowDiscount && purchase.listPrice !== undefined && (
            <p className="mt-1 text-sm font-semibold text-[#fbbf24]">
              <s className="font-normal text-white/60">{money(purchase.listPrice)}</s> · ahorras{" "}
              {money(purchase.flowDiscount)} por renovar a tiempo
            </p>
          )}
          <p className="mt-1 text-xs text-white/70">
            Escribe <span className="font-semibold text-white">{folio}</span> en el concepto de tu transferencia.
          </p>
        </div>

        {purchase.holdLabel && purchase.holdStatus === "held" && (
          <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <p>
              Tu lugar en <span className="font-semibold">{purchase.holdLabel}</span> está apartado
              {purchase.holdExpiresAt
                ? ` hasta el ${purchase.holdExpiresAt.toDate().toLocaleString("es-MX", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : ""}
              . Una vez que confirmemos que recibimos tu pago, te avisaremos por correo que tu reserva quedó confirmada.
            </p>
          </div>
        )}
        {purchase.holdLabel && purchase.holdStatus === "released" && (
          <p className="rounded-xl bg-gray-50 p-3.5 text-sm text-ink-soft">
            El lugar que apartaste en {purchase.holdLabel} ya se liberó. Si pagas, igual recibes tus créditos para
            reservar otra clase.
          </p>
        )}

        {hasBankDetails(info) ? (
          <section>
            <h3 className="text-sm font-semibold text-ink">1. Haz tu pago a esta cuenta</h3>
            <div className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-200 px-4">
              <CopyRow label="CLABE" value={info!.clabe} display={groupDigits(info!.clabe)} />
              <CopyRow label="Tarjeta" value={info!.cardNumber} display={groupDigits(info!.cardNumber)} />
              {info!.bankName && (
                <div className="py-2.5">
                  <p className="text-xs text-ink-soft">Banco</p>
                  <p className="text-sm font-semibold text-ink">{info!.bankName}</p>
                </div>
              )}
              {info!.accountHolder && (
                <div className="py-2.5">
                  <p className="text-xs text-ink-soft">A nombre de</p>
                  <p className="text-sm font-semibold text-ink">{info!.accountHolder}</p>
                </div>
              )}
              <CopyRow label="Concepto" value={folio} />
            </div>
            {info!.notes && <p className="mt-2 whitespace-pre-line text-xs text-ink-soft">{info!.notes}</p>}
          </section>
        ) : (
          <p className="rounded-xl bg-gray-50 p-4 text-sm text-ink-soft">
            Paga en la recepción del estudio mencionando tu folio{" "}
            <span className="font-semibold text-ink">{folio}</span>.{info?.notes ? ` ${info.notes}` : ""}
          </p>
        )}

        <section>
          <h3 className="text-sm font-semibold text-ink">{hasBankDetails(info) ? "2. " : ""}Manda tu comprobante</h3>
          {purchase.receiptUrl ? (
            <div className="mt-2 flex items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3">
              {isPdf ? (
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-white text-brand-700">
                  <FileText className="h-6 w-6" />
                </span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={purchase.receiptUrl}
                  alt="Tu comprobante"
                  className="h-14 w-14 shrink-0 rounded-lg object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-brand-900">Comprobante enviado</p>
                <p className="text-xs text-brand-800">
                  {isHold
                    ? "Cuando confirmemos que recibimos tu pago, te avisaremos por correo que tu reserva quedó confirmada."
                    : "El estudio lo revisará y activará tus créditos."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="shrink-0 text-xs font-semibold text-brand-800 underline"
              >
                Cambiar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-300 p-5 text-sm font-semibold text-ink hover:border-brand-600 disabled:opacity-60"
            >
              <Upload className="h-5 w-5" />
              {uploading ? "Subiendo..." : "Subir foto o PDF del comprobante"}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            hidden
            onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
          />
          {uploadError && <p className="mt-2 text-sm text-red-600">{uploadError}</p>}
          <div className="mt-3">
            <InAppBrowserGate reason="Desde aquí a veces no se puede subir la foto. Ábrelo en tu navegador, o manda el comprobante por WhatsApp." />
          </div>

          {whatsapp && (
            <a
              href={whatsappLink(whatsapp, message)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] p-3.5 text-sm font-semibold text-white hover:brightness-95"
            >
              <MessageCircle className="h-5 w-5" />
              {purchase.receiptUrl ? "Avisar por WhatsApp" : "O envíalo por WhatsApp"}
            </a>
          )}
        </section>

        <p className="text-xs text-ink-faint">
          {isHold
            ? "Puedes cerrar esta ventana: tu lugar sigue apartado y puedes volver a este pago desde “Tus compras”."
            : "Tus créditos se activan cuando el estudio confirma el pago. Puedes cerrar esta ventana y volver desde “Tus compras”."}
        </p>
        <Button variant="secondary" className="w-full" onClick={onClose}>
          Listo
        </Button>

        <div className="border-t border-gray-100 pt-3 text-center">
          {confirmCancel ? (
            <div className="space-y-2">
              <p className="text-sm text-ink-soft">
                ¿Cancelar esta compra? {purchase.holdStatus === "held" ? "Se liberará el lugar que apartaste. " : ""}Si
                ya transferiste, mejor contacta al estudio.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={canceling}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {canceling ? "Cancelando..." : "Sí, cancelar"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  className="rounded-lg px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-gray-100"
                >
                  No
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="text-sm font-semibold text-red-600 hover:underline"
            >
              Cancelar esta compra
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
