"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getDownloadURL, ref } from "firebase/storage";
import { Timestamp, collection, doc, getDoc, onSnapshot, orderBy, query, updateDoc, where } from "firebase/firestore";
import { ChevronLeft, ChevronRight, FileText, MessageCircle } from "lucide-react";
import { PaymentMethodEditor } from "@/components/admin/PaymentMethodEditor";

import { db, storage } from "@/lib/firebase/client";
import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  PAYMENT_METHOD_LABELS,
  confirmPurchaseIntent,
  formatAgo,
  formatMoney,
  initials,
  rejectPurchaseIntent,
  usePendingIntents,
  type PurchaseIntent,
} from "@/lib/admin/data";
import { EMPTY_PAYMENT_INFO, folioFor, groupDigits, hasBankDetails, whatsappLink } from "@/lib/payments";
import type { PaymentMethod, PurchaseIntentDoc, TenantPaymentInfo, UserDoc } from "@/lib/types/firestore";
import { sheetInputClass } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/admin/Toast";
import { SheetFooter, cardClass, fieldLabelClass, textareaClass } from "@/components/admin/ui";

interface Resolved {
  intent: PurchaseIntent;
  student?: UserDoc;
  outcome: "paid" | "failed";
}

function nameOf(student?: UserDoc) {
  return student?.displayName || student?.email || "Alumno";
}

/** WhatsApp link that tells the student how their purchase was resolved. */
function paymentNoticeLink(slug: string, { intent, student, outcome }: Resolved): string | null {
  if (!student?.phone) return null;
  const firstName = nameOf(student).split(" ")[0];
  const appUrl = `${window.location.origin}/s/${slug}`;
  const text =
    outcome === "paid"
      ? `Hola ${firstName}, confirmamos tu pago del paquete "${intent.packageName}" (folio ${folioFor(intent.id)}). Ya tienes ${intent.creditAmount} ${intent.creditAmount === 1 ? "crédito" : "créditos"} para reservar tus clases aquí: ${appUrl}`
      : `Hola ${firstName}, no pudimos confirmar el pago de tu paquete "${intent.packageName}" (folio ${folioFor(intent.id)}). ¿Nos ayudas a revisarlo?`;
  return whatsappLink(student.phone, text);
}

/** Loads student docs for the given ids, fetching each id once. */
function useStudentsById(ids: string[]) {
  const [byId, setById] = useState<Record<string, UserDoc>>({});
  const requested = useRef(new Set<string>());
  const key = [...new Set(ids)].sort().join(",");
  useEffect(() => {
    if (!key) return;
    key.split(",").forEach(async (studentId) => {
      if (requested.current.has(studentId)) return;
      requested.current.add(studentId);
      const snap = await getDoc(doc(db, "users", studentId));
      if (snap.exists()) setById((prev) => ({ ...prev, [studentId]: snap.data() as UserDoc }));
    });
  }, [key]);
  return byId;
}

export default function PagosPage() {
  const { tenantId, tenant } = useTenant();
  const toast = useToast();
  const { intents, loaded } = usePendingIntents(tenantId);
  const students = useStudentsById(intents.map((i) => i.studentId));
  const [processingId, setProcessingId] = useState<string | null>(null);
  // Resolved in this visit — the query above only returns pending ones.
  const [resolved, setResolved] = useState<Resolved[]>([]);
  const [editingInfo, setEditingInfo] = useState(false);
  const [tab, setTab] = useState<"pending" | "history">("pending");
  // How each pending purchase was paid — most app purchases are transfers.
  const [methodById, setMethodById] = useState<Record<string, PaymentMethod>>({});

  async function handleConfirm(intent: PurchaseIntent) {
    setProcessingId(intent.id);
    try {
      await confirmPurchaseIntent(tenantId, intent, methodById[intent.id] ?? "transfer");
      const student = students[intent.studentId];
      setResolved((prev) => [{ intent, student, outcome: "paid" }, ...prev]);
      toast(`Pago confirmado · ${intent.packageName} para ${nameOf(student).split(" ")[0]}`);
    } finally {
      setProcessingId(null);
    }
  }

  async function handleReject(intent: PurchaseIntent) {
    if (!window.confirm(`¿Marcar como no pagada la compra de "${intent.packageName}"?`)) return;
    setProcessingId(intent.id);
    try {
      await rejectPurchaseIntent(intent);
      setResolved((prev) => [{ intent, student: students[intent.studentId], outcome: "failed" }, ...prev]);
      toast("Solicitud rechazada");
    } finally {
      setProcessingId(null);
    }
  }

  const total = intents.reduce((sum, i) => sum + i.price, 0);
  const withReceipt = intents.filter((i) => i.receiptPath).length;

  return (
    <div className="flex max-w-[860px] flex-col gap-[18px]">
      <PageHeader
        title="Pagos"
        description="Tus alumnos compran desde la app y te mandan su comprobante. Revísalo contra tu banco y confírmalo: los créditos se asignan al instante."
      />

      <PaymentInfoCard info={tenant.paymentInfo} onEdit={() => setEditingInfo(true)} />

      <div className="flex self-start rounded-full bg-[#EDEBE6] p-1" role="tablist">
        {(
          [
            ["pending", `Por confirmar${intents.length ? ` (${intents.length})` : ""}`],
            ["history", "Historial"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${
              tab === key ? "bg-ink text-white" : "text-ink-soft hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "history" ? (
        <PaymentHistory />
      ) : (
        <>
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-semibold text-ink">Por confirmar</h2>
            {intents.length > 0 && (
              <span className="text-[13px] text-ink-faint">
                {intents.length} · {formatMoney(total)}
                {withReceipt > 0 && ` · ${withReceipt} con comprobante`}
              </span>
            )}
          </div>

          {loaded && intents.length === 0 ? (
            <p className="rounded-[20px] bg-brand-50 p-[22px] text-sm font-medium text-brand-800">
              Todo al día. No hay pagos pendientes. Cuando un alumno compre un paquete desde su app, lo verás aquí.
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {intents.map((intent) => {
                const name = nameOf(students[intent.studentId]);
                const busy = processingId === intent.id;
                return (
                  <div
                    key={intent.id}
                    className="flex flex-wrap items-center gap-3.5 rounded-[20px] border border-ink/[0.08] bg-white p-4"
                  >
                    <div className="flex min-w-0 flex-[1_1_220px] items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDEBE6] text-sm font-bold">
                        {initials(name)}
                      </span>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-semibold text-ink">{name}</span>
                        <span className="text-[13px] text-ink-soft">
                          {intent.packageName} · {intent.createdAt ? formatAgo(intent.createdAt.toDate()) : "ahora"}
                        </span>
                        <span className="font-mono text-xs text-ink-faint">Folio {folioFor(intent.id)}</span>
                        {intent.holdLabel && intent.holdStatus === "held" && (
                          <span className="mt-0.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
                            Apartó: {intent.holdLabel}. Al confirmar se le reserva; si rechazas, se libera el lugar.
                          </span>
                        )}
                      </div>
                    </div>
                    <ReceiptThumb intent={intent} />
                    <span className="flex flex-col items-end">
                      <span className="font-display text-[22px] font-semibold text-ink">{formatMoney(intent.price)}</span>
                      {!!intent.flowDiscount && intent.listPrice !== undefined && (
                        <span className="text-xs font-semibold text-[#92400e]">
                          <s className="font-normal opacity-70">{formatMoney(intent.listPrice)}</s> renovó a tiempo
                        </span>
                      )}
                    </span>
                    {methodById[intent.id] === "card" && (
                      <p className="basis-full text-right text-xs font-medium text-[#93540B]">
                        Con tarjeta no aplican recompensas
                        {intent.flowDiscount && intent.listPrice !== undefined
                          ? `: se registra a precio completo (${formatMoney(intent.listPrice)}), sin descuento Flow.`
                          : "."}
                      </p>
                    )}
                    <div className="flex flex-[1_1_220px] justify-end gap-2">
                      <select
                        value={methodById[intent.id] ?? "transfer"}
                        onChange={(e) =>
                          setMethodById((prev) => ({ ...prev, [intent.id]: e.target.value as PaymentMethod }))
                        }
                        aria-label="Cómo pagó"
                        disabled={busy}
                        className="h-11 rounded-xl border border-ink/[0.14] bg-white px-2.5 text-sm font-semibold text-ink"
                      >
                        {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                          <option key={m} value={m}>
                            {PAYMENT_METHOD_LABELS[m]}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => handleReject(intent)}
                        disabled={busy}
                        className="h-11 max-w-[130px] flex-1 rounded-xl border border-ink/[0.14] bg-white text-sm font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-50"
                      >
                        Rechazar
                      </button>
                      <button
                        onClick={() => handleConfirm(intent)}
                        disabled={busy}
                        className="h-11 max-w-[180px] flex-1 rounded-xl bg-brand-700 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
                      >
                        {busy ? "Procesando..." : "Confirmar pago"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {resolved.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <h2 className="mt-2 text-xl font-semibold text-ink">Resueltos ahora</h2>
              <div className="overflow-hidden rounded-[20px] border border-ink/[0.08] bg-white">
                {resolved.map((item) => {
                  const link = paymentNoticeLink(tenant.slug, item);
                  return (
                    <div
                      key={item.intent.id}
                      className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/[0.06] px-4 py-3.5 text-sm last:border-b-0"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-ink">{nameOf(item.student)}</span>
                        <span className="text-ink-soft">
                          {" "}
                          · {item.intent.packageName} · {formatMoney(item.intent.price)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={`text-xs font-bold ${item.outcome === "paid" ? "text-brand-700" : "text-[#B42318]"}`}
                        >
                          {item.outcome === "paid" ? "Confirmado" : "Rechazado"}
                        </span>
                        {link ? (
                          <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex h-9 items-center gap-1.5 rounded-[10px] bg-[#25D366] px-3 text-[13px] font-semibold text-white hover:brightness-95"
                          >
                            <MessageCircle className="h-4 w-4" />
                            Avisar por WhatsApp
                          </a>
                        ) : (
                          <span className="text-xs text-ink-faint">Sin teléfono registrado</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {editingInfo && <PaymentInfoSheet info={tenant.paymentInfo} onDone={() => setEditingInfo(false)} />}
    </div>
  );
}

function ReceiptThumb({ intent }: { intent: PurchaseIntent }) {
  // Resolved from the Storage path (which the rules pin to the student's own receipts
  // folder) rather than trusting the URL string the student's client wrote.
  const [url, setUrl] = useState<string | null>(null);
  const path = intent.receiptPath;
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    getDownloadURL(ref(storage, path))
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setUrl(null));
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (!path) {
    return (
      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
        Sin comprobante
      </span>
    );
  }
  if (!url) return <span className="text-xs text-ink-faint">Cargando comprobante…</span>;
  const isPdf = path.endsWith(".pdf");
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Ver comprobante"
      className="flex items-center gap-2 rounded-xl border border-ink/[0.08] p-1 pr-3 text-[13px] font-semibold text-brand-700 hover:border-brand-600"
    >
      {isPdf ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50">
          <FileText className="h-5 w-5" />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Comprobante" className="h-11 w-11 rounded-lg object-cover" />
      )}
      Comprobante
    </a>
  );
}

function PaymentInfoCard({ info, onEdit }: { info?: TenantPaymentInfo; onEdit: () => void }) {
  const configured = hasBankDetails(info);
  return (
    <section
      className={`flex flex-wrap items-center justify-between gap-3 p-5 ${cardClass} ${configured ? "" : "!border-amber-200 !bg-[#FEF7E6]"}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[15px] font-bold text-ink">Datos para transferencia</span>
        {configured ? (
          <span className="text-[13px] text-ink-soft">
            {[info!.bankName, info!.clabe && `CLABE ${groupDigits(info!.clabe)}`, info!.accountHolder]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ) : (
          <span className="text-[13px] text-amber-900">
            Agrega tu CLABE para que tus alumnos puedan pagarte por transferencia desde la app.
          </span>
        )}
      </div>
      <button
        onClick={onEdit}
        className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]"
      >
        {configured ? "Editar" : "Agregar datos"}
      </button>
    </section>
  );
}

/** "12/18" under a numeric field: grey while typing, green when complete, and how many are missing. */
function DigitCounter({ value, length }: { value: string; length: number }) {
  const count = value.replace(/\D/g, "").length;
  if (count === 0) return null;
  const missing = length - count;
  return (
    <span className={`text-xs font-normal ${missing === 0 ? "text-emerald-600" : "text-ink-faint"}`}>
      {count}/{length} dígitos{missing > 0 ? ` · faltan ${missing}` : " ✓"}
    </span>
  );
}

function PaymentInfoSheet({ info, onDone }: { info?: TenantPaymentInfo; onDone: () => void }) {
  const { tenantId, tenant } = useTenant();
  const toast = useToast();
  const [draft, setDraft] = useState<TenantPaymentInfo>({
    ...EMPTY_PAYMENT_INFO,
    ...info,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: keyof TenantPaymentInfo, value: string) => setDraft((d) => ({ ...d, [key]: value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const clabe = draft.clabe.replace(/\D/g, "");
    if (clabe && clabe.length !== 18) {
      setError("La CLABE debe tener 18 dígitos.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await updateDoc(doc(db, "tenants", tenantId), {
        paymentInfo: {
          bankName: draft.bankName.trim(),
          accountHolder: draft.accountHolder.trim(),
          clabe,
          cardNumber: draft.cardNumber.replace(/\D/g, ""),
          whatsapp: draft.whatsapp.replace(/\D/g, ""),
          notes: draft.notes.trim(),
        } satisfies TenantPaymentInfo,
      });
      toast("Datos de pago guardados");
      onDone();
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
      setSubmitting(false);
    }
  }

  const hint = "text-xs font-normal text-ink-faint";

  return (
    <Modal
      title="Datos para transferencia"
      subtitle="Tus alumnos los ven al comprar un paquete"
      onClose={onDone}
      footer={<SheetFooter formId="payment-info-form" onCancel={onDone} submitting={submitting} label="Guardar" />}
    >
      <form id="payment-info-form" onSubmit={handleSubmit} className="flex flex-col gap-3.5">
        <label className={fieldLabelClass}>
          CLABE interbancaria
          <input
            inputMode="numeric"
            value={draft.clabe}
            onChange={(e) => set("clabe", e.target.value.replace(/\D/g, "").slice(0, 18))}
            placeholder="18 dígitos"
            className={`${sheetInputClass} font-mono`}
          />
          <DigitCounter value={draft.clabe} length={18} />
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className={fieldLabelClass}>
            Banco
            <input
              value={draft.bankName}
              onChange={(e) => set("bankName", e.target.value)}
              placeholder="BBVA"
              className={sheetInputClass}
            />
          </label>
          <label className={fieldLabelClass}>
            Tarjeta <span className={hint}>(opcional)</span>
            <input
              inputMode="numeric"
              value={draft.cardNumber}
              onChange={(e) => set("cardNumber", e.target.value.replace(/\D/g, "").slice(0, 16))}
              placeholder="16 dígitos"
              className={`${sheetInputClass} font-mono`}
            />
            <DigitCounter value={draft.cardNumber} length={16} />
          </label>
        </div>
        <label className={fieldLabelClass}>
          Titular de la cuenta
          <input
            value={draft.accountHolder}
            onChange={(e) => set("accountHolder", e.target.value)}
            placeholder="Nombre como aparece en el banco"
            className={sheetInputClass}
          />
        </label>
        <label className={fieldLabelClass}>
          WhatsApp para comprobantes
          <input
            inputMode="tel"
            value={draft.whatsapp}
            onChange={(e) => set("whatsapp", e.target.value)}
            placeholder={
              tenant.profile?.whatsapp ? `Si lo dejas vacío usamos ${tenant.profile.whatsapp}` : "55 1234 5678"
            }
            className={sheetInputClass}
          />
        </label>
        <label className={fieldLabelClass}>
          Indicaciones <span className={hint}>(opcional)</span>
          <textarea
            rows={3}
            value={draft.notes}
            onChange={(e) => set("notes", e.target.value)}
            placeholder="También aceptamos efectivo y tarjeta en recepción."
            className={textareaClass}
          />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>
    </Modal>
  );
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/**
 * Confirmed and rejected purchases, one month at a time (by purchase date), with the
 * month's confirmed total. Uses the existing (tenantId, status, createdAt) index.
 */
function PaymentHistory() {
  const { tenantId, tenant } = useTenant();
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [items, setItems] = useState<PurchaseIntent[] | null>(null);
  const students = useStudentsById((items ?? []).map((i) => i.studentId));

  useEffect(() => {
    setItems(null);
    const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    const historyQuery = query(
      collection(db, "purchaseIntents"),
      where("tenantId", "==", tenantId),
      where("status", "in", ["paid", "failed"]),
      where("createdAt", ">=", Timestamp.fromDate(month)),
      where("createdAt", "<", Timestamp.fromDate(next)),
      orderBy("createdAt", "desc"),
    );
    return onSnapshot(historyQuery, (snap) =>
      setItems(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as PurchaseIntentDoc),
        })),
      ),
    );
  }, [tenantId, month]);

  const now = new Date();
  const isCurrentMonth = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const paid = (items ?? []).filter((i) => i.status === "paid");
  const paidTotal = paid.reduce((sum, i) => sum + i.price, 0);
  const shift = (delta: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  const navButton =
    "flex h-10 w-10 items-center justify-center rounded-xl border border-ink/[0.12] bg-white text-ink hover:bg-[#F7F6F3] disabled:opacity-40";

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button onClick={() => shift(-1)} aria-label="Mes anterior" className={navButton}>
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
          <span className="min-w-[150px] px-2 text-center text-sm font-semibold capitalize text-ink">
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </span>
          <button onClick={() => shift(1)} disabled={isCurrentMonth} aria-label="Mes siguiente" className={navButton}>
            <ChevronRight className="h-[18px] w-[18px]" strokeWidth={2} />
          </button>
        </div>
        <div className="text-right">
          <p className="font-display text-[26px] font-semibold leading-none text-ink">{formatMoney(paidTotal)}</p>
          <p className="mt-1 text-xs text-ink-soft">
            {paid.length} {paid.length === 1 ? "pago confirmado" : "pagos confirmados"}
          </p>
        </div>
      </div>

      {items === null ? (
        <p className="py-6 text-center text-sm text-ink-faint">Cargando…</p>
      ) : items.length === 0 ? (
        <p className="rounded-[20px] border-[1.5px] border-dashed border-ink/15 p-7 text-center text-sm text-ink-soft">
          Sin pagos resueltos en {MONTHS[month.getMonth()]}.
        </p>
      ) : (
        <div className="overflow-hidden rounded-[20px] border border-ink/[0.08] bg-white">
          {items.map((intent) => {
            const student = students[intent.studentId];
            const outcome = intent.status === "paid" ? "paid" : "failed";
            const link = paymentNoticeLink(tenant.slug, {
              intent,
              student,
              outcome,
            });
            const when = (intent.resolvedAt ?? intent.createdAt).toDate();
            return (
              <div
                key={intent.id}
                className="flex flex-wrap items-center gap-3 border-b border-ink/[0.06] px-4 py-3.5 last:border-b-0"
              >
                <div className="min-w-0 flex-[1_1_200px]">
                  <p className="truncate text-sm font-semibold text-ink">{nameOf(student)}</p>
                  <p className="text-xs text-ink-soft">
                    {intent.packageName} ·{" "}
                    {when.toLocaleDateString("es-MX", {
                      day: "numeric",
                      month: "short",
                    })}{" "}
                    · <span className="font-mono">{folioFor(intent.id)}</span>
                  </p>
                </div>
                <ReceiptThumb intent={intent} />
                {outcome === "paid" && (
                  <span className="text-[13px]">
                    <PaymentMethodEditor
                      method={intent.paymentMethod}
                      saleId={intent.saleId}
                      purchaseIntentId={intent.id}
                      subtitle={`${nameOf(student)} · ${intent.packageName}`}
                    />
                  </span>
                )}
                <span
                  className={`w-24 text-right text-sm font-bold ${
                    outcome === "paid" ? "text-ink" : "text-[#B42318] line-through decoration-1"
                  }`}
                >
                  {formatMoney(intent.price)}
                </span>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    outcome === "paid" ? "bg-brand-50 text-brand-800" : "bg-[#FDF3F2] text-[#B42318]"
                  }`}
                >
                  {outcome === "paid" ? "Confirmado" : "Rechazado"}
                </span>
                {link && (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Avisar por WhatsApp"
                    aria-label="Avisar por WhatsApp"
                    className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#25D366] text-white hover:brightness-95"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
