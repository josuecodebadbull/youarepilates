"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { kindDef, useStudentInbox, type AppNotification } from "@/lib/notifications";
import { registerDevice, usePushState } from "@/lib/push";

/** Tile with the notification icon in the studio's colour (red for critical). */
export function StudentNotificationTile({ kind, priority }: { kind: string; priority: string }) {
  const Icon = kindDef(kind)?.icon ?? Bell;
  const critical = priority === "critica";
  return (
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${critical ? "bg-[#FEF2F2] text-[#B91C1C]" : ""}`}
      style={
        critical
          ? undefined
          : { background: "color-mix(in oklch, var(--tenant-primary) 12%, white)", color: "var(--tenant-primary)" }
      }
    >
      <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
    </span>
  );
}

/**
 * Header bell + in-app banner. The banner drops in when a notification arrives while the
 * app is open (the real push covers the app being closed). Also keeps this device's push
 * token fresh when permission was already granted.
 */
export function StudentNotificationBell() {
  const { tenantId, tenant } = useTenant();
  const { user } = useAuth();
  const router = useRouter();
  const { items } = useStudentInbox(tenantId, user?.uid);
  const push = usePushState();
  const base = `/s/${tenant.slug}`;
  const unread = items.filter((n) => !n.readAt).length;

  const [banner, setBanner] = useState<AppNotification | null>(null);
  const [ring, setRing] = useState(0);
  const mountedAt = useRef(Date.now());
  const shown = useRef(new Set<string>());

  useEffect(() => {
    const fresh = items.find(
      (n) => !n.readAt && n.createdAt.toMillis() > mountedAt.current && !shown.current.has(n.id),
    );
    if (!fresh) return;
    shown.current.add(fresh.id);
    setBanner(fresh);
    setRing((r) => r + 1);
    const timer = setTimeout(() => setBanner(null), 4500);
    return () => clearTimeout(timer);
  }, [items]);

  useEffect(() => {
    if (user && push.state === "granted") void registerDevice(user.uid, tenantId).catch(() => undefined);
  }, [user, push.state, tenantId]);

  if (!user) return null;

  return (
    <>
      <Link
        href={`${base}/avisos`}
        aria-label={`Avisos${unread ? `, ${unread} sin leer` : ""}`}
        className="relative flex h-10 w-10 items-center justify-center rounded-full border border-ink/[0.12] bg-white text-ink"
      >
        <span key={ring} className={ring ? "nt-ring flex" : "flex"}>
          <Bell className="h-[19px] w-[19px]" strokeWidth={1.9} />
        </span>
        {unread > 0 && (
          <span
            key={`u${unread}`}
            className="nt-pop absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white px-1 text-[10px] font-extrabold text-white"
            style={{ background: "var(--tenant-primary)" }}
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Link>

      {banner && (
        <button
          key={banner.id}
          onClick={() => {
            setBanner(null);
            router.push(banner.cta?.path ?? `${base}/avisos`);
          }}
          className="nt-drop fixed inset-x-2 top-2 z-50 mx-auto flex max-w-md gap-2.5 rounded-[18px] bg-[rgba(245,245,247,0.94)] px-3 py-2.5 text-left shadow-[0_10px_30px_-8px_rgba(0,0,0,0.35)] backdrop-blur-[14px]"
        >
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] font-display text-[13px] font-bold text-white"
            style={{ background: "var(--tenant-primary)" }}
          >
            {tenant.name
              .split(/\s+/)
              .map((w) => w[0])
              .join("")
              .slice(0, 3)
              .toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex justify-between text-xs text-ink-faint">
              <span className="font-semibold uppercase tracking-[0.02em]">{tenant.name}</span>
              <span>ahora</span>
            </span>
            <span className="mt-px block text-sm font-semibold text-ink">{banner.title}</span>
            <span className="line-clamp-2 text-[13px] leading-snug text-ink-soft">{banner.body}</span>
          </span>
        </button>
      )}
    </>
  );
}
