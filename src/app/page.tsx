import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Check, Plus } from "lucide-react";

import { BrandMark, SiteHeader } from "@/components/marketing/SiteHeader";
import { LibreWordmark } from "@/components/brand/LibreLogo";
import { BedPicker, HeroStage, HowItWorks } from "@/components/marketing/LandingInteractive";
import { InstallAdminButton } from "@/components/pwa/InstallAdminButton";
import type { Metadata } from "next";
import { PLANS, type PlanId } from "@/lib/plans";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

export const metadata: Metadata = { alternates: { canonical: "/" } };

/** Questions studio owners actually search for; also sent to Google as FAQ data. */
const FAQ: { q: string; a: string }[] = [
  {
    q: "¿Qué es LIBRE?",
    a: "Un software para estudios de Pilates en México: tus alumnas reservan su cama desde un link con tu marca, tú controlas horarios, paquetes de clases, pagos y finanzas desde un solo panel.",
  },
  {
    q: "¿Sirve para Pilates reformer con camas numeradas?",
    a: "Sí, está hecho para eso. Configuras cada sala con sus camas y cada alumna elige su lugar en el mapa; una cama nunca se vende dos veces y la lista de espera llena el hueco cuando alguien cancela.",
  },
  {
    q: "¿Mis alumnas tienen que descargar una app?",
    a: "No. Tu app de reservas vive en un link (y se puede agregar a la pantalla de inicio del celular). La compartes por WhatsApp, Instagram o con un QR en tu recepción.",
  },
  {
    q: "¿Cómo cobro los paquetes de clases?",
    a: "Creas tus paquetes con créditos y vigencia. Tus alumnas los piden desde la app y tú confirmas el pago por transferencia o en mostrador; los créditos se descuentan solos con cada reserva.",
  },
  {
    q: "¿Tiene recordatorios y lista de espera automática?",
    a: "Sí. Tus alumnas reciben confirmación y recordatorio de su clase, y cuando alguien cancela, la primera de la lista de espera entra sola.",
  },
  {
    q: "¿Funciona con TotalPass y Wellhub?",
    a: "Estamos terminando la conexión con TotalPass y Wellhub para el plan Premium: sus usuarios verán tus clases y sus reservas ocuparán lugar en tu mismo horario.",
  },
  {
    q: "¿Cuánto cuesta?",
    a: `Hay un plan Gratis para empezar, Pro por $${PLANS.pro.price.toLocaleString("es-MX")} al mes y Premium por $${PLANS.premium.price.toLocaleString("es-MX")} al mes (IVA incluido), sin contratos.`,
  },
  {
    q: "¿Cómo empiezo?",
    a: "Pide una demo: en una videollamada de 30 minutos te mostramos LIBRE y configuramos contigo tus clases, camas y paquetes para que empieces a recibir reservas.",
  },
];

/** schema.org data Google reads to understand (and richly display) the site. */
function StructuredData() {
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/icons/icon-512.png`,
        areaServed: "MX",
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        inLanguage: "es-MX",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Software de reservas para estudios de Pilates",
        operatingSystem: "Web, iOS, Android",
        inLanguage: "es-MX",
        publisher: { "@id": `${SITE_URL}/#organization` },
        offers: (["free", "pro", "premium"] as PlanId[]).map((id) => ({
          "@type": "Offer",
          name: `Plan ${PLANS[id].name}`,
          price: PLANS[id].price,
          priceCurrency: "MXN",
        })),
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQ.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}

const promises = [
  { title: "Cero sobreventa", description: "Una cama, un alumno. Siempre." },
  { title: "Lista de espera sola", description: "Se llena el hueco en cuanto alguien cancela." },
  { title: "Sin tiendas de apps", description: "Tu app de reservas vive en un link." },
];

const studentPerks = [
  { title: "Eligen su cama", description: "Ven el mapa de la sala y apartan su lugar favorito." },
  { title: "Pagan como quieran", description: "Piden su paquete y tú confirmas el pago en mostrador." },
  { title: "Firman en línea", description: "La responsiva queda registrada con fecha y versión." },
  { title: "Llegan sin perderse", description: "Dirección, mapa y teléfono de cada sede." },
];

/** What each public plan includes, in the order shown. Limits and prices come from src/lib/plans. */
const PRICING: { id: PlanId; tagline: string; highlight?: boolean; includes: string[] }[] = [
  {
    id: "free",
    tagline: "Para empezar sin riesgo",
    includes: [
      `Hasta ${PLANS.free.students} alumnas`,
      "1 sede",
      "Reservas por cama y lista de espera",
      "Paquetes, créditos y pagos con comprobante",
      "App de reservas con tu marca",
      "Finanzas del estudio",
      "Kit para redes: link y QR",
    ],
  },
  {
    id: "pro",
    tagline: "Para el estudio que ya está creciendo",
    highlight: true,
    includes: [
      "Todo lo de Gratis",
      `Hasta ${PLANS.pro.students} alumnas`,
      "Recompensas: Reto Ritmo, Flow y Club",
      "Avisos al celular: recordatorios, lugar liberado, pagos",
      "Correos desde el Gmail de tu estudio",
    ],
  },
  {
    id: "premium",
    tagline: "Para varias sedes o mucho volumen",
    includes: ["Todo lo de Pro", "Alumnas ilimitadas", "Varias sedes", "Tu app sin la marca LIBRE"],
  },
];

const eyebrow = "text-[13px] font-bold uppercase tracking-[0.08em] text-brand-700";
const h2 = "text-[34px] font-semibold leading-[1.02] tracking-[-0.03em] text-ink [text-wrap:balance] md:text-[42px] lg:text-[52px]";
const section = "mx-auto max-w-[1200px] scroll-mt-20 px-5 pt-[72px] lg:pt-28";
const cell = "flex min-w-0 flex-col gap-2.5 rounded-[26px] bg-[#F1EFEA] p-6 min-h-[240px]";
const cellTitle = "text-[22px] font-semibold tracking-[-0.01em] text-ink";
const cellText = "text-sm leading-normal text-ink-soft";

export default function LandingPage() {
  return (
    <main className="overflow-x-hidden">
      <StructuredData />
      <SiteHeader />

      <section className="mx-auto max-w-[1200px] px-5">
        <div className="flex flex-col items-center gap-5 pb-10 pt-14 text-center lg:pb-14 lg:pt-[88px]">
          <span className="flex h-[34px] items-center gap-2 rounded-full border border-ink/[0.08] bg-white pl-1.5 pr-3.5 text-[13px] font-semibold text-brand-800">
            <span className="flex h-6 items-center rounded-full bg-brand-50 px-[9px] text-xs">Nuevo</span>
            Software para estudios de Pilates
          </span>
          <h1 className="text-[44px] font-semibold leading-[0.98] tracking-[-0.035em] text-ink [text-wrap:balance] md:text-[64px] lg:text-[84px]">
            Llena tus reformers,
            <br />
            no tu WhatsApp.
          </h1>
          <p className="mx-auto max-w-[620px] text-[17px] leading-[1.55] text-ink-soft [text-wrap:pretty] lg:text-xl">
            Agendas, aforo por cama, paquetes de créditos y una app de reservas con tu marca. Pensado para Pilates, no
            para un gimnasio genérico.
          </p>
          <div className="mt-1.5 flex flex-wrap justify-center gap-2.5">
            <Link
              href="/demo"
              className="flex h-[54px] items-center gap-2.5 rounded-full bg-brand-700 px-[26px] text-base font-semibold text-white shadow-[0_10px_24px_-10px_rgba(26,89,78,0.6)] hover:bg-brand-800"
            >
              Pedir una demo
              <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2} />
            </Link>
            <a
              href="#como-funciona"
              className="flex h-[54px] items-center rounded-full border border-ink/[0.14] bg-white px-6 text-base font-semibold text-ink hover:bg-[#F7F6F3]"
            >
              Ver cómo funciona
            </a>
          </div>
          <span className="text-[13px] text-ink-faint">Sin tarjeta de crédito · Tu estudio listo en minutos</span>
        </div>

        <HeroStage />
      </section>

      <section className={section}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-px overflow-hidden rounded-3xl border border-ink/[0.08] bg-ink/[0.08]">
          {promises.map((p) => (
            <div key={p.title} className="flex flex-col gap-1.5 bg-canvas p-6">
              <span className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">{p.title}</span>
              <span className="text-sm leading-normal text-ink-soft">{p.description}</span>
            </div>
          ))}
        </div>
      </section>

      <section id="funciones" className={section}>
        <div className="mb-8 flex max-w-[720px] flex-col gap-3">
          <span className={eyebrow}>Funciones</span>
          <h2 className={h2}>Hecho para Pilates, no adaptado de un gimnasio.</h2>
        </div>
        <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-4">
          <div className={`${cell} min-h-[420px] gap-6 !bg-ink md:col-span-2 lg:row-span-2 lg:min-h-[494px]`}>
            <div className="flex max-w-[420px] flex-col gap-2">
              <h3 className="text-[28px] font-semibold tracking-[-0.01em] text-white">Cero sobreventa</h3>
              <p className="text-[15px] leading-[1.55] text-white/75">
                Cada alumno elige su cama y nunca se asigna a dos personas, ni aunque reserven en el mismo segundo.
              </p>
            </div>
            <BedPicker />
          </div>

          <div className={`${cell} !bg-brand-50 lg:col-span-2`}>
            <div className="flex flex-col gap-2">
              <h3 className={`${cellTitle} text-2xl`}>Lista de espera automática</h3>
              <p className={cellText}>Si alguien cancela a tiempo, la siguiente persona entra sola. Tú no mueves un dedo.</p>
            </div>
            <div className="mt-auto flex flex-col gap-2" aria-hidden>
              <div className="flex items-center justify-between rounded-[14px] bg-white px-3.5 py-3 text-[13px]">
                <span className="font-bold">19:00 Reformer Intermedio</span>
                <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-bold text-white">8/8</span>
              </div>
              <div className="flex items-center gap-2.5 rounded-[14px] bg-white px-3.5 py-2.5 text-[13px] text-ink-soft">
                <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-800">
                  1
                </span>
                Renata V. · en espera
              </div>
              <div className="flex items-center gap-2.5 rounded-[14px] bg-ink px-3.5 py-3 text-[13px] font-semibold text-white">
                <Check className="h-4 w-4 shrink-0 text-brand-300" strokeWidth={2.4} />
                Daniela canceló · Renata entró a la clase
              </div>
            </div>
          </div>

          <div className={cell}>
            <div className="flex flex-col gap-2">
              <h3 className={`${cellTitle} text-2xl`}>Créditos y paquetes</h3>
              <p className={cellText}>Vende paquetes con vigencia. Los créditos se descuentan y se devuelven solos.</p>
            </div>
            <div className="mt-auto flex items-end justify-between gap-3 rounded-[18px] bg-brand-700 p-4 text-white" aria-hidden>
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-200">Créditos</span>
                <span className="font-display text-[40px] font-semibold leading-none">6</span>
              </div>
              <span className="text-right text-xs text-white/80">
                8 clases · $1,450
                <br />
                Vencen 12 oct
              </span>
            </div>
          </div>

          <div className={cell}>
            <h3 className={cellTitle}>App sin tiendas</h3>
            <p className={cellText}>Tus alumnos la instalan en iOS o Android desde tu link, y su pase funciona sin conexión.</p>
            <span className="mt-auto flex h-[38px] items-center gap-2 self-start rounded-xl border border-ink/10 bg-white px-3.5 text-[13px] font-semibold text-ink">
              <Plus className="h-4 w-4" strokeWidth={2} />
              Agregar a inicio
            </span>
          </div>

          <div className={cell}>
            <h3 className={cellTitle}>Multi-sede</h3>
            <p className={cellText}>Todas tus sucursales, salas y camas desde un solo panel. Incluido en Premium.</p>
            <div className="mt-auto flex flex-col gap-1.5" aria-hidden>
              {[
                ["Condesa", "2 salas"],
                ["Del Valle", "1 sala"],
              ].map(([name, rooms]) => (
                <span key={name} className="flex h-9 items-center justify-between rounded-[10px] bg-white px-3 text-[13px] font-semibold">
                  {name}
                  <span className="font-medium text-ink-faint">{rooms}</span>
                </span>
              ))}
            </div>
          </div>

          <div className={`${cell} md:col-span-2`}>
            <h3 className={cellTitle}>Tu marca, no la nuestra</h3>
            <p className={cellText}>Tu logo y tus fotos en el panel y en la app de tus alumnos desde el primer día.</p>
            <div className="mt-auto flex h-16 items-center justify-center rounded-[14px] border border-ink/[0.06] bg-white">
              <Image
                src="/landing/logo-estudio.svg"
                alt="Aquí va el logo de tu estudio"
                width={400}
                height={98}
                unoptimized
                className="h-[34px] w-auto mix-blend-multiply"
              />
            </div>
          </div>

          <div className={cell}>
            <h3 className={cellTitle}>Finanzas claras</h3>
            <p className={cellText}>Cuánto vendiste, por qué medio y qué paquetes se mueven, mes contra mes.</p>
            <span className="mt-auto flex items-end justify-between rounded-[14px] bg-white px-3.5 py-3" aria-hidden>
              <span className="flex flex-col">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Este mes</span>
                <span className="text-2xl font-semibold text-ink">$38,450</span>
              </span>
              <span className="text-xs font-semibold text-brand-700">▲ 12%</span>
            </span>
          </div>
          <div className={`${cell} !bg-[#F3E8FF] md:col-span-2`}>
            <div className="flex flex-col gap-2">
              <h3 className={`${cellTitle} text-2xl`}>Recompensas que hacen volver</h3>
              <p className={cellText}>
                Clases bonus por terminar su paquete a tiempo, descuento por renovar antes de que venza y un regalo por
                seguir contigo. Todo se calcula solo.
              </p>
            </div>
            <div className="mt-auto flex flex-wrap gap-2" aria-hidden>
              {[
                ["Reto Ritmo", "+1 clase bonus"],
                ["Flow", "−$60 al renovar"],
                ["Club", "3 de 3 · ¡premio!"],
              ].map(([name, value]) => (
                <span key={name} className="flex flex-col rounded-[14px] bg-white px-3.5 py-2.5 text-[13px]">
                  <span className="font-bold text-[#6D28D9]">{name}</span>
                  <span className="text-ink-soft">{value}</span>
                </span>
              ))}
            </div>
          </div>

          <div className={`${cell} md:col-span-2`}>
            <h3 className={cellTitle}>Avisos al momento</h3>
            <p className={cellText}>
              Te enteras cuando alguien reserva o cancela, y tus alumnas reciben recordatorio de su clase.
            </p>
            <span
              className="mt-auto flex flex-col gap-0.5 rounded-[14px] bg-white px-3.5 py-3 text-[13px]"
              aria-hidden
            >
              <span className="font-bold text-ink">Nueva reserva</span>
              <span className="text-ink-soft">Ana L. · Reformer 07:00 · Cama 3</span>
            </span>
          </div>

        </div>
      </section>

      <section id="como-funciona" className={section}>
        <HowItWorks />
      </section>

      <section id="app-alumnos" className={section}>
        <div className="grid items-stretch gap-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-[18px]">
            <span className={eyebrow}>Para tus alumnos</span>
            <h2 className={h2}>Reservar su cama toma menos que mandar un mensaje.</h2>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
              {studentPerks.map((k) => (
                <div key={k.title} className="flex flex-col gap-1 rounded-[18px] border border-ink/[0.08] bg-white p-4">
                  <span className="text-[15px] font-bold text-ink">{k.title}</span>
                  <span className="text-[13px] leading-normal text-ink-soft">{k.description}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="relative min-h-[340px] overflow-hidden rounded-[28px] bg-[#EDEBE6]">
            <Image
              src="/landing/sala-reformers.webp"
              alt="Sala de Pilates con reformers de madera, plantas y ventanales"
              fill
              sizes="(min-width: 1024px) 540px, 100vw"
              className="object-cover"
            />
            <div className="absolute inset-x-4 bottom-4 flex items-center gap-3 rounded-[18px] bg-white/95 px-4 py-3.5" aria-hidden>
              <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-[14px] bg-ink leading-none text-white">
                <span className="text-[10px] font-semibold opacity-70">MIÉ</span>
                <span className="text-base font-bold">23</span>
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-bold text-ink">Reservaste la cama 4</span>
                <span className="text-xs text-ink-soft">08:00 · Reformer Intermedio · Mariana</span>
              </div>
              <Check className="h-5 w-5 shrink-0 text-brand-700" strokeWidth={2.4} />
            </div>
          </div>
        </div>
      </section>

      <section id="precios" className={section}>
        <div className="mb-8 flex max-w-[720px] flex-col gap-3">
          <span className={eyebrow}>Precios</span>
          <h2 className={h2}>Empieza gratis. Paga cuando tu estudio crezca.</h2>
          <p className="text-base leading-[1.55] text-ink-soft">
            Precios mensuales con IVA incluido. Sin contratos: cambias o cancelas cuando quieras.
          </p>
        </div>
        <div className="grid gap-3.5 lg:grid-cols-3">
          {PRICING.map(({ id, tagline, highlight, includes }) => {
            const plan = PLANS[id];
            return (
              <div
                key={id}
                className={`flex flex-col gap-5 rounded-[26px] p-6 ${
                  highlight ? "bg-ink text-white" : "border border-ink/[0.08] bg-white text-ink"
                }`}
              >
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-2">
                    <span className="text-[22px] font-semibold tracking-[-0.01em]">{plan.name}</span>
                    {highlight && (
                      <span className="rounded-full bg-brand-300 px-2.5 py-0.5 text-[11px] font-bold text-brand-900">
                        Más elegido
                      </span>
                    )}
                  </span>
                  <span className={`text-sm ${highlight ? "text-white/70" : "text-ink-soft"}`}>{tagline}</span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-[44px] font-semibold leading-none tracking-[-0.03em]">
                    ${plan.price.toLocaleString("es-MX")}
                  </span>
                  <span className={`text-sm ${highlight ? "text-white/70" : "text-ink-soft"}`}>/ mes</span>
                </div>
                <ul className="flex flex-col gap-2.5">
                  {includes.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-[15px] leading-snug">
                      <Check
                        className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${highlight ? "text-brand-300" : "text-brand-700"}`}
                        strokeWidth={2.4}
                      />
                      {item}
                    </li>
                  ))}
                </ul>
                <Link
                  href="/demo"
                  className={`mt-auto flex h-12 items-center justify-center gap-2 rounded-full text-[15px] font-semibold ${
                    highlight ? "bg-white text-ink hover:bg-brand-50" : "bg-brand-700 text-white hover:bg-brand-800"
                  }`}
                >
                  {id === "free" ? "Pedir una demo" : `Pedir una demo de ${plan.name}`}
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-sm text-ink-faint">
          Las recompensas aplican a paquetes pagados con transferencia o efectivo. Si superas el límite de alumnas de tu
          plan, nadie se queda sin reservar: solo te avisamos para que elijas el plan que te queda.
        </p>
      </section>

      <section id="preguntas" className={section}>
        <div className="mb-8 flex max-w-[720px] flex-col gap-3">
          <span className={eyebrow}>Preguntas frecuentes</span>
          <h2 className={h2}>Lo que nos preguntan los estudios de Pilates.</h2>
        </div>
        <div className="flex flex-col gap-2.5">
          {FAQ.map(({ q, a }) => (
            <details
              key={q}
              className="group rounded-[20px] bg-[#F1EFEA] px-6 py-5 open:bg-white open:ring-1 open:ring-ink/[0.08]"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold text-ink">
                {q}
                <Plus className="h-5 w-5 shrink-0 text-ink-soft transition-transform group-open:rotate-45" strokeWidth={2} />
              </summary>
              <p className="mt-3 max-w-[820px] text-[15px] leading-[1.6] text-ink-soft">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-[1200px] px-5 py-[72px] lg:py-28">
        <div className="flex flex-col items-center gap-[18px] rounded-[28px] bg-brand-900 px-6 py-14 text-center lg:rounded-[36px] lg:px-10 lg:py-[88px]">
          <LibreWordmark
            height={44}
            on="#4FA488"
            off="rgba(255,255,255,0.07)"
            className="mb-3 h-auto w-full max-w-[260px] md:max-w-[340px]"
          />
          <h2 className="max-w-[820px] text-[34px] font-semibold leading-[1.02] tracking-[-0.03em] text-white [text-wrap:balance] md:text-[44px] lg:text-[56px]">
            ¿List@ para dejar el WhatsApp y las hojas de cálculo?
          </h2>
          <p className="max-w-[520px] text-base leading-[1.55] text-white/75">
            Agenda una demo: te explicamos LIBRE y dejamos tu estudio configurado para recibir reservas.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Link
              href="/demo"
              className="flex h-[54px] items-center gap-2.5 rounded-full bg-white px-[26px] text-base font-bold text-brand-900 hover:bg-brand-50"
            >
              Pedir una demo
              <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2} />
            </Link>
            <Link
              href="/login"
              className="flex h-[54px] items-center rounded-full border border-white/30 px-[22px] text-base font-semibold text-white hover:bg-white/10"
            >
              Ya tengo cuenta
            </Link>
          </div>
          <span className="text-[13px] text-brand-300">Te ayudamos a configurar tu estudio en la llamada</span>
        </div>
      </section>

      <footer className="border-t border-ink/[0.08]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-5 py-7 text-sm text-ink-soft">
          <span className="flex items-center gap-2.5">
            <BrandMark size={26} />© {new Date().getFullYear()} LIBRE
          </span>
          <nav className="flex flex-wrap gap-5 font-medium">
            <InstallAdminButton className="hover:text-ink" showIcon={false}>
              Descargar la app del panel
            </InstallAdminButton>
            <Link href="/login" className="hover:text-ink">
              Iniciar sesión
            </Link>
            <a href="#precios" className="hover:text-ink">
              Precios
            </a>
            <a href="#preguntas" className="hover:text-ink">
              Preguntas frecuentes
            </a>
            <Link href="/demo" className="hover:text-ink">
              Pedir demo
            </Link>
          </nav>
        </div>
      </footer>
    </main>
  );
}
