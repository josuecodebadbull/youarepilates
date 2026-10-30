"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { doc, onSnapshot, updateDoc } from "firebase/firestore";
import { ChevronLeft, CircleCheck, ShieldCheck } from "lucide-react";

import { db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import type { StudentNotificationPrefs, StudentTopic } from "@/lib/notifications";
import { enablePush, usePushState } from "@/lib/push";

function Toggle({ on, onChange, label }: { on: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`flex h-[26px] w-11 shrink-0 items-center rounded-full p-[3px] transition-colors ${
        on ? "justify-end" : "justify-start bg-[#D1D5DB]"
      }`}
      style={on ? { background: "var(--tenant-primary)" } : undefined}
    >
      <span className="h-5 w-5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)]" />
    </button>
  );
}

function Row({ label, sub, children }: { label: string; sub?: string | null; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-ink/[0.05] px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{label}</p>
        {sub && <p className="mt-0.5 text-xs leading-snug text-ink-faint">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4">
      <h2 className="mb-1.5 ml-1 text-xs font-bold uppercase tracking-[0.06em] text-ink-faint">{title}</h2>
      <div className="overflow-hidden rounded-2xl border border-ink/[0.08] bg-white">{children}</div>
    </section>
  );
}

const TOPICS: { key: StudentTopic; label: string; sub: string }[] = [
  { key: "reservas", label: "Reservas y lista de espera", sub: "Confirmaciones y recordatorios" },
  { key: "pagos", label: "Pagos y créditos", sub: "Pagos confirmados y vencimientos" },
  { key: "recompensas", label: "Recompensas", sub: "Retos cumplidos y premios" },
];

/** A student can lower the volume per topic; critical notices always get through. */
export default function PreferenciasAvisosPage() {
  const { tenantId, tenant } = useTenant();
  const { user } = useAuth();
  const push = usePushState();
  const [prefs, setPrefs] = useState<StudentNotificationPrefs>({});

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "users", user.uid), (snap) =>
      setPrefs((snap.data()?.notificationPrefs as StudentNotificationPrefs | undefined) ?? {}),
    );
  }, [user]);

  function save(next: StudentNotificationPrefs) {
    setPrefs(next);
    if (user) void updateDoc(doc(db, "users", user.uid), { notificationPrefs: next });
  }

  const pushLabel =
    push.state === "granted"
      ? "Activadas en este teléfono"
      : push.state === "denied"
        ? "Bloqueadas"
        : push.state === "ios-install"
          ? "Instala la app para activarlas"
          : push.state === "unavailable"
            ? "No disponibles en este navegador"
            : "Desactivadas";

  return (
    <div className="pb-6">
      <Link
        href={`/s/${tenant.slug}/avisos`}
        className="flex items-center gap-1 text-sm font-semibold"
        style={{ color: "var(--tenant-primary)" }}
      >
        <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2} /> Avisos
      </Link>
      <h1 className="mt-2 font-display text-[22px] font-semibold text-ink">Preferencias</h1>

      <Card title="Notificaciones push">
        <Row
          label={pushLabel}
          sub={
            push.state === "denied"
              ? `Actívalas en los ajustes del navegador o del teléfono para ${tenant.name}.`
              : push.state === "ios-install"
                ? "En iPhone: Compartir → «Agregar a inicio», y abre la app desde ahí."
                : null
          }
        >
          {push.state === "granted" ? (
            <CircleCheck className="h-5 w-5" style={{ color: "var(--tenant-primary)" }} strokeWidth={2} />
          ) : (
            push.state === "default" &&
            user && (
              <button
                onClick={() => void enablePush(user.uid, tenantId).then(() => push.refresh())}
                className="h-8 rounded-lg px-3 text-[13px] font-semibold text-white"
                style={{ background: "var(--tenant-primary)" }}
              >
                Activar
              </button>
            )
          )}
        </Row>
        {TOPICS.map((topic) => (
          <Row key={topic.key} label={topic.label} sub={topic.sub}>
            <Toggle
              on={prefs.push?.[topic.key] !== false}
              onChange={(v) => save({ ...prefs, push: { ...(prefs.push ?? {}), [topic.key]: v } })}
              label={topic.label}
            />
          </Row>
        ))}
      </Card>

      <Card title="Correo">
        <Row label="Confirmaciones por correo" sub="Reservas y pagos, para tener comprobante">
          <Toggle on={prefs.email !== false} onChange={(v) => save({ ...prefs, email: v })} label="Correo" />
        </Row>
      </Card>

      <p className="mt-4 flex gap-2.5 rounded-xl bg-[#F3F4F6] px-3.5 py-3 text-[13px] leading-snug text-ink-soft">
        <ShieldCheck className="h-[18px] w-[18px] shrink-0 text-ink-faint" strokeWidth={1.9} />
        Siempre te avisaremos si cancelan tu clase, se libera tu lugar o hay un problema con tu pago.
      </p>
    </div>
  );
}
