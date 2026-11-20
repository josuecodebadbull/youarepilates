"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, CircleAlert, CircleCheck, Clock, Copy, CreditCard, Upload, X, type LucideIcon } from "lucide-react";

import {
  BILLING_STATE_LABELS,
  PAYMENT_STATUS_LABELS,
  cancelCardSubscription,
  startCardSubscription,
  PLATFORM_METHOD_LABELS,
  billingState,
  describeBillingState,
  formatDayKey,
  submitSubscriptionPayment,
  todayKey,
  usePlatformBillingSettings,
  useTenantBilling,
  useTenantPayments,
  type BillingState,
  type PlatformPayment,
} from "@/lib/billing";
import { formatMoney } from "@/lib/admin/data";
import { groupDigits, whatsappLink } from "@/lib/payments";
import { FEATURE_LABELS, PLANS, type PlanDef, type PlanId } from "@/lib/plans";
import type { PlatformPaymentStatus, TenantBillingDoc } from "@/lib/types/firestore";
import { auth } from "@/lib/firebase/client";
import { ReceiptLink } from "@/components/ui/ReceiptLink";
import { sheetInputClass } from "@/components/ui/FormField";
import { Stepper, cardClass, fieldLabelClass } from "@/components/admin/ui";

const STATE_STYLE: Record<BillingState, { className: string; icon: LucideIcon }> = {
  none: { className: "bg-[#F3F2EE] text-ink", icon: Clock },
  ok: { className: "bg-brand-50 text-brand-800", icon: CircleCheck },
  due_soon: { className: "bg-[#FEF3E2] text-[#93540B]", icon: Clock },
  overdue: { className: "bg-[#FDECEA] text-[#B42318]", icon: CircleAlert },
};

const PAYMENT_STYLE: Record<PlatformPaymentStatus, string> = {
  pending: "bg-[#FEF3E2] text-[#93540B]",
  approved: "bg-brand-50 text-brand-800",
  rejected: "bg-[#FDECEA] text-[#B42318]",
};

/** Icon + label, so the state never depends on color alone. */
export function BillingStateBadge({ state }: { state: BillingState }) {
  const { className, icon: Icon } = STATE_STYLE[state];
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${className}`}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={2.2} />
      {BILLING_STATE_LABELS[state]}
    </span>
  );
}

export function PaymentStatusBadge({ status }: { status: PlatformPaymentStatus }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${PAYMENT_STYLE[status]}`}>
      {PAYMENT_STATUS_LABELS[status]}
    </span>
  );
}

/**
 * The owner's side of the subscription: what she pays, until when it's covered, where to
 * transfer, and the form to upload the receipt. Also shown on the "estudio suspendido"
 * screen, so it can't rely on the admin shell's providers.
 */
export function SubscriptionPanel({ tenantId, tenantName }: { tenantId: string; tenantName: string }) {
  const { billing, loaded } = useTenantBilling(tenantId);
  const { payments } = useTenantPayments(tenantId);
  const { settings, loaded: settingsLoaded } = usePlatformBillingSettings();

  const { state, days } = billingState(billing?.paidUntil, todayKey());
  const pending = payments.filter((p) => p.status === "pending");
  // Gratis pays no fee: no due date, no transfer steps.
  const planId = billing?.plan ?? null;
  const planDef = planId ? PLANS[planId] : null;
  // The studio's own price (set by the platform team); else the plan's list price.
  const price = billing?.monthlyPrice || planDef?.price || 0;
  const billed = !planDef || planDef.billed;
  // Card charge active: Mercado Pago pays every month, so the transfer steps go away.
  const autoCharge = billing?.mp?.status === "authorized";

  return (
    <div className="flex flex-col gap-4">
      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-soft">Plan {planDef?.name ?? (billing?.planName || "Mensual")}</span>
            <span className="text-[28px] font-semibold leading-none tracking-[-0.02em] text-ink">
              {!billed ? "Sin costo" : price > 0 ? formatMoney(price) : "Por definir"}
              {billed && price > 0 && <span className="text-sm font-medium text-ink-soft"> / mes</span>}
            </span>
          </div>
          {loaded && billed && <BillingStateBadge state={state} />}
        </div>
        {planId === "founder" && (
          <p className="text-sm text-ink-soft">
            Eres estudio fundador: tienes todas las funciones incluidas por {formatMoney(price)} al mes, y ese precio se
            queda congelado mientras sigas con nosotros. ¡Gracias por creer en LIBRE desde el inicio! 💜
          </p>
        )}
        {billed && (
          <div className="flex flex-col gap-0.5 border-t border-ink/[0.06] pt-4">
            <span className="text-[13px] text-ink-soft">Pagado hasta</span>
            <span className="text-[17px] font-semibold text-ink">
              {billing?.paidUntil ? formatDayKey(billing.paidUntil) : "Sin pagos registrados"}
            </span>
            {loaded && state !== "none" && (
              <span className={`text-[13px] ${state === "overdue" ? "font-semibold text-[#B42318]" : "text-ink-soft"}`}>
                {describeBillingState(state, days)}
              </span>
            )}
          </div>
        )}
        {pending.length > 0 && (
          <p className="flex items-start gap-2 rounded-2xl bg-[#FEF3E2] px-4 py-3 text-sm text-[#93540B]">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              <strong>Tu comprobante está en revisión.</strong> Te avisamos en cuanto lo validemos; no necesitas subirlo
              otra vez.
            </span>
          </p>
        )}
      </section>

      {billed && price > 0 && <CardPayment billing={billing} price={price} />}

      {billed && price > 0 && !autoCharge && (
        <p className="px-1 pt-1 text-[13px] font-semibold text-ink-soft">¿Prefieres pagar por transferencia?</p>
      )}

      {billed && !autoCharge && (
        <section className={`${cardClass} flex flex-col gap-3 p-5`}>
          <div>
            <h2 className="text-[15px] font-bold text-ink">1. Transfiere tu mensualidad</h2>
            <p className="mt-0.5 text-[13px] text-ink-soft">
              Desde la app de tu banco, a esta cuenta de YouArePilates.
            </p>
          </div>
          {!settingsLoaded ? (
            <div className="h-24 animate-pulse rounded-2xl bg-[#F3F2EE]" />
          ) : settings && (settings.clabe || settings.cardNumber) ? (
            <dl className="flex flex-col divide-y divide-ink/[0.06] rounded-2xl bg-[#FAF9F6] px-4">
              {settings.bankName && <BankRow label="Banco" value={settings.bankName} />}
              {settings.accountHolder && <BankRow label="Titular" value={settings.accountHolder} />}
              {settings.clabe && <BankRow label="CLABE" value={groupDigits(settings.clabe)} copy={settings.clabe} />}
              {settings.cardNumber && (
                <BankRow label="Tarjeta" value={groupDigits(settings.cardNumber)} copy={settings.cardNumber} />
              )}
              <BankRow label="Concepto" value={tenantName} copy={tenantName} />
              {price > 0 && <BankRow label="Monto" value={formatMoney(price)} />}
            </dl>
          ) : (
            <p className="rounded-2xl bg-[#FEF7E6] px-4 py-3 text-sm text-amber-900">
              Aún no publicamos los datos de pago. Escríbenos y te los compartimos.
            </p>
          )}
          {settings?.notes && <p className="text-[13px] text-ink-soft">{settings.notes}</p>}
        </section>
      )}

      {billed && !autoCharge && <UploadForm tenantId={tenantId} monthlyPrice={price} />}

      {planId !== "founder" && (
        <PlansComparison current={planId} tenantName={tenantName} whatsapp={settings?.whatsapp ?? ""} />
      )}

      {(billed || payments.length > 0) && (
        <section className={`${cardClass} flex flex-col gap-3 p-5`}>
          <h2 className="text-[15px] font-bold text-ink">Historial de pagos</h2>
          {payments.length === 0 ? (
            <p className="text-sm text-ink-faint">Aquí verás tus pagos y su estado.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-ink/[0.06]">
              {payments.map((p) => (
                <PaymentRow key={p.id} payment={p} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Monthly charge to a card through Mercado Pago: start it (goes to Mercado Pago's
 * checkout), see it active, or cancel it. The webhook keeps `billing.mp` up to date.
 */
function CardPayment({ billing, price }: { billing: TenantBillingDoc | null; price: number }) {
  const mp = billing?.mp ?? null;
  const [email, setEmail] = useState(mp?.payerEmail ?? auth.currentUser?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returned, setReturned] = useState(false);

  useEffect(() => {
    setReturned(new URLSearchParams(window.location.search).get("mp") === "retorno");
  }, []);

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      window.location.href = await startCardSubscription(email.trim());
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo abrir Mercado Pago. Intenta de nuevo.");
      setBusy(false);
    }
  }

  async function cancel() {
    if (!window.confirm("¿Cancelar el cobro automático con tarjeta? Lo que ya pagaste sigue vigente.")) return;
    setBusy(true);
    setError(null);
    try {
      await cancelCardSubscription();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo cancelar. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  if (mp?.status === "authorized") {
    return (
      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <CreditCard className="h-5 w-5" strokeWidth={2} />
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-ink">Cobro automático con tarjeta activo</h2>
            <p className="mt-0.5 text-[13px] text-ink-soft">
              Mercado Pago cobra {formatMoney(mp.amount || price)} cada mes a tu tarjeta
              {mp.payerEmail ? ` (cuenta ${mp.payerEmail})` : ""}. Ya no necesitas subir comprobantes.
            </p>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-[#B42318]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void cancel()}
          disabled={busy}
          className="self-start text-[13px] font-semibold text-ink-soft underline underline-offset-2 hover:text-ink disabled:opacity-50"
        >
          Cancelar cobro con tarjeta
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={start} className={`${cardClass} flex flex-col gap-4 p-5`}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
          <CreditCard className="h-5 w-5" strokeWidth={2} />
        </span>
        <div>
          <h2 className="text-[15px] font-bold text-ink">Paga con tarjeta</h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            {formatMoney(price)} al mes, cobrados solos con Mercado Pago (crédito o débito). Sin comprobantes y lo
            cancelas cuando quieras.
          </p>
        </div>
      </div>
      {returned && mp?.status !== "authorized" && (
        <p role="status" className="flex items-start gap-2 rounded-2xl bg-[#FEF3E2] px-4 py-3 text-sm text-[#93540B]">
          <Clock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
          <span>
            Estamos confirmando tu pago con Mercado Pago. Esta página se actualiza sola en cuanto llegue; puede tardar
            un par de minutos.
          </span>
        </p>
      )}
      {mp?.status === "paused" && (
        <p className="text-sm text-[#93540B]">Tu cobro con tarjeta está pausado. Actívalo de nuevo para seguir.</p>
      )}
      <label className={fieldLabelClass}>
        Correo de tu cuenta de Mercado Pago
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="tu@correo.com"
          className={sheetInputClass}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm font-medium text-[#B42318]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="flex h-[50px] items-center justify-center gap-2 rounded-[14px] bg-[#009EE3] text-[15px] font-semibold text-white hover:bg-[#0089C6] disabled:opacity-50"
      >
        <CreditCard className="h-[18px] w-[18px]" strokeWidth={2} />
        {busy ? "Abriendo Mercado Pago…" : "Pagar con tarjeta"}
      </button>
    </form>
  );
}

const COMPARE: { label: string; value: (plan: PlanDef) => string | boolean }[] = [
  {
    label: "Reservas, horarios, paquetes y app de alumnas",
    value: () => true,
  },
  { label: "Pagos con comprobante y Finanzas", value: () => true },
  {
    label: "Alumnas",
    value: (p) => (p.students === null ? "Ilimitadas" : `Hasta ${p.students}`),
  },
  {
    label: "Sedes",
    value: (p) => (p.branches === null ? "Varias" : String(p.branches)),
  },
  { label: FEATURE_LABELS.rewards, value: (p) => p.features.rewards },
  {
    label: FEATURE_LABELS.notifications,
    value: (p) => p.features.notifications,
  },
  { label: FEATURE_LABELS.studioEmail, value: (p) => p.features.studioEmail },
  { label: FEATURE_LABELS.noBadge, value: (p) => p.features.noBadge },
  { label: FEATURE_LABELS.aggregators, value: (p) => p.features.aggregators },
];

/** Gratis / Pro / Premium side by side, with a way to ask for a change. */
function PlansComparison({
  current,
  tenantName,
  whatsapp,
}: {
  current: PlanId | null;
  tenantName: string;
  whatsapp: string;
}) {
  const shown: PlanId[] = ["free", "pro", "premium"];
  const contact = (plan: PlanId) =>
    whatsapp
      ? whatsappLink(
          whatsapp,
          `Hola, soy de ${tenantName}. Quiero cambiarme al plan ${PLANS[plan].name} de YouArePilates.`,
        )
      : null;
  return (
    <section className={`${cardClass} flex flex-col gap-4 p-5`}>
      <div>
        <h2 className="text-[15px] font-bold text-ink">Planes</h2>
        <p className="mt-0.5 text-[13px] text-ink-soft">Precios mensuales con IVA incluido. Cambia cuando quieras.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {shown.map((id) => {
          const plan = PLANS[id];
          const isCurrent = current === id;
          const link = contact(id);
          return (
            <div
              key={id}
              className={`flex flex-col gap-3 rounded-2xl border p-4 ${
                isCurrent ? "border-brand-700 bg-brand-50" : "border-ink/[0.1] bg-white"
              }`}
            >
              <div>
                <p className="text-sm font-bold text-ink">{plan.name}</p>
                <p className="text-[22px] font-semibold text-ink">
                  {plan.price === 0 ? "$0" : formatMoney(plan.price)}
                  <span className="text-xs font-medium text-ink-soft"> / mes</span>
                </p>
              </div>
              <ul className="flex flex-col gap-1.5 text-[13px]">
                {COMPARE.map(({ label, value }) => {
                  const v = value(plan);
                  return (
                    <li key={label} className={`flex items-start gap-2 ${v === false ? "text-ink-faint" : "text-ink"}`}>
                      {v === false ? (
                        <X className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.4} aria-label="No incluye" />
                      ) : (
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-700"
                          strokeWidth={2.4}
                          aria-label="Incluye"
                        />
                      )}
                      <span>{typeof v === "string" ? `${label}: ${v}` : label}</span>
                    </li>
                  );
                })}
              </ul>
              {isCurrent ? (
                <span className="mt-auto rounded-xl bg-white/70 py-2 text-center text-sm font-semibold text-brand-800">
                  Tu plan actual
                </span>
              ) : link ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-auto flex h-10 items-center justify-center rounded-xl bg-ink text-sm font-semibold text-white hover:bg-black"
                >
                  Quiero {plan.name}
                </a>
              ) : (
                <span className="mt-auto text-center text-xs text-ink-faint">Escríbenos para cambiarte</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function BankRow({ label, value, copy }: { label: string; value: string; copy?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(copy!);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (older browser / in-app webview): the value is on screen to copy by hand.
    }
  }

  return (
    <div className="flex min-h-[52px] items-center gap-3 py-2">
      <dt className="w-[76px] shrink-0 text-[13px] text-ink-soft">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-[15px] font-semibold tabular-nums text-ink">{value}</dd>
      {copy && (
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={`Copiar ${label}`}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-ink/[0.12] bg-white px-3 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]"
        >
          {copied ? <Check className="h-4 w-4 text-brand-700" strokeWidth={2.4} /> : <Copy className="h-4 w-4" />}
          {copied ? "Copiado" : "Copiar"}
        </button>
      )}
    </div>
  );
}

function UploadForm({ tenantId, monthlyPrice }: { tenantId: string; monthlyPrice: number }) {
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState("");
  const [amountEdited, setAmountEdited] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // The amount follows plan × months until the owner types her own.
  useEffect(() => {
    if (!amountEdited && monthlyPrice > 0) setAmount(String(monthlyPrice * months));
  }, [monthlyPrice, months, amountEdited]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = Number(amount);
    if (!file) return setError("Elige la foto o el PDF de tu comprobante.");
    if (!Number.isFinite(value) || value <= 0) return setError("Escribe el monto que transferiste.");
    if (file.size > 10 * 1024 * 1024) return setError("El archivo pesa más de 10 MB. Sube una captura más ligera.");
    setSending(true);
    setError(null);
    try {
      await submitSubscriptionPayment({
        tenantId,
        file,
        amount: value,
        months,
        note,
      });
      setSent(true);
      setFile(null);
      setNote("");
      setMonths(1);
      setAmountEdited(false);
      if (fileInput.current) fileInput.current.value = "";
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "No se pudo enviar. Intenta de nuevo.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={`${cardClass} flex flex-col gap-4 p-5`}>
      <div>
        <h2 className="text-[15px] font-bold text-ink">2. Sube tu comprobante</h2>
        <p className="mt-0.5 text-[13px] text-ink-soft">
          Lo revisamos y tu suscripción se actualiza. Normalmente el mismo día.
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold text-ink">Meses que pagas</span>
        <Stepper
          value={months}
          label="meses"
          onDecrement={() => setMonths((m) => Math.max(1, m - 1))}
          onIncrement={() => setMonths((m) => Math.min(12, m + 1))}
        />
      </div>
      <label className={fieldLabelClass}>
        Monto transferido (MXN)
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
          placeholder="0"
          className={sheetInputClass}
        />
      </label>
      <label className={fieldLabelClass}>
        Comprobante (foto o PDF)
        <input
          ref={fileInput}
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setSent(false);
          }}
          className="w-full min-w-0 rounded-xl border border-dashed border-ink/[0.2] bg-[#FAF9F6] p-3 text-sm font-medium text-ink-soft file:mr-3 file:h-10 file:rounded-[10px] file:border-0 file:bg-ink file:px-3.5 file:text-sm file:font-semibold file:text-white"
        />
      </label>
      <label className={fieldLabelClass}>
        Nota (opcional)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          placeholder="Ej. Pago de octubre y noviembre"
          className={sheetInputClass}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm font-medium text-[#B42318]">
          {error}
        </p>
      )}
      {sent && !error && (
        <p role="status" className="flex items-center gap-2 text-sm font-medium text-brand-800">
          <CircleCheck className="h-4 w-4" strokeWidth={2.2} /> Comprobante enviado. Te avisamos cuando esté validado.
        </p>
      )}
      <button
        type="submit"
        disabled={sending}
        className="flex h-[50px] items-center justify-center gap-2 rounded-[14px] bg-ink text-[15px] font-semibold text-white hover:bg-black disabled:opacity-50"
      >
        <Upload className="h-[18px] w-[18px]" strokeWidth={2} />
        {sending ? "Enviando…" : "Enviar comprobante"}
      </button>
    </form>
  );
}

function PaymentRow({ payment }: { payment: PlatformPayment }) {
  const date = payment.createdAt.toDate().toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold tabular-nums text-ink">{formatMoney(payment.amount)}</span>
          <PaymentStatusBadge status={payment.status} />
        </span>
        <span className="text-xs text-ink-faint">
          {date} · {PLATFORM_METHOD_LABELS[payment.method]} · {payment.months} {payment.months === 1 ? "mes" : "meses"}
          {payment.status === "approved" && payment.paidUntil && (
            <> · pagado hasta {formatDayKey(payment.paidUntil, "short")}</>
          )}
        </span>
        {payment.status === "rejected" && payment.rejectReason && (
          <span className="text-[13px] text-[#B42318]">Motivo: {payment.rejectReason}</span>
        )}
      </div>
      {payment.receiptPath && <ReceiptLink path={payment.receiptPath} />}
    </li>
  );
}
