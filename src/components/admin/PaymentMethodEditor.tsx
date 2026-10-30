"use client";

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";

import { functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { PAYMENT_METHOD_LABELS, formatMoney } from "@/lib/admin/data";
import { methodEarnsRewards } from "@/lib/rewards";
import type { PaymentMethod } from "@/lib/types/firestore";
import { Modal } from "@/components/ui/Modal";
import { chipClass, sheetInputClass } from "@/components/ui/FormField";
import { SheetFooter } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";

const PAID: PaymentMethod[] = ["cash", "transfer", "card"];

/** What a card → cash/transfer correction gives the package (functions/src/sales/editSale.ts). */
interface RetroPreview {
  listPrice: number;
  currentAmount: number;
  flowDiscount: number;
  suggestedAmount: number;
  clubCycle: number | null;
  clubCycles: number;
  bonusCredits: number;
}

type Payload = { saleId?: string; purchaseIntentId?: string; method: PaymentMethod; amount?: number; dryRun?: boolean };
const updatePaymentMethod = (payload: Payload) =>
  httpsCallable<Payload, { changed: boolean; preview: RetroPreview | null }>(functions, "updatePaymentMethod")(payload);

/**
 * The payment method of a finished sale, with a pencil to correct it (functions/src/sales/
 * editSale.ts). Courtesies aren't editable: switching them to paid would change the amount.
 */
export function PaymentMethodEditor({
  method,
  saleId,
  purchaseIntentId,
  subtitle,
}: {
  method: PaymentMethod | null | undefined;
  saleId?: string | null;
  purchaseIntentId?: string | null;
  /** Who/what, for the sheet header ("Ana López · Pack 8"). */
  subtitle: string;
}) {
  const [open, setOpen] = useState(false);
  const label = method ? PAYMENT_METHOD_LABELS[method] : "Sin registrar";

  if (method === "courtesy" || (!saleId && !purchaseIntentId)) {
    return <span className="text-ink-soft">{label}</span>;
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Cambiar forma de pago"
        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-1.5 text-ink-soft hover:bg-[#F3F2EE] hover:text-ink"
      >
        {label}
        <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        <span className="sr-only">Cambiar forma de pago</span>
      </button>
      {open && (
        <MethodSheet
          current={method ?? null}
          saleId={saleId ?? undefined}
          purchaseIntentId={purchaseIntentId ?? undefined}
          subtitle={subtitle}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function MethodSheet({
  current,
  saleId,
  purchaseIntentId,
  subtitle,
  onClose,
}: {
  current: PaymentMethod | null;
  saleId?: string;
  purchaseIntentId?: string;
  subtitle: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [method, setMethod] = useState<PaymentMethod | null>(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RetroPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [amount, setAmount] = useState("");

  // Going from card to cash/transfer: ask the server what the package earns retroactively.
  const joins = !!method && !methodEarnsRewards(current) && methodEarnsRewards(method) && !!saleId;
  useEffect(() => {
    setPreview(null);
    if (!joins || !method) return;
    let cancelled = false;
    setLoadingPreview(true);
    updatePaymentMethod({ saleId, purchaseIntentId, method, dryRun: true })
      .then(({ data }) => {
        if (cancelled) return;
        setPreview(data.preview);
        if (data.preview) setAmount(String(data.preview.flowDiscount ? data.preview.suggestedAmount : data.preview.currentAmount));
      })
      .catch(() => !cancelled && setPreview(null))
      .finally(() => !cancelled && setLoadingPreview(false));
    return () => {
      cancelled = true;
    };
  }, [joins, method, saleId, purchaseIntentId]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!method) return;
    setSaving(true);
    setError(null);
    try {
      await updatePaymentMethod({
        saleId,
        purchaseIntentId,
        method,
        ...(preview && amount !== "" ? { amount: Number(amount) } : {}),
      });
      toast(`Forma de pago: ${PAYMENT_METHOD_LABELS[method]}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo guardar.");
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Forma de pago"
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <SheetFooter
          formId="payment-method"
          onCancel={onClose}
          submitting={saving}
          label="Guardar"
          disabled={!method || method === current || loadingPreview}
        />
      }
    >
      <form id="payment-method" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {PAID.map((m) => (
            <button key={m} type="button" onClick={() => setMethod(m)} className={chipClass(method === m)}>
              {PAYMENT_METHOD_LABELS[m]}
            </button>
          ))}
        </div>
        {joins && loadingPreview && <p className="text-[13px] text-ink-faint">Revisando recompensas…</p>}
        {preview ? (
          <RetroSummary preview={preview} amount={amount} onAmount={setAmount} />
        ) : (
          <p className="text-[13px] text-ink-soft">
            {method === "card" && methodEarnsRewards(current)
              ? "Con tarjeta este paquete deja de contar para recompensas. El monto y los créditos quedan igual."
              : "Solo cambia cómo se pagó; el monto y los créditos quedan igual."}{" "}
            Finanzas se actualiza al momento y el cambio queda registrado.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-[#B42318]">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function RetroSummary({
  preview,
  amount,
  onAmount,
}: {
  preview: RetroPreview;
  amount: string;
  onAmount: (next: string) => void;
}) {
  const gains = [
    preview.flowDiscount > 0 && `Descuento Flow de ${formatMoney(preview.flowDiscount)}`,
    preview.clubCycle !== null &&
      (preview.clubCycle === preview.clubCycles
        ? "Completa el Club: queda un premio por entregar"
        : `Club: paquete ${preview.clubCycle} de ${preview.clubCycles}`),
    preview.bonusCredits > 0 &&
      `+${preview.bonusCredits} ${preview.bonusCredits === 1 ? "clase bonus" : "clases bonus"} de Ritmo que tenía pendientes`,
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-brand-50 p-4 text-brand-800">
      <p className="text-[13px] font-semibold">
        Con este cambio el paquete cuenta para recompensas, como si se hubiera pagado así desde el inicio:
      </p>
      {gains.length ? (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px]">
          {gains.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px]">No le tocaba ninguna recompensa en esa compra, pero cuenta para el Reto Ritmo y la siguiente renovación.</p>
      )}
      {preview.flowDiscount > 0 && (
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
          ¿Cuánto se cobró?
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={amount}
            onChange={(e) => onAmount(e.target.value)}
            className={sheetInputClass}
          />
          <span className="text-xs font-normal text-ink-soft">
            Se registró {formatMoney(preview.currentAmount)}. Con el descuento serían{" "}
            {formatMoney(preview.suggestedAmount)}. Escribe lo que realmente pagó.
          </span>
        </label>
      )}
    </div>
  );
}
