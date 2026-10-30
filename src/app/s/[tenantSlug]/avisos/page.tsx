"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellRing, Settings2, Smartphone } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { markRead, timeAgo, useStudentInbox, type AppNotification } from "@/lib/notifications";
import { enablePush, usePushState } from "@/lib/push";
import { StudentNotificationTile } from "@/components/student/StudentNotifications";
import { InAppBrowserGate, useInAppBrowser } from "@/components/student/InAppBrowserNotice";

const HIDE_PROMPT_KEY = "yap-push-prompt-hidden";

function readHidden() {
  try {
    return localStorage.getItem(HIDE_PROMPT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Offer push in context, with our own explanation before the system dialog. */
function PushPrompt({ onDone }: { onDone: () => void }) {
  const { tenantId } = useTenant();
  const { user } = useAuth();
  const push = usePushState();
  const [busy, setBusy] = useState(false);
  const inApp = useInAppBrowser();

  if (inApp) {
    return (
      <InAppBrowserGate reason="Los avisos al instante solo funcionan desde tu navegador o con la app instalada. Aquí seguirás viendo tus avisos en esta lista." />
    );
  }

  if (push.state === "unavailable" || push.state === "granted" || push.state === "denied" || !user) return null;
  const ios = push.state === "ios-install";

  return (
    <section className="mb-2 grid gap-2.5 rounded-2xl border border-ink/[0.08] bg-white p-4">
      <div className="flex gap-3">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
          style={{ background: "var(--tenant-primary)" }}
        >
          <BellRing className="h-5 w-5" strokeWidth={2} />
        </span>
        <div>
          <p className="text-[15px] font-semibold text-ink">Entérate al instante si se libera tu lugar</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">
            Te avisamos de cancelaciones, lista de espera y recordatorios. Nada de publicidad.
          </p>
        </div>
      </div>
      {ios ? (
        <p className="flex gap-1.5 rounded-xl bg-[#F3F4F6] px-3 py-2.5 text-xs leading-snug text-ink-soft">
          <Smartphone className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          En iPhone, primero agrega la app a tu pantalla de inicio: toca Compartir → «Agregar a inicio». Luego ábrela
          desde ahí y activa los avisos.
        </p>
      ) : (
        <div className="flex gap-2">
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await enablePush(user.uid, tenantId).catch(() => undefined);
              await push.refresh();
              setBusy(false);
            }}
            className="h-10 flex-1 rounded-[10px] text-sm font-semibold text-white disabled:opacity-60"
            style={{ background: "var(--tenant-primary)" }}
          >
            {busy ? "Un momento…" : "Activar avisos"}
          </button>
          <button
            onClick={onDone}
            className="h-10 rounded-[10px] border border-ink/[0.14] bg-white px-3.5 text-sm font-semibold text-ink-soft"
          >
            Ahora no
          </button>
        </div>
      )}
    </section>
  );
}

export default function AvisosPage() {
  const { tenantId, tenant } = useTenant();
  const { user, loading } = useAuth();
  const router = useRouter();
  const base = `/s/${tenant.slug}`;
  const { items, loaded } = useStudentInbox(tenantId, user?.uid);
  const [promptHidden, setPromptHidden] = useState(readHidden);

  if (!loading && !user) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm text-ink-soft">Ingresa para ver tus avisos.</p>
        <Link href={`${base}/login`} className="mt-3 inline-block text-sm font-semibold underline">
          Ingresar
        </Link>
      </div>
    );
  }

  const fresh = items.filter((n) => !n.readAt);
  const old = items.filter((n) => n.readAt);

  function open(n: AppNotification) {
    void markRead(tenantId, [n]);
    if (n.cta?.path) router.push(n.cta.path);
  }

  const row = (n: AppNotification) => (
    <button key={n.id} onClick={() => open(n)} className="flex w-full gap-3 border-b border-ink/[0.05] py-3 text-left">
      <StudentNotificationTile kind={n.kind} priority={n.priority} />
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-2">
          <span className={`text-sm text-ink ${n.readAt ? "font-medium" : "font-bold"}`}>{n.title}</span>
          <span className="shrink-0 text-xs text-ink-faint">{timeAgo(n.createdAt)}</span>
        </span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{n.body}</span>
        {n.cta && (
          <span className="mt-1.5 inline-block text-[13px] font-semibold" style={{ color: "var(--tenant-primary)" }}>
            {n.cta.label} →
          </span>
        )}
      </span>
      {!n.readAt && (
        <span
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
          style={{ background: "var(--tenant-primary)" }}
          aria-label="Sin leer"
        />
      )}
    </button>
  );

  const heading = (text: string) => (
    <h2 className="mt-5 text-xs font-bold uppercase tracking-[0.06em] text-ink-faint">{text}</h2>
  );

  return (
    <div className="pb-6">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="font-display text-[22px] font-semibold text-ink">Avisos</h1>
        <div className="flex items-center gap-3.5">
          {fresh.length > 0 && (
            <button
              onClick={() => void markRead(tenantId, items)}
              className="text-[13px] font-semibold"
              style={{ color: "var(--tenant-primary)" }}
            >
              Leer todo
            </button>
          )}
          <Link href={`${base}/avisos/preferencias`} aria-label="Preferencias" className="flex text-ink-soft">
            <Settings2 className="h-5 w-5" strokeWidth={1.9} />
          </Link>
        </div>
      </div>

      {!promptHidden && (
        <PushPrompt
          onDone={() => {
            setPromptHidden(true);
            try {
              localStorage.setItem(HIDE_PROMPT_KEY, "1");
            } catch {
              /* private mode: just hide for now */
            }
          }}
        />
      )}

      {fresh.length > 0 && (
        <>
          {heading("Nuevos")}
          {fresh.map(row)}
        </>
      )}
      {old.length > 0 && (
        <>
          {heading("Anteriores")}
          {old.map(row)}
        </>
      )}
      {loaded && items.length === 0 && (
        <p className="mt-10 text-center text-sm text-ink-soft">
          No tienes avisos. Aquí verás tus reservas, pagos y premios.
        </p>
      )}
    </div>
  );
}
