"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, ExternalLink, LogIn, Search, ShieldAlert, Trash2 } from "lucide-react";

import { ColumnChart, StatTile } from "@/components/admin/finance/Charts";
import { SheetFooter, cardClass, fieldLabelClass, textareaClass } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";
import { Modal } from "@/components/ui/Modal";
import { TenantBillingSection } from "@/components/superadmin/billing";
import { AuditList, LoadError, Section, StatusBadge, TenantAvatar } from "@/components/superadmin/parts";
import { formatMoney, initials } from "@/lib/admin/data";
import {
  ROLE_LABELS,
  STATUS_HINTS,
  STATUS_LABELS,
  countTick,
  dayLabel,
  delta,
  deleteTenant,
  enterTenant,
  formatAgo,
  formatCount,
  formatDate,
  monthLabel,
  setTenantStatus,
  useTenantDetail,
  type PlatformPerson,
  type TenantDetail,
} from "@/lib/platform";
import type { SubscriptionStatus } from "@/lib/types/firestore";
import { PLANS } from "@/lib/plans";

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function PlatformTenantPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const router = useRouter();
  const toast = useToast();
  const { data, error, loading, reload } = useTenantDetail(tenantId);
  const [editingStatus, setEditingStatus] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [entering, setEntering] = useState(false);

  async function handleEnter() {
    setEntering(true);
    try {
      await enterTenant(tenantId);
      router.push("/admin");
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo entrar al estudio");
      setEntering(false);
    }
  }

  const back = (
    <Link
      href="/superadmin/estudios"
      className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
    >
      <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Estudios
    </Link>
  );

  if (error && !data) {
    return (
      <>
        {back}
        <LoadError message={error} onRetry={() => void reload()} />
      </>
    );
  }
  if (!data) {
    return (
      <>
        {back}
        <div className={`${cardClass} h-40 animate-pulse`} />
      </>
    );
  }

  const { tenant } = data;

  return (
    <>
      {back}
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <TenantAvatar name={tenant.name} logoUrl={tenant.logoUrl} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[28px] font-semibold leading-tight text-ink md:text-[32px]">
              {tenant.name}
            </h1>
            <StatusBadge status={tenant.status} />
          </div>
          <p className="mt-0.5 text-sm text-ink-soft">
            /{tenant.slug} · creado {formatDate(tenant.createdAt)} · última actividad{" "}
            {formatAgo(tenant.lastActivityAt).toLowerCase()}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/s/${tenant.slug}`}
            target="_blank"
            rel="noreferrer"
            className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
          >
            <ExternalLink className="h-4 w-4" strokeWidth={2} /> App de alumnos
          </a>
          <button
            onClick={() => setEditingStatus(true)}
            className="flex h-10 items-center gap-2 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
          >
            <ShieldAlert className="h-4 w-4" strokeWidth={2} /> Cambiar estado
          </button>
          <button
            onClick={() => setDeleting(true)}
            className="flex h-10 items-center gap-2 rounded-xl border border-[#F4C7C3] bg-white px-3.5 text-sm font-semibold text-[#B42318] hover:bg-[#FDECEA]"
          >
            <Trash2 className="h-4 w-4" strokeWidth={2} /> Eliminar
          </button>
          <button
            onClick={() => void handleEnter()}
            disabled={entering}
            className="flex h-10 items-center gap-2 rounded-xl bg-ink px-3.5 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" strokeWidth={2} /> {entering ? "Entrando…" : "Entrar al panel"}
          </button>
        </div>
      </div>

      {tenant.status !== "active" && (
        <div
          className={`mb-4 rounded-2xl px-4 py-3 text-sm ${
            tenant.status === "canceled" ? "bg-[#FDECEA] text-[#B42318]" : "bg-[#FEF3E2] text-[#93540B]"
          }`}
        >
          <strong>{STATUS_LABELS[tenant.status]}</strong> desde {formatDate(tenant.statusChangedAt)}.{" "}
          {STATUS_HINTS[tenant.status]}
          {tenant.statusNote && <> Nota: “{tenant.statusNote}”</>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Alumnos"
          value={formatCount(tenant.students)}
          hint={tenant.manualProfiles ? `${tenant.manualProfiles} sin cuenta` : "Todos con cuenta"}
        />
        <StatTile
          label="Activos · 30 días"
          value={formatCount(tenant.activeStudents30)}
          hint="Reservaron al menos una vez"
        />
        <StatTile
          label="Reservas · 30 días"
          value={formatCount(tenant.bookings30)}
          delta={delta(tenant.bookings30, tenant.bookingsPrev30)}
        />
        <StatTile
          label="Ventas · 30 días"
          value={formatMoney(tenant.sales30)}
          delta={delta(tenant.sales30, tenant.salesPrev30)}
        />
        <StatTile
          label="Ventas históricas"
          value={formatMoney(tenant.salesTotal)}
          hint={`${formatCount(tenant.activePasses)} paquetes activos`}
        />
        <StatTile
          label="Próximas clases"
          value={formatCount(tenant.upcomingClasses)}
          hint={tenant.pendingIntents ? `${tenant.pendingIntents} pagos por revisar` : "Sin pagos pendientes"}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Reservas por día" subtitle="Últimos 30 días">
          <ColumnChart
            data={data.bookingsByDay.map((d, i) => ({
              key: d.key,
              label: dayLabel(d.key),
              tick: i % 5 === 0 ? dayLabel(d.key) : undefined,
              value: d.value,
            }))}
            formatValue={(v) => `${formatCount(v)} ${v === 1 ? "reserva" : "reservas"}`}
            formatTick={countTick}
          />
        </Section>
        <Section title="Ventas por mes" subtitle="Últimos 6 meses">
          <ColumnChart
            data={data.salesByMonth.map((d) => ({
              key: d.key,
              label: monthLabel(d.key),
              tick: monthLabel(d.key, false),
              value: d.value,
            }))}
            formatValue={formatMoney}
          />
        </Section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col gap-4">
          <TenantBillingSection tenantId={tenant.id} name={tenant.name} />
          <Section title="Datos del estudio">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {(
                [
                  [
                    "Dueño(a)",
                    tenant.owner ? `${tenant.owner.name || "Sin nombre"} · ${tenant.owner.email}` : "Sin dueño",
                  ],
                  ["Correo del estudio", tenant.contactEmail || "—"],
                  ["WhatsApp", tenant.whatsapp || "—"],
                  ["Sedes", tenant.branchNames.length ? tenant.branchNames.join(", ") : "Sin sedes"],
                  ["Equipo", `${tenant.staff} ${tenant.staff === 1 ? "persona" : "personas"}`],
                  ["Datos demo", tenant.demoStudents ? `${tenant.demoStudents} alumnos de demostración` : "No"],
                  ["ID", tenant.id],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-ink-faint">{label}</dt>
                  <dd className="min-w-0 break-words font-medium text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Equipo" subtitle="Dueños, staff e instructores con acceso al panel">
            <PeopleList people={data.team} showRole />
          </Section>
          <Section title="Historial" subtitle="Acciones del equipo de YouArePilates en este estudio">
            <AuditList rows={data.audit} />
          </Section>
        </div>
        <StudentsSection students={data.students} />
      </div>

      {editingStatus && (
        <StatusSheet
          tenant={tenant}
          onClose={() => setEditingStatus(false)}
          onSaved={(status) => {
            setEditingStatus(false);
            toast(`Estado: ${STATUS_LABELS[status]}`);
            void reload();
          }}
        />
      )}
      {deleting && (
        <DeleteTenantSheet
          tenant={tenant}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            toast(`${tenant.name} eliminado`);
            router.push("/superadmin/estudios");
          }}
        />
      )}
      {loading && <span className="sr-only">Actualizando…</span>}
    </>
  );
}

function PeopleList({ people, showRole }: { people: PlatformPerson[]; showRole?: boolean }) {
  if (people.length === 0) return <p className="text-sm text-ink-faint">Nadie todavía.</p>;
  return (
    <ul className="flex flex-col divide-y divide-ink/[0.06]">
      {people.map((p) => (
        <li key={p.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EDEBE6] text-xs font-bold text-ink">
            {initials(p.name || p.email)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink">{p.name || p.email || "Sin nombre"}</span>
            <span className="block truncate text-xs text-ink-faint">
              {[p.email, p.phone].filter(Boolean).join(" · ") || "Sin contacto"}
            </span>
          </span>
          <span className="shrink-0 text-right text-xs text-ink-soft">
            {showRole ? ROLE_LABELS[p.role] : null}
            <span className="block text-ink-faint">
              {p.hasAccount ? `Entró ${formatAgo(p.lastSignInAt).toLowerCase()}` : "Sin cuenta"}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function StudentsSection({ students }: { students: PlatformPerson[] }) {
  const [q, setQ] = useState("");
  const [onlyManual, setOnlyManual] = useState(false);
  const rows = useMemo(() => {
    const needle = normalize(q.trim());
    return students
      .filter((s) => !onlyManual || !s.hasAccount)
      .filter((s) => !needle || normalize(`${s.name} ${s.email} ${s.phone}`).includes(needle));
  }, [students, q, onlyManual]);
  const manual = students.filter((s) => !s.hasAccount).length;

  return (
    <Section
      title={`Alumnos · ${formatCount(students.length)}`}
      subtitle="Los más recientes primero · sin datos de demostración"
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-ink/10 bg-white px-3 text-ink-faint focus-within:border-brand-600">
          <Search className="h-4 w-4 shrink-0" strokeWidth={1.8} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Nombre, correo o teléfono"
            aria-label="Buscar alumno"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
          />
        </label>
        {manual > 0 && (
          <button
            onClick={() => setOnlyManual((v) => !v)}
            aria-pressed={onlyManual}
            className={`h-10 rounded-full px-3.5 text-sm font-semibold ${
              onlyManual ? "bg-ink text-white" : "border border-ink/[0.12] bg-white text-ink"
            }`}
          >
            Sin cuenta <span className="opacity-60">{manual}</span>
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-faint">
          {students.length === 0 ? "Este estudio aún no tiene alumnos." : "Nadie coincide."}
        </p>
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="border-y border-ink/[0.07] bg-[#FAF9F6] text-xs font-semibold text-ink-soft">
              <tr>
                <th className="px-5 py-2.5">Alumno</th>
                <th className="px-3 py-2.5 text-right">Créditos</th>
                <th className="px-3 py-2.5">Registro</th>
                <th className="px-5 py-2.5">Último acceso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/[0.06]">
              {rows.slice(0, 200).map((s) => (
                <tr key={s.id}>
                  <td className="px-5 py-2.5">
                    <span className="block font-semibold text-ink">{s.name || "Sin nombre"}</span>
                    <span className="block text-xs text-ink-faint">
                      {[s.email, s.phone].filter(Boolean).join(" · ") || "Sin contacto"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">{s.credits}</td>
                  <td className="px-3 py-2.5 text-ink-soft">{s.hasAccount ? formatDate(s.createdAt) : "Sin cuenta"}</td>
                  <td className="px-5 py-2.5 text-ink-soft">{s.hasAccount ? formatAgo(s.lastSignInAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 200 && (
            <p className="px-5 pt-3 text-xs text-ink-faint">
              Mostrando 200 de {formatCount(rows.length)}. Usa la búsqueda.
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

/** Deletes the studio for good. The name has to be typed, so it can't happen by accident. */
function DeleteTenantSheet({
  tenant,
  onClose,
  onDeleted,
}: {
  tenant: TenantDetail["tenant"];
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().replace(/\s+/g, " ").toLowerCase() === tenant.name.trim().replace(/\s+/g, " ").toLowerCase();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!matches) return;
    setSaving(true);
    setError(null);
    try {
      await deleteTenant(tenant.id, typed);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar.");
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Eliminar estudio"
      subtitle={tenant.name}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-11 flex-1 rounded-xl border border-ink/[0.14] bg-white text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="delete-tenant"
            disabled={!matches || saving}
            className="h-11 flex-1 rounded-xl bg-[#B42318] text-sm font-semibold text-white hover:bg-[#912018] disabled:opacity-40"
          >
            {saving ? "Eliminando…" : "Eliminar para siempre"}
          </button>
        </div>
      }
    >
      <form id="delete-tenant" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="rounded-2xl bg-[#FDECEA] px-4 py-3 text-sm text-[#B42318]">
          <p className="font-semibold">Esto no se puede deshacer.</p>
          <p className="mt-1">
            Se borran sus clases, reservas, paquetes, ventas, archivos, pagos de suscripción, conexiones con
            Wellhub/TotalPass y las cuentas de su dueña, staff y alumnas. Si paga con tarjeta, se cancela el cobro.
          </p>
        </div>
        <label className={fieldLabelClass}>
          Escribe <strong className="text-ink">{tenant.name}</strong> para confirmar
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            className="h-11 w-full rounded-xl border border-ink/[0.14] bg-white px-3 text-[15px] text-ink outline-none focus:border-ink"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm font-medium text-[#B42318]">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function StatusSheet({
  tenant,
  onClose,
  onSaved,
}: {
  tenant: TenantDetail["tenant"];
  onClose: () => void;
  onSaved: (status: SubscriptionStatus) => void;
}) {
  const [status, setStatus] = useState<SubscriptionStatus>(tenant.status);
  const [note, setNote] = useState(tenant.statusNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suspending = status === "canceled" && tenant.status !== "canceled";
  // Founders are reminded to pay but never cut off.
  const noSuspend = tenant.plan ? !PLANS[tenant.plan].suspendable : false;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (
      suspending &&
      !window.confirm(`¿Suspender ${tenant.name}? Su panel quedará bloqueado y no podrá recibir reservas.`)
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await setTenantStatus(tenant.id, status, note);
      onSaved(status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Estado del estudio"
      subtitle={tenant.name}
      onClose={onClose}
      footer={<SheetFooter formId="tenant-status" onCancel={onClose} submitting={saving} label="Guardar estado" />}
    >
      <form id="tenant-status" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Estado</legend>
          {(["active", "past_due", "canceled"] as const)
            .filter((key) => key !== "canceled" || !noSuspend || tenant.status === "canceled")
            .map((key) => (
            <label
              key={key}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 ${
                status === key ? "border-ink bg-[#FAF9F6]" : "border-ink/[0.12] bg-white"
              }`}
            >
              <input
                type="radio"
                name="status"
                value={key}
                checked={status === key}
                onChange={() => setStatus(key)}
                className="mt-1 accent-ink"
              />
              <span>
                <span className="block text-[15px] font-semibold text-ink">{STATUS_LABELS[key]}</span>
                <span className="block text-xs text-ink-soft">{STATUS_HINTS[key]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {noSuspend && (
          <p className="text-xs text-ink-soft">
            Estudio en plan {PLANS[tenant.plan!].name}: si no paga solo recibe recordatorios, nunca se suspende.
          </p>
        )}
        <label className={fieldLabelClass}>
          Nota {status === "active" ? "(opcional)" : "para el estudio"}
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={300}
            placeholder={
              status === "active" ? "Ej. Pago de octubre recibido" : "Ej. Tu mensualidad de octubre está pendiente"
            }
            className={textareaClass}
          />
          <span className="text-xs font-normal text-ink-faint">
            {status === "active" ? "Solo queda en el historial." : "El dueño la ve en el aviso de su panel."}
          </span>
        </label>
        {error && <p className="text-sm text-[#B42318]">{error}</p>}
      </form>
    </Modal>
  );
}
