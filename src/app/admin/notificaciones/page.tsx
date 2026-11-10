"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { AlarmClock, Check, Clock, Lock, Mail, Moon, type LucideIcon } from "lucide-react";
import { UpgradeCard, usePlanAccess } from "@/components/admin/PlanGate";

import { auth, db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  PRIORITY_LABELS,
  ROLE_LABELS,
  STAFF_KINDS,
  STUDENT_KINDS,
  channelOn,
  useNotificationSettings,
  type NotificationKind,
  type NotificationPriority,
  type NotificationSettingsDoc,
} from "@/lib/notifications";
import type { EmailSettingsDoc } from "@/lib/types/firestore";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/admin/Toast";
import { cardClass } from "@/components/admin/ui";
import { NotificationTile } from "@/components/admin/NotificationBell";

type StaffRoleKey = keyof typeof ROLE_LABELS;

const PRIORITY_STYLE: Record<NotificationPriority, string> = {
  critica: "bg-[#FEF2F2] text-[#B91C1C]",
  importante: "bg-[#FFFBEB] text-[#92400E]",
  info: "bg-[#F3F4F6] text-[#4B5563]",
};

function PriorityChip({ priority }: { priority: NotificationPriority }) {
  return (
    <span
      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_STYLE[priority]}`}
    >
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

/** Small switch; critical rows are locked on (they always go out). */
function ChannelSwitch({
  on,
  locked,
  onChange,
  label,
}: {
  on: boolean;
  locked?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={locked}
      title={locked ? "Crítica: siempre se envía" : undefined}
      onClick={() => onChange(!on)}
      className={`flex h-[22px] w-9 shrink-0 items-center rounded-full p-[3px] transition-colors ${
        on ? `justify-end ${locked ? "bg-brand-300" : "bg-brand-600"}` : "justify-start bg-[#D1D5DB]"
      } ${locked ? "cursor-not-allowed" : ""}`}
    >
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white text-brand-600 shadow-[0_1px_2px_rgba(0,0,0,0.2)]">
        {locked && <Lock className="h-2.5 w-2.5" strokeWidth={3} />}
      </span>
    </button>
  );
}

function Setting({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink/[0.08] bg-white px-3.5 py-2.5">
      <span className="flex items-center gap-2 text-[13px] font-semibold text-ink-soft">
        <Icon className="h-4 w-4" strokeWidth={1.9} />
        {label}
      </span>
      {children}
    </div>
  );
}

const selectClass = "h-9 rounded-lg border border-ink/[0.14] bg-white px-2.5 text-sm font-medium text-ink";

export default function NotificacionesPage() {
  const { tenantId } = useTenant();
  const { allows } = usePlanAccess();
  const { claims } = useAuth();
  const toast = useToast();
  const isOwner = claims?.role === "tenant_owner" || claims?.role === "superadmin";
  const { settings, loaded } = useNotificationSettings(tenantId);
  const [tab, setTab] = useState<"alumnas" | "equipo">("alumnas");
  const [email, setEmail] = useState<EmailSettingsDoc | null>(null);

  useEffect(() => {
    if (!isOwner) return;
    return onSnapshot(doc(db, "tenants", tenantId, "emailConfig", "settings"), (snap) =>
      setEmail(snap.exists() ? (snap.data() as EmailSettingsDoc) : null),
    );
  }, [tenantId, isOwner]);

  async function save(patch: NotificationSettingsDoc, message = "Guardado") {
    try {
      await setDoc(
        doc(db, "tenants", tenantId, "settings", "notifications"),
        { ...patch, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid ?? "" },
        { merge: true },
      );
      toast(message);
    } catch {
      toast("No se pudo guardar. Revisa tu conexión.");
    }
  }

  function setChannel(kind: NotificationKind, channel: "push" | "email", value: boolean) {
    void save({ kinds: { [kind]: { ...(settings.kinds?.[kind] ?? {}), [channel]: value } } });
  }

  if (!isOwner) {
    return (
      <div className="flex max-w-[960px] flex-col gap-[18px]">
        <PageHeader title="Notificaciones" />
        <p className={`${cardClass} p-5 text-sm text-ink-soft`}>
          Solo el dueño del estudio configura las notificaciones.
        </p>
      </div>
    );
  }

  const events = tab === "alumnas" ? STUDENT_KINDS : STAFF_KINDS;
  const entries = Object.entries(events) as [
    NotificationKind,
    {
      label: string;
      group: string;
      priority: NotificationPriority;
      hasEmail: boolean;
      roles?: readonly StaffRoleKey[];
    },
  ][];
  const groups = [...new Set(entries.map(([, def]) => def.group))];
  const reminder = settings.reminder ?? "2";
  const expiry = String(settings.expiryNoticeDays ?? 3);
  const quiet = settings.quietHours ?? true;
  const emailOk = email?.connected === true && !email.lastError;

  return (
    <div className="flex max-w-[960px] flex-col">
      <PageHeader
        title="Notificaciones"
        description="Qué avisos se mandan, por qué canal y a quién. La bandeja de la app siempre guarda todo."
      />
      {!allows("notifications") && (
        <div className="-mt-2 mb-5">
          <UpgradeCard
            feature="notifications"
            title="Avisos al celular y por correo"
            description="En tu plan los avisos llegan a la campana de la app. Con Pro también llegan como notificación al celular y por correo, a ti y a tus alumnas (recordatorios de clase, lugar liberado, pagos)."
          />
        </div>
      )}

      <div className="-mt-3 mb-4 flex gap-[22px] border-b border-ink/[0.08]">
        {(
          [
            ["alumnas", "Para alumnos"],
            ["equipo", "Para tu equipo"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 pb-2.5 text-sm font-semibold ${
              tab === id ? "border-brand-600 text-brand-800" : "border-transparent text-ink-faint"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        {tab === "alumnas" ? (
          <>
            <Setting icon={AlarmClock} label="Recordatorio de clase">
              <select
                value={reminder}
                onChange={(e) => void save({ reminder: e.target.value as NotificationSettingsDoc["reminder"] })}
                className={selectClass}
                aria-label="Recordatorio de clase"
              >
                <option value="1">1 h antes</option>
                <option value="2">2 h antes</option>
                <option value="night">Noche anterior, 20:00</option>
                <option value="off">No enviar</option>
              </select>
            </Setting>
            <Setting icon={Clock} label="Aviso de vencimiento">
              <select
                value={expiry}
                onChange={(e) => void save({ expiryNoticeDays: Number(e.target.value) })}
                className={selectClass}
                aria-label="Aviso de vencimiento"
              >
                <option value="3">3 días antes</option>
                <option value="5">5 días antes</option>
                <option value="7">7 días antes</option>
              </select>
            </Setting>
            <Setting icon={Mail} label="Remitente">
              <Link
                href="/admin/correos"
                className={`flex items-center gap-1.5 text-[13px] font-semibold ${emailOk ? "text-ink-soft" : "text-[#B91C1C]"}`}
              >
                <span className={`h-2 w-2 rounded-full ${emailOk ? "bg-brand-500" : "bg-[#DC2626]"}`} />
                {email?.connected
                  ? email.lastError
                    ? "Falla al enviar · reconectar"
                    : email.gmailUser
                  : "Sin conectar · conectar Gmail"}
              </Link>
            </Setting>
          </>
        ) : (
          <Setting icon={Moon} label="Silencio nocturno">
            <ChannelSwitch
              on={quiet}
              onChange={(v) =>
                void save({ quietHours: v }, v ? "Silencio nocturno activado" : "Silencio nocturno desactivado")
              }
              label="Silencio nocturno"
            />
            <span className="text-[13px] text-ink-soft">Sin push de 22:00 a 7:00, salvo críticas</span>
          </Setting>
        )}
      </div>

      <div className={`${cardClass} overflow-x-auto ${loaded ? "" : "opacity-60"}`}>
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-ink/[0.08] text-xs font-semibold uppercase tracking-[0.04em] text-ink-faint">
              <th className="px-3 py-2.5">Evento</th>
              <th className="px-3 py-2.5">Prioridad</th>
              {tab === "equipo" && <th className="px-3 py-2.5">Quién</th>}
              <th className="px-3 py-2.5 text-center">App</th>
              <th className="px-3 py-2.5 text-center">Push</th>
              <th className="px-3 py-2.5 text-center">Correo</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group}>
              <tr>
                <td
                  colSpan={tab === "equipo" ? 6 : 5}
                  className="border-b border-ink/[0.05] bg-[#FAF9F6] px-3 pb-1.5 pt-3.5 text-xs font-bold text-ink"
                >
                  {group}
                </td>
              </tr>
              {entries
                .filter(([, def]) => def.group === group)
                .map(([kind, def]) => {
                  const locked = def.priority === "critica";
                  return (
                    <tr key={kind} className="border-b border-ink/[0.05]">
                      <td className="px-3 py-3">
                        <span className="flex items-center gap-2.5">
                          <NotificationTile kind={kind} priority={def.priority} size={30} />
                          <span className="text-sm font-semibold text-ink">{def.label}</span>
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <PriorityChip priority={def.priority} />
                      </td>
                      {tab === "equipo" && def.roles && (
                        <td className="px-3 py-3 text-[13px] text-ink-soft">
                          {def.roles.map((r) => ROLE_LABELS[r]).join(", ")}
                        </td>
                      )}
                      <td className="px-3 py-3 text-center">
                        <span title="Siempre queda en la bandeja" className="inline-flex text-brand-600">
                          <Check className="h-[18px] w-[18px]" strokeWidth={2.4} />
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex justify-center">
                          <ChannelSwitch
                            on={channelOn(settings, kind, "push")}
                            locked={locked}
                            onChange={(v) => setChannel(kind, "push", v)}
                            label={`${def.label} por push`}
                          />
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex justify-center">
                          {def.hasEmail ? (
                            <ChannelSwitch
                              on={channelOn(settings, kind, "email")}
                              locked={locked}
                              onChange={(v) => setChannel(kind, "email", v)}
                              label={`${def.label} por correo`}
                            />
                          ) : (
                            <span className="text-ink-faint" title="Este aviso no tiene versión por correo">
                              —
                            </span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          ))}
        </table>
      </div>
      <p className="mx-0.5 mt-3 flex items-center gap-2 text-[13px] text-ink-faint">
        <Lock className="h-3.5 w-3.5" strokeWidth={2} />
        Las críticas no se pueden apagar: afectan el lugar, el crédito o el dinero de alguien.
      </p>
    </div>
  );
}
