"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { signOut } from "firebase/auth";
import { Building2, CalendarCheck, LayoutGrid, LogOut, Scale, ShieldCheck, Wallet, type LucideIcon } from "lucide-react";

import { auth, db } from "@/lib/firebase/client";
import { useAuth } from "@/lib/auth/AuthProvider";
import { initials } from "@/lib/admin/data";
import { usePendingPlatformPayments } from "@/lib/billing";
import { ModalStyleProvider } from "@/components/ui/Modal";
import { ReformerLoader } from "@/components/ui/ReformerLoader";
import { ToastProvider } from "@/components/admin/Toast";

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/superadmin", label: "Resumen", icon: LayoutGrid },
  { href: "/superadmin/demos", label: "Demos", icon: CalendarCheck },
  { href: "/superadmin/estudios", label: "Estudios", icon: Building2 },
  { href: "/superadmin/pagos", label: "Pagos", icon: Wallet },
  { href: "/superadmin/legal", label: "Legal", icon: Scale },
];

/** Demo requests nobody has answered yet, as a badge on "Demos". */
function useNewDemoRequests() {
  const [count, setCount] = useState(0);
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "demoRequests"), where("status", "==", "new")),
        (snap) => setCount(snap.size),
        () => setCount(0),
      ),
    [],
  );
  return count;
}

function isActive(pathname: string, href: string) {
  return href === "/superadmin" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

/** Frame + guard for the platform panel: only role `superadmin` gets past it. */
export function SuperShell({ children }: { children: ReactNode }) {
  const { user, claims, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user || !claims) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (claims.role !== "superadmin") router.replace("/admin");
  }, [loading, user, claims, router, pathname]);

  if (loading || !user || claims?.role !== "superadmin") {
    return <ReformerLoader overlay size="lg" label="Cargando" />;
  }

  return <SuperFrame userName={user.displayName || user.email || "Superadmin"}>{children}</SuperFrame>;
}

function SuperFrame({ userName, children }: { userName: string; children: ReactNode }) {
  const pathname = usePathname();
  // Receipts waiting for review, as a badge on "Pagos".
  const pendingPayments = usePendingPlatformPayments();
  const newDemos = useNewDemoRequests();

  return (
    <ModalStyleProvider value="sheet">
      <ToastProvider>
        <div className="flex min-h-dvh flex-col bg-canvas">
          <header className="sticky top-0 z-30 border-b border-ink/[0.08] bg-white/95 backdrop-blur-md">
            <div className="mx-auto flex h-[60px] max-w-[1280px] items-center gap-3 px-4 md:px-7 lg:px-10">
              <Link href="/superadmin" className="flex shrink-0 items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink text-white">
                  <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={2} />
                </span>
                <span className="hidden font-display text-lg font-semibold leading-none text-ink sm:inline">
                  YouArePilates
                </span>
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-800">
                  Plataforma
                </span>
              </Link>
              <nav className="ml-2 flex gap-1">
                {NAV.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`flex h-10 items-center gap-2 rounded-[10px] px-3 text-sm ${
                        active
                          ? "bg-brand-50 font-semibold text-brand-800"
                          : "font-medium text-ink-soft hover:bg-[#F7F6F3] hover:text-ink"
                      }`}
                    >
                      <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} />
                      <span className="hidden sm:inline">{item.label}</span>
                      {item.href === "/superadmin/demos" && newDemos > 0 && (
                        <span
                          aria-label={`${newDemos} nuevas`}
                          className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-700 px-1.5 text-[11px] font-bold text-white"
                        >
                          {newDemos}
                        </span>
                      )}
                      {item.href === "/superadmin/pagos" && pendingPayments > 0 && (
                        <span
                          aria-label={`${pendingPayments} por revisar`}
                          className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-700 px-1.5 text-[11px] font-bold text-white"
                        >
                          {pendingPayments}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </nav>
              <div className="ml-auto flex items-center gap-2">
                <span
                  title={userName}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-xs font-bold text-white"
                >
                  {initials(userName)}
                </span>
                <button
                  onClick={() => signOut(auth)}
                  title="Cerrar sesión"
                  aria-label="Cerrar sesión"
                  className="flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-soft hover:bg-[#F3F2EE] hover:text-ink"
                >
                  <LogOut className="h-[18px] w-[18px]" strokeWidth={1.8} />
                </button>
              </div>
            </div>
          </header>
          <main className="mx-auto box-border w-full max-w-[1280px] flex-1 px-4 pb-12 pt-6 md:px-7 lg:px-10 lg:pt-8">
            {children}
          </main>
        </div>
      </ToastProvider>
    </ModalStyleProvider>
  );
}

/** Page title row shared by the platform screens. */
export function PageHead({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-[30px] font-semibold leading-tight tracking-[-0.01em] text-ink md:text-[34px]">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
