"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";

import { Modal } from "@/components/ui/Modal";
import { ReceiptLink } from "@/components/ui/ReceiptLink";
import { chipClass, sheetInputClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { BillingStateBadge, PaymentStatusBadge } from "@/components/admin/SubscriptionPanel";
import { SheetFooter, Stepper, fieldLabelClass, textareaClass } from "@/components/admin/ui";
import { Section } from "@/components/superadmin/parts";
import { formatMoney } from "@/lib/admin/data";
import { deletePlatformPayment } from "@/lib/platform";
import {
  PLATFORM_METHOD_LABELS,
  approveSubscriptionPayment,
  billingState,
  describeBillingState,
  formatDayKey,
  nextPaidUntil,
  recordSubscriptionPayment,
  rejectSubscriptionPayment,
  savePlatformBillingSettings,
  saveTenantBilling,
  todayKey,
  useTenantBilling,
  useTenantPayments,
  type PlatformPayment,
} from "@/lib/billing";
import { EMPTY_PAYMENT_INFO } from "@/lib/payments";
import { PLANS, PLAN_IDS, type PlanId } from "@/lib/plans";
import type { PlatformBillingSettingsDoc, PlatformPaymentMethod, TenantBillingDoc } from "@/lib/types/firestore";

/** Removes a payment record (e.g. a test one). "Pagado hasta" stays as it is. */
export function DeletePaymentButton({ payment }: { payment: { id: string; amount: number; tenantName: string } }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function handleClick() {
    if (
      !window.confirm(
        `¿Eliminar el pago de ${formatMoney(payment.amount)} de ${payment.tenantName}? Se borra del historial y de los ingresos. La fecha de "pagado hasta" no cambia; corrígela a mano si hace falta.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await deletePlatformPayment(payment.id);
      toast("Pago eliminado");
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo eliminar");
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={busy}
      aria-label="Eliminar pago"
      title="Eliminar pago"
      className="flex h-9 w-9 items-center justify-center rounded-xl text-ink-faint hover:bg-[#FDECEA] hover:text-[#B42318] disabled:opacity-50"
    >
      <Trash2 className="h-4 w-4" strokeWidth={2} />
    </button>
  );
}

const PLAN_HINTS: Record<PlanId, string> = {
  founder: "Todo incluido por $100 al mes, precio congelado. Si no paga recibe recordatorios, pero nunca se suspende.",
  free: "Reservas y app de alumnas con hasta 25 alumnas y 1 sede. Sin recompensas, avisos al celular ni correos.",
  pro: "Todo lo esencial más recompensas, avisos y correos. Hasta 150 alumnas y 1 sede.",
  premium: "Todo incluido: alumnas y sedes ilimitadas, y la app sin la marca YouArePilates.",
};

/** What the sheets need to know about the studio they act on. */
export interface BillingTarget {
  id: string;
  name: string;
  billing: TenantBillingDoc | null;
}

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : "No se pudo guardar.");

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm font-medium text-[#B42318]">
      {children}
    </p>
  );
}

/** "Pagado hasta" date field with the studio's current date as context. */
function PaidUntilField({
  value,
  onChange,
  current,
}: {
  value: string;
  onChange: (next: string) => void;
  current: string | null | undefined;
}) {
  return (
    <label className={fieldLabelClass}>
      Queda pagado hasta
      <input type="date" value={value} onChange={(e) => onChange(e.target.value)} className={sheetInputClass} />
      <span className="text-xs font-normal text-ink-faint">
        {current
          ? `Hoy está pagado hasta el ${formatDayKey(current)}.`
          : "Este estudio aún no tiene pagos registrados."}
      </span>
    </label>
  );
}

/** Approve (extends the paid period, reactivates the studio) or reject a receipt. */
export function ReviewPaymentSheet({
  payment,
  billing,
  onClose,
}: {
  payment: PlatformPayment;
  billing: TenantBillingDoc | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(payment.amount));
  const [paidUntil, setPaidUntil] = useState(() => nextPaidUntil(billing?.paidUntil, payment.months, todayKey()));
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expected = (billing?.monthlyPrice ?? 0) * payment.months;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (rejecting) {
        await rejectSubscriptionPayment(payment.id, reason);
        toast("Comprobante rechazado. Le avisamos al estudio.");
      } else {
        await approveSubscriptionPayment(payment.id, paidUntil, Number(amount));
        toast(`Pago aprobado · ${payment.tenantName} pagado hasta ${formatDayKey(paidUntil, "short")}`);
      }
      onClose();
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Revisar comprobante"
      subtitle={payment.tenantName}
      onClose={onClose}
      footer={
        <SheetFooter
          formId="review-payment"
          onCancel={onClose}
          submitting={saving}
          label={rejecting ? "Rechazar comprobante" : "Aprobar pago"}
          disabled={rejecting ? !reason.trim() : !paidUntil || !(Number(amount) > 0)}
        />
      }
    >
      <form id="review-payment" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 rounded-2xl bg-[#FAF9F6] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[22px] font-semibold tabular-nums text-ink">{formatMoney(payment.amount)}</p>
              <p className="text-xs text-ink-soft">
                {payment.months} {payment.months === 1 ? "mes" : "meses"} · enviado por{" "}
                {payment.createdByName || "el estudio"} el{" "}
                {payment.createdAt.toDate().toLocaleString("es-MX", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </div>
            {payment.receiptPath && <ReceiptLink path={payment.receiptPath} label="Abrir comprobante" />}
          </div>
          {payment.note && <p className="text-sm text-ink">“{payment.note}”</p>}
          {expected > 0 && expected !== payment.amount && (
            <p className="text-[13px] font-medium text-[#93540B]">
              Su plan es de {formatMoney(expected)} por {payment.months} {payment.months === 1 ? "mes" : "meses"}: el
              monto no coincide.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button type="button" onClick={() => setRejecting(false)} className={chipClass(!rejecting)}>
            Aprobar
          </button>
          <button type="button" onClick={() => setRejecting(true)} className={chipClass(rejecting)}>
            Rechazar
          </button>
        </div>

        {rejecting ? (
          <label className={fieldLabelClass}>
            Motivo (lo ve el estudio)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={300}
              placeholder="Ej. El comprobante no se lee. El monto no coincide con tu plan."
              className={textareaClass}
            />
          </label>
        ) : (
          <>
            <label className={fieldLabelClass}>
              Monto recibido (MXN)
              <input
                type="number"
                inputMode="decimal"
                min={1}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={sheetInputClass}
              />
              <span className="text-xs font-normal text-ink-faint">Corrígelo si en tu banco llegó otra cantidad.</span>
            </label>
            <PaidUntilField value={paidUntil} onChange={setPaidUntil} current={billing?.paidUntil} />
            <p className="text-[13px] text-ink-soft">
              Al aprobar, el estudio vuelve a “Activo” si estaba con pago pendiente o suspendido.
            </p>
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}

/** A payment that didn't come through the app: cash, or a transfer sent by WhatsApp. */
export function RecordPaymentSheet({ tenant, onClose }: { tenant: BillingTarget; onClose: () => void }) {
  const toast = useToast();
  const price = tenant.billing?.monthlyPrice ?? 0;
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(price > 0 ? String(price) : "");
  const [amountEdited, setAmountEdited] = useState(false);
  const [method, setMethod] = useState<PlatformPaymentMethod>("transfer");
  const [paidUntil, setPaidUntil] = useState(() => nextPaidUntil(tenant.billing?.paidUntil, 1, todayKey()));
  const [dateEdited, setDateEdited] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Amount and date follow the number of months until edited by hand.
  useEffect(() => {
    if (!amountEdited && price > 0) setAmount(String(price * months));
    if (!dateEdited) setPaidUntil(nextPaidUntil(tenant.billing?.paidUntil, months, todayKey()));
  }, [months, price, amountEdited, dateEdited, tenant.billing?.paidUntil]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await recordSubscriptionPayment({
        tenantId: tenant.id,
        amount: Number(amount),
        months,
        method,
        paidUntil,
        note,
      });
      toast(`Pago registrado · ${tenant.name}`);
      onClose();
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Registrar pago"
      subtitle={tenant.name}
      onClose={onClose}
      footer={
        <SheetFooter
          formId="record-payment"
          onCancel={onClose}
          submitting={saving}
          label="Registrar pago"
          disabled={!paidUntil || !(Number(amount) > 0)}
        />
      }
    >
      <form id="record-payment" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] font-semibold text-ink">Meses que cubre</span>
          <Stepper
            value={months}
            label="meses"
            onDecrement={() => setMonths((m) => Math.max(1, m - 1))}
            onIncrement={() => setMonths((m) => Math.min(24, m + 1))}
          />
        </div>
        <label className={fieldLabelClass}>
          Monto recibido (MXN)
          <input
            type="number"
            inputMode="decimal"
            min={1}
            step="0.01"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setAmountEdited(true);
            }}
            className={sheetInputClass}
          />
        </label>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="pb-1.5 text-[13px] font-semibold text-ink">Forma de pago</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PLATFORM_METHOD_LABELS) as PlatformPaymentMethod[]).filter((key) => key !== "mercadopago").map((key) => (
              <button key={key} type="button" onClick={() => setMethod(key)} className={chipClass(method === key)}>
                {PLATFORM_METHOD_LABELS[key]}
              </button>
            ))}
          </div>
        </fieldset>
        <PaidUntilField
          value={paidUntil}
          onChange={(next) => {
            setPaidUntil(next);
            setDateEdited(true);
          }}
          current={tenant.billing?.paidUntil}
        />
        <label className={fieldLabelClass}>
          Nota (opcional)
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Ej. Me mandó el comprobante por WhatsApp"
            className={sheetInputClass}
          />
        </label>
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}

/** The studio's plan: name, monthly price and (to correct it by hand) its paid-until date. */
export function PlanSheet({ tenant, onClose }: { tenant: BillingTarget; onClose: () => void }) {
  const toast = useToast();
  const [plan, setPlan] = useState<PlanId | null>(tenant.billing?.plan ?? null);
  const [planName, setPlanName] = useState(tenant.billing?.planName ?? "Mensual");
  const [price, setPrice] = useState(tenant.billing?.monthlyPrice ? String(tenant.billing.monthlyPrice) : "");
  const [paidUntil, setPaidUntil] = useState(tenant.billing?.paidUntil ?? "");
  const billed = !plan || PLANS[plan].billed;

  function pickPlan(id: PlanId) {
    setPlan(id);
    setPlanName(PLANS[id].name);
    setPrice(String(PLANS[id].price));
  }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveTenantBilling({
        tenantId: tenant.id,
        ...(plan ? { plan } : {}),
        planName,
        monthlyPrice: billed ? Number(price) || 0 : 0,
        paidUntil: billed ? paidUntil || null : null,
      });
      toast(`Plan guardado · ${tenant.name}`);
      onClose();
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Plan del estudio"
      subtitle={tenant.name}
      onClose={onClose}
      footer={<SheetFooter formId="tenant-plan" onCancel={onClose} submitting={saving} label="Guardar plan" />}
    >
      <form id="tenant-plan" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="pb-1.5 text-[13px] font-semibold text-ink">Plan</legend>
          <div className="grid grid-cols-2 gap-2">
            {PLAN_IDS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => pickPlan(id)}
                aria-pressed={plan === id}
                className={`flex flex-col items-start rounded-[14px] px-3 py-2.5 text-left ${
                  plan === id
                    ? "border-[1.5px] border-brand-700 bg-brand-50 text-brand-800"
                    : "border border-ink/[0.12] bg-white text-ink"
                }`}
              >
                <span className="text-sm font-semibold">{PLANS[id].name}</span>
                <span className="text-xs opacity-75">
                  {PLANS[id].billed ? `${formatMoney(PLANS[id].price)} / mes` : "Sin costo"}
                </span>
              </button>
            ))}
          </div>
          <span className="text-xs text-ink-faint">
            {plan
              ? PLAN_HINTS[plan]
              : "Sin plan asignado: el estudio tiene todo incluido (estudios creados antes de los planes)."}
          </span>
        </fieldset>
        {billed && (
          <>
            <label className={fieldLabelClass}>
              Nombre del plan
              <input
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                maxLength={60}
                placeholder="Mensual"
                className={sheetInputClass}
              />
            </label>
            <label className={fieldLabelClass}>
              Mensualidad (MXN)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step="1"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0"
                className={sheetInputClass}
              />
              <span className="text-xs font-normal text-ink-faint">Lo que el estudio ve como monto a transferir.</span>
            </label>
            <label className={fieldLabelClass}>
              Pagado hasta
              <input
                type="date"
                value={paidUntil}
                onChange={(e) => setPaidUntil(e.target.value)}
                className={sheetInputClass}
              />
              <span className="text-xs font-normal text-ink-faint">
                Úsalo para fijar la primera fecha de cobro o corregirla. Cada pago aprobado la recorre solo. Vacío = sin
                fecha de cobro.
              </span>
            </label>
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}

/** The account studios transfer to (shown in every studio's Admin → Suscripción). */
export function BankSettingsSheet({
  settings,
  onClose,
}: {
  settings: PlatformBillingSettingsDoc | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<PlatformBillingSettingsDoc>({
    ...EMPTY_PAYMENT_INFO,
    ...(settings ?? {}),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof PlatformBillingSettingsDoc, value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const clabe = draft.clabe.replace(/\D/g, "");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (clabe && clabe.length !== 18) return setError("La CLABE debe tener 18 dígitos.");
    setSaving(true);
    setError(null);
    try {
      await savePlatformBillingSettings({
        ...draft,
        bankName: draft.bankName.trim(),
        accountHolder: draft.accountHolder.trim(),
        clabe,
        cardNumber: draft.cardNumber.replace(/\D/g, ""),
        notes: draft.notes.trim(),
      });
      toast("Datos de transferencia guardados");
      onClose();
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Datos de transferencia"
      subtitle="Donde los estudios pagan su suscripción"
      onClose={onClose}
      footer={<SheetFooter formId="bank-settings" onCancel={onClose} submitting={saving} label="Guardar datos" />}
    >
      <form id="bank-settings" onSubmit={handleSubmit} className="flex flex-col gap-4">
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
          Titular
          <input
            value={draft.accountHolder}
            onChange={(e) => set("accountHolder", e.target.value)}
            placeholder="Nombre como aparece en el banco"
            className={sheetInputClass}
          />
        </label>
        <label className={fieldLabelClass}>
          CLABE (18 dígitos)
          <input
            value={draft.clabe}
            onChange={(e) => set("clabe", e.target.value)}
            inputMode="numeric"
            maxLength={22}
            className={`${sheetInputClass} tabular-nums`}
          />
          {clabe.length > 0 && (
            <span className={`text-xs font-normal ${clabe.length === 18 ? "text-brand-700" : "text-ink-faint"}`}>
              {clabe.length}/18 dígitos
            </span>
          )}
        </label>
        <label className={fieldLabelClass}>
          Número de tarjeta (opcional)
          <input
            value={draft.cardNumber}
            onChange={(e) => set("cardNumber", e.target.value)}
            inputMode="numeric"
            maxLength={22}
            className={`${sheetInputClass} tabular-nums`}
          />
        </label>
        <label className={fieldLabelClass}>
          WhatsApp para cambios de plan (opcional)
          <input
            value={draft.whatsapp}
            onChange={(e) => set("whatsapp", e.target.value)}
            inputMode="tel"
            placeholder="55 1234 5678"
            className={sheetInputClass}
          />
          <span className="text-xs font-normal text-ink-faint">
            Los estudios lo usan desde Suscripción → Planes para pedirte un cambio.
          </span>
        </label>
        <label className={fieldLabelClass}>
          Indicaciones (opcional)
          <textarea
            value={draft.notes}
            onChange={(e) => set("notes", e.target.value)}
            rows={3}
            maxLength={300}
            placeholder="Ej. Pon el nombre de tu estudio en el concepto."
            className={textareaClass}
          />
        </label>
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}

const outlineButton =
  "flex h-10 items-center rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3]";

/** Subscription block on a studio's page: plan, paid-until, actions and its payments. */
export function TenantBillingSection({ tenantId, name }: { tenantId: string; name: string }) {
  const { billing, loaded } = useTenantBilling(tenantId);
  const { payments } = useTenantPayments(tenantId);
  const [sheet, setSheet] = useState<"plan" | "record" | null>(null);
  const [reviewing, setReviewing] = useState<PlatformPayment | null>(null);
  const { state, days } = billingState(billing?.paidUntil, todayKey());
  const target: BillingTarget = { id: tenantId, name, billing };

  return (
    <Section title="Suscripción" subtitle="Lo que este estudio paga a YouArePilates">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div>
          <p className="text-xs text-ink-faint">
            Plan {billing?.plan ? PLANS[billing.plan].name : (billing?.planName ?? "sin asignar (todo incluido)")}
          </p>
          <p className="text-[17px] font-semibold tabular-nums text-ink">
            {billing?.plan && !PLANS[billing.plan].billed
              ? "Sin costo"
              : billing?.monthlyPrice
                ? `${formatMoney(billing.monthlyPrice)} / mes`
                : "Sin mensualidad"}
          </p>
        </div>
        <div>
          <p className="text-xs text-ink-faint">Pagado hasta</p>
          <p className="text-[17px] font-semibold text-ink">{formatDayKey(billing?.paidUntil, "short")}</p>
        </div>
        {loaded && (
          <div className="flex flex-col items-start gap-1">
            <BillingStateBadge state={state} />
            {state !== "none" && <span className="text-xs text-ink-soft">{describeBillingState(state, days)}</span>}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setSheet("plan")} className={outlineButton}>
          Editar plan
        </button>
        <button onClick={() => setSheet("record")} className={outlineButton}>
          Registrar pago
        </button>
      </div>
      {payments.length > 0 && (
        <ul className="flex flex-col divide-y divide-ink/[0.06] border-t border-ink/[0.06] pt-3">
          {payments.slice(0, 8).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold tabular-nums text-ink">{formatMoney(p.amount)}</span>
                  <PaymentStatusBadge status={p.status} />
                </span>
                <span className="block text-xs text-ink-faint">
                  {p.createdAt.toDate().toLocaleDateString("es-MX", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}{" "}
                  · {PLATFORM_METHOD_LABELS[p.method]} · {p.months} {p.months === 1 ? "mes" : "meses"}
                  {p.rejectReason ? ` · ${p.rejectReason}` : ""}
                </span>
              </span>
              {p.status === "pending" ? (
                <button
                  onClick={() => setReviewing(p)}
                  className="h-9 rounded-xl bg-ink px-3 text-sm font-semibold text-white"
                >
                  Revisar
                </button>
              ) : (
                p.receiptPath && <ReceiptLink path={p.receiptPath} />
              )}
              <DeletePaymentButton payment={p} />
            </li>
          ))}
        </ul>
      )}
      {sheet === "plan" && <PlanSheet tenant={target} onClose={() => setSheet(null)} />}
      {sheet === "record" && <RecordPaymentSheet tenant={target} onClose={() => setSheet(null)} />}
      {reviewing && <ReviewPaymentSheet payment={reviewing} billing={billing} onClose={() => setReviewing(null)} />}
    </Section>
  );
}
