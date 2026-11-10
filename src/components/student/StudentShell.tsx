"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { Suspense, type ReactNode } from "react";
import { planAllows } from "@/lib/plans";

import { auth } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { InstallAppPrompt } from "@/components/student/InstallAppPrompt";
import { useInstallPrompt } from "@/components/pwa/useInstallPrompt";
import { useInAppBrowser } from "@/lib/inAppBrowser";
import { InAppBrowserBanner } from "@/components/student/InAppBrowserNotice";
import { LegalAcceptanceGate } from "@/components/student/LegalAcceptanceGate";
import { StudentNotificationBell } from "@/components/student/StudentNotifications";
import { CELEBRATED_KINDS, anyRewardEnabled, useMyRewardEvents, useRewardsSettings } from "@/lib/rewards";

function CalendarIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <rect x={3.5} y={5} width={17} height={15} rx={2} />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" strokeLinecap="round" />
    </svg>
  );
}

function TicketIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Z" />
      <path d="M14 6v12" strokeDasharray="2 2" />
    </svg>
  );
}

function UserIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <circle cx={12} cy={8} r={3.5} />
      <path d="M4.5 20c1.4-3.6 4.5-5.5 7.5-5.5s6.1 1.9 7.5 5.5" strokeLinecap="round" />
    </svg>
  );
}

function TagIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <path d="M12.5 3.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-.3.7l-9 9a1 1 0 0 1-1.4 0l-6-6a1 1 0 0 1 0-1.4l9-9a1 1 0 0 1 .7-.3Z" />
      <circle cx={16.5} cy={7.5} r={1.2} fill="currentColor" stroke="none" />
    </svg>
  );
}

function TrophyIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" strokeLinejoin="round" />
      <path d="M8 6H5.5a1 1 0 0 0-1 1 3.5 3.5 0 0 0 3.5 3.5M16 6h2.5a1 1 0 0 1 1 1 3.5 3.5 0 0 1-3.5 3.5" />
      <path d="M12 13v4M8.5 20h7M9.5 20l.5-3h4l.5 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PinIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8}>
      <path d="M12 21s7-6.5 7-12a7 7 0 1 0-14 0c0 5.5 7 12 7 12Z" />
      <circle cx={12} cy={9} r={2.5} />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.8}>
      <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StudentShell({ children }: { children: ReactNode }) {
  const { tenant, tenantId } = useTenant();
  const { user } = useAuth();
  const { settings: rewards } = useRewardsSettings(tenantId);
  const rewardEvents = useMyRewardEvents(tenantId, user?.uid);
  const showRewards = !!user && anyRewardEnabled(rewards);
  const unseenRewards = rewardEvents.some((e) => CELEBRATED_KINDS.includes(e.kind) && !e.seenAt);
  const pathname = usePathname();
  const base = pathname.split("/").slice(0, 3).join("/");
  // The studio page is a two-column layout on desktop; the other screens are single
  // task-focused columns that would look stretched at full width.
  const isWide = pathname === `${base}/estudio`;
  const router = useRouter();
  const { ready, installed, canPrompt, install } = useInstallPrompt();
  // Inside Instagram/Facebook the app can't be installed; InAppBrowserBanner covers it.
  const inApp = useInAppBrowser();
  const showInstall = ready && !installed && !inApp;

  // Opens the native install dialog where the browser has one; elsewhere (iOS Safari,
  // desktop) brings up InstallAppPrompt's manual steps on the current screen.
  function downloadApp() {
    if (canPrompt) {
      void install();
      return;
    }
    router.push(`${pathname}?instalar=1`);
  }

  const navItems: { href: string; label: string; icon: typeof CalendarIcon; badge?: boolean; desktopOnly?: boolean }[] =
    [
      { href: base, label: "Reservar", icon: CalendarIcon },
      ...(user ? [{ href: `${base}/mis-clases`, label: "Mis clases", icon: TicketIcon }] : []),
      ...(showRewards ? [{ href: `${base}/premios`, label: "Premios", icon: TrophyIcon, badge: unseenRewards }] : []),
      { href: `${base}/precios`, label: "Precios", icon: TagIcon },
      // Six tabs don't fit a phone: with Premios, Estudio stays in the desktop menu only.
      { href: `${base}/estudio`, label: "Estudio", icon: PinIcon, desktopOnly: showRewards },
      ...(user ? [{ href: `${base}/perfil`, label: "Perfil", icon: UserIcon }] : []),
    ];

  return (
    <div className="flex min-h-screen flex-col bg-canvas pb-28 min-[900px]:pb-0">
      <header className="sticky top-0 z-20 border-b border-ink/[0.07] bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-6 px-5">
          <Link href={base} className="flex min-w-0 items-center gap-2.5">
            {tenant.branding.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tenant.branding.logoUrl} alt={tenant.name} className="h-[30px] w-auto mix-blend-multiply" />
            ) : (
              <span className="truncate font-display text-lg font-semibold tracking-tight text-ink">{tenant.name}</span>
            )}
          </Link>

          <nav className="hidden items-center gap-1 min-[900px]:flex">
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-10 items-center rounded-full px-3.5 text-sm font-semibold transition-colors ${
                    isActive ? "bg-[#EDEBE6] text-ink" : "text-ink-soft hover:text-brand-700"
                  }`}
                >
                  {item.label}
                  {item.badge && <span className="ml-1.5 h-2 w-2 rounded-full bg-[#f43f5e]" aria-label="nuevo" />}
                </Link>
              );
            })}
            {showInstall && (
              <button
                onClick={downloadApp}
                className="flex h-10 items-center rounded-full px-3.5 text-sm font-semibold text-ink-soft transition-colors hover:text-brand-700"
              >
                Bajar la app
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2">
            <StudentNotificationBell />
            {user ? (
              <button
                onClick={() => signOut(auth)}
                className="flex h-10 items-center rounded-full border border-ink/[0.18] bg-white px-4 text-sm font-semibold text-ink"
              >
                Salir
              </button>
            ) : (
              <Link
                href={`${base}/login`}
                className="flex h-10 items-center rounded-full border border-ink/[0.18] bg-white px-4 text-sm font-semibold text-ink"
              >
                Ingresar
              </Link>
            )}
            <Link
              href={base}
              className="hidden h-10 items-center rounded-full bg-ink px-[18px] text-sm font-semibold text-white min-[900px]:flex"
            >
              Reservar clase
            </Link>
          </div>
        </div>
      </header>

      <main className={`mx-auto w-full flex-1 px-5 ${isWide ? "max-w-[1160px]" : "max-w-3xl"}`}>
        <div className={isWide ? "pt-6 min-[900px]:pt-10 min-[900px]:pb-16" : "py-5"}>
          <Suspense fallback={null}>
            <InAppBrowserBanner />
            <InstallAppPrompt />
          </Suspense>
          {children}
          {!planAllows(tenant, "noBadge") && (
            <p className="pb-2 pt-8 text-center text-xs text-ink-faint">
              Hecho con{" "}
              <a href="/" target="_blank" rel="noopener" className="font-semibold text-ink-soft hover:text-brand-700">
                YouArePilates
              </a>
            </p>
          )}
        </div>
      </main>

      <LegalAcceptanceGate />

      <nav className="fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-canvas from-60% to-transparent px-3 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2.5 min-[900px]:hidden">
        <div className={`flex rounded-[22px] border border-ink/[0.08] bg-white p-1.5 shadow-[0_10px_30px_-10px_rgba(22,24,29,0.25)] ${showInstall ? "gap-0.5" : "gap-1"}`}>
          {navItems
            .filter((item) => !item.desktopOnly)
            .map((item) => {
              const isActive = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] whitespace-nowrap rounded-2xl font-semibold ${
                    showInstall ? "text-[10px]" : "text-[11px]"
                  } ${isActive ? "bg-ink text-white" : "text-[#6b6e76]"}`}
                >
                  <span className="relative flex">
                    <Icon active={isActive} />
                    {item.badge && (
                      <span
                        className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#f43f5e]"
                        aria-label="nuevo"
                      />
                    )}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          {showInstall && (
            <button
              onClick={downloadApp}
              className="flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] whitespace-nowrap rounded-2xl text-[10px] font-semibold text-[#6b6e76]"
            >
              <DownloadIcon />
              Bajar app
            </button>
          )}
        </div>
      </nav>
    </div>
  );
}
