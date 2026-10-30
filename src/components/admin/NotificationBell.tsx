"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, BellRing, Check, CircleCheck, X } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthProvider";
import {
  STAFF_KINDS,
  groupPending,
  kindDef,
  markRead,
  timeAgo,
  useStaffInbox,
  type AppNotification,
} from "@/lib/notifications";
import { enablePush, usePushState } from "@/lib/push";

/** Tinted square with the notification's icon; red for critical ones. */
export function NotificationTile({ kind, priority, size = 36 }: { kind: string; priority: string; size?: number }) {
  const Icon = kindDef(kind)?.icon ?? Bell;
  const critical = priority === "critica";
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-[10px] ${
        critical ? "bg-[#FEF2F2] text-[#B91C1C]" : "bg-brand-50 text-brand-700"
      }`}
      style={{ width: size, height: size }}
    >
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={2} />
    </span>
  );
}

/**
 * Admin bell. The badge counts what needs doing (not unread messages); a task leaves
 * "Por atender" when it gets done — e.g. the payment is confirmed in Pagos — not when read.
 */
export function NotificationBell({ tenantId }: { tenantId: string }) {
  const { user, claims } = useAuth();
  const router = useRouter();
  const { items } = useStaffInbox(tenantId, claims?.role);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"pend" | "all">("pend");
  const [ring, setRing] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const push = usePushState();

  const pending = items.filter((n) => n.requiresAction && !n.resolvedAt);
  const unread = items.filter((n) => !n.readAt).length;

  // Ring the bell when something new arrives.
  const lastCount = useRef<number | null>(null);
  useEffect(() => {
    if (lastCount.current !== null && items.length > 0 && unread > lastCount.current) setRing((r) => r + 1);
    lastCount.current = unread;
  }, [unread, items.length]);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function go(list: AppNotification[], path: string | undefined) {
    void markRead(tenantId, list);
    setOpen(false);
    if (path) router.push(path);
  }

  const rows = tab === "pend" ? groupPending(pending) : items.map((n) => ({ kind: n.kind, items: [n] }));

  return (
    <>
      <button
        ref={buttonRef}
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notificaciones${pending.length ? `, ${pending.length} por atender` : unread ? `, ${unread} sin leer` : ""}`}
        aria-expanded={open}
        className={`relative flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-ink/[0.12] text-ink hover:bg-[#F7F6F3] ${
          open ? "bg-[#F3F2EE]" : "bg-white"
        }`}
      >
        <span key={ring} className={ring ? "nt-ring flex" : "flex"}>
          <Bell className="h-[19px] w-[19px]" strokeWidth={1.9} />
        </span>
        {pending.length > 0 ? (
          <span
            key={`b${pending.length}`}
            className="nt-pop absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-[#DC2626] px-1.5 text-[11px] font-bold text-white"
          >
            {pending.length}
          </span>
        ) : (
          unread > 0 && <span className="absolute right-[7px] top-1.5 h-2 w-2 rounded-full bg-brand-600" aria-hidden />
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notificaciones"
          className="nt-fade fixed right-4 top-[64px] z-50 flex max-h-[min(560px,calc(100dvh-88px))] w-[400px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-2xl border border-ink/[0.08] bg-white shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] lg:top-[72px]"
        >
          <header className="flex items-center justify-between px-4 pt-3.5">
            <span className="font-display text-base font-semibold text-ink">Notificaciones</span>
            <div className="flex items-center gap-3">
              {unread > 0 && (
                <button
                  onClick={() => void markRead(tenantId, items)}
                  className="text-[13px] font-semibold text-brand-700"
                >
                  Marcar leídas
                </button>
              )}
              <button onClick={() => setOpen(false)} aria-label="Cerrar" className="flex text-ink-faint hover:text-ink">
                <X className="h-[18px] w-[18px]" strokeWidth={2} />
              </button>
            </div>
          </header>
          <div className="flex gap-[18px] border-b border-ink/[0.08] px-4 pt-2.5">
            {(
              [
                ["pend", `Por atender${pending.length ? ` (${pending.length})` : ""}`],
                ["all", "Todas"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`-mb-px border-b-2 pb-2.5 pt-1.5 text-[13px] font-semibold ${
                  tab === id ? "border-brand-600 text-brand-800" : "border-transparent text-ink-faint"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {rows.length === 0 && (
              <div className="flex flex-col items-center gap-2 px-6 py-9 text-center text-sm text-ink-soft">
                <CircleCheck className="h-7 w-7 text-brand-600" strokeWidth={1.8} />
                {tab === "pend" ? "Todo al día. No hay pendientes." : "Aún no hay notificaciones."}
              </div>
            )}
            {rows.map((group) => {
              const first = group.items[0]!;
              const count = group.items.length;
              const isUnread = group.items.some((n) => !n.readAt);
              const done = !!first.resolvedAt && tab === "all";
              const plural = (STAFF_KINDS as Record<string, { plural: string }>)[group.kind]?.plural;
              return (
                <div
                  key={`${group.kind}-${first.id}`}
                  className={`flex gap-3 border-b border-ink/[0.05] px-4 py-3 ${isUnread ? "bg-brand-50/60" : "bg-white"} ${
                    done ? "opacity-60" : ""
                  }`}
                >
                  <NotificationTile kind={first.kind} priority={first.priority} />
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <span className="text-sm font-semibold text-ink">
                        {count > 1 && plural ? `${count} ${plural}` : first.title}
                      </span>
                      <span className="shrink-0 text-xs text-ink-faint">{timeAgo(first.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">
                      {count > 1 ? group.items.map((n) => n.body.split(" · ")[0]).join(", ") : first.body}
                    </p>
                    {first.cta && !done && (
                      <button
                        onClick={() => go(group.items, first.cta?.path)}
                        className={
                          tab === "pend"
                            ? "mt-2 h-[30px] rounded-lg bg-brand-700 px-3 text-[13px] font-semibold text-white hover:bg-brand-800"
                            : "mt-1.5 text-[13px] font-semibold text-brand-700"
                        }
                      >
                        {count > 1 ? `${first.cta.label} (${count})` : first.cta.label}
                        {tab === "all" && " →"}
                      </button>
                    )}
                    {done && (
                      <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-700">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.6} /> Atendida
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {push.state === "default" && user && (
            <button
              onClick={() => void enablePush(user.uid, tenantId).then(() => push.refresh())}
              className="flex items-center justify-center gap-2 border-t border-ink/[0.06] bg-[#FAF9F6] px-4 py-3 text-[13px] font-semibold text-brand-800 hover:bg-brand-50"
            >
              <BellRing className="h-4 w-4" strokeWidth={2} /> Recibir avisos en este dispositivo
            </button>
          )}
        </div>
      )}
    </>
  );
}
