import Link from "next/link";

import { InstallAdminButton } from "@/components/pwa/InstallAdminButton";
import { LibreMark } from "@/components/brand/LibreLogo";

export function BrandMark({ size = 32 }: { size?: number }) {
  return <LibreMark size={size} className="shrink-0" />;
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-50 border-b border-ink/[0.06] bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] max-w-[1200px] items-center justify-between gap-4 px-5">
        <Link
          href="/"
          className="flex items-center gap-2.5 font-display text-[19px] font-semibold tracking-[-0.01em] text-ink"
        >
          <BrandMark />
          <span className="hidden font-sans font-bold tracking-[0.12em] min-[400px]:inline">LIBRE</span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex">
          {[
            ["#funciones", "Funciones"],
            ["#como-funciona", "Cómo funciona"],
            ["#app-alumnos", "App de alumnos"],
            ["#precios", "Precios"],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="flex h-10 items-center rounded-full px-3.5 text-sm font-semibold text-ink-soft hover:bg-ink/[0.04] hover:text-ink"
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1.5">
          <InstallAdminButton className="flex h-[42px] items-center gap-2 rounded-full border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink hover:border-brand-700 hover:text-brand-700">
            Bajar la app
          </InstallAdminButton>
          <Link href="/login" className="flex h-[42px] items-center px-3.5 text-sm font-semibold text-ink hover:text-brand-700">
            Entrar
          </Link>
          <Link
            href="/demo"
            className="hidden h-[42px] items-center rounded-full bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 sm:flex"
          >
            Pedir demo
          </Link>
        </div>
      </div>
    </header>
  );
}
