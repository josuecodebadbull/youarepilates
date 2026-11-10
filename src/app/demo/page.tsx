"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArrowLeft, CalendarCheck, Check } from "lucide-react";

import { functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { Button } from "@/components/ui/Button";
import { FormField, inputClass } from "@/components/ui/FormField";

const SIZES = ["Estoy por abrir", "1 sede, menos de 50 alumnas", "1 sede, 50 a 150 alumnas", "1 sede, más de 150", "Varias sedes"];

const STEPS = [
  "Te escribimos por WhatsApp para agendar una videollamada de 30 minutos.",
  "Te mostramos LIBRE con un estudio real y resolvemos tus dudas.",
  "Configuramos contigo tu estudio y te enviamos tu acceso.",
];

const empty = { name: "", email: "", phone: "", studioName: "", city: "", size: "", message: "", website: "" };

export default function DemoPage() {
  const [form, setForm] = useState(empty);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const set = (key: keyof typeof empty) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await httpsCallable<typeof empty, { ok: boolean }>(functions, "requestDemo")(form);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar. Intenta de nuevo.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col justify-center px-6 py-16">
      <div className="mx-auto grid w-full max-w-4xl gap-10 md:grid-cols-[1fr_1.1fr] md:items-start">
        <div className="flex flex-col gap-5">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-medium text-ink-soft hover:text-ink">
            <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Volver al inicio
          </Link>
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Demo personalizada</p>
            <h1 className="text-3xl font-semibold leading-tight text-ink">Conoce LIBRE con alguien del equipo</h1>
            <p className="text-[15px] leading-relaxed text-ink-soft">
              Trabajamos de cerca con cada estudio: antes de abrir tu cuenta te explicamos cómo funciona y lo dejamos
              configurado con tus clases, camas y paquetes.
            </p>
          </div>
          <ol className="flex flex-col gap-3">
            {STEPS.map((step, i) => (
              <li key={step} className="flex items-start gap-3 text-sm leading-snug text-ink">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-800">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-7 shadow-soft">
          {sent ? (
            <div className="flex flex-col items-start gap-3 py-6">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                <Check className="h-5 w-5" strokeWidth={2.4} />
              </span>
              <h2 className="text-xl font-semibold text-ink">¡Listo, recibimos tu solicitud!</h2>
              <p className="text-sm leading-relaxed text-ink-soft">
                Te escribimos al WhatsApp que nos dejaste en menos de un día hábil para agendar tu demo.
              </p>
              <Link href="/" className="mt-2 text-sm font-semibold text-ink hover:underline">
                Volver al inicio
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
                <CalendarCheck className="h-5 w-5 text-brand-700" strokeWidth={2} /> Pide tu demo
              </h2>
              <FormField label="Tu nombre" htmlFor="name" required>
                <input id="name" required value={form.name} onChange={set("name")} className={inputClass} />
              </FormField>
              <FormField label="Nombre del estudio" htmlFor="studioName" required>
                <input
                  id="studioName"
                  required
                  value={form.studioName}
                  onChange={set("studioName")}
                  className={inputClass}
                  placeholder="Pilates Flow Roma"
                />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Correo" htmlFor="email" required>
                  <input id="email" type="email" required value={form.email} onChange={set("email")} className={inputClass} />
                </FormField>
                <FormField label="WhatsApp" htmlFor="phone" required>
                  <input
                    id="phone"
                    type="tel"
                    required
                    value={form.phone}
                    onChange={set("phone")}
                    className={inputClass}
                    placeholder="55 1234 5678"
                  />
                </FormField>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Ciudad" htmlFor="city">
                  <input id="city" value={form.city} onChange={set("city")} className={inputClass} />
                </FormField>
                <FormField label="Tamaño del estudio" htmlFor="size">
                  <select id="size" value={form.size} onChange={set("size")} className={inputClass}>
                    <option value="">Elige una opción</option>
                    {SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <FormField label="¿Qué te gustaría resolver?" htmlFor="message" hint="Opcional">
                <textarea id="message" rows={3} value={form.message} onChange={set("message")} className={inputClass} />
              </FormField>
              {/* Honeypot for bots: hidden from people and screen readers. */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={form.website}
                onChange={set("website")}
                className="absolute -left-[9999px] h-0 w-0 opacity-0"
              />
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button type="submit" disabled={submitting} className="w-full">
                {submitting ? "Enviando..." : "Pedir mi demo"}
              </Button>
              <p className="text-center text-xs text-ink-faint">
                ¿Ya tienes cuenta?{" "}
                <Link href="/login" className="font-semibold text-ink hover:underline">
                  Inicia sesión
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
