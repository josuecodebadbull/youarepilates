"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import {
  ArrowLeft,
  BedDouble,
  Bell,
  ChartNoAxesColumn,
  Eye,
  EyeOff,
  Gift,
  Package,
  Smartphone,
  type LucideIcon,
} from "lucide-react";

import { auth } from "@/lib/firebase/client";
import { Button } from "@/components/ui/Button";
import { FormField, inputClass } from "@/components/ui/FormField";
import { PasswordReset } from "@/components/ui/PasswordReset";
import { LibreWordmark } from "@/components/brand/LibreLogo";

/** What a studio gets with LIBRE — shown beside the form. */
const SERVICES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: BedDouble, title: "Reservas por cama", text: "Mapa de la sala, cero sobreventa y lista de espera automática." },
  { icon: Smartphone, title: "App con tu marca", text: "Tus alumnas reservan desde un link, sin descargar nada." },
  { icon: Package, title: "Paquetes y pagos", text: "Créditos, vigencias y pagos con comprobante o en mostrador." },
  { icon: Gift, title: "Recompensas", text: "Reto Ritmo, Flow y Club para que renueven a tiempo." },
  { icon: Bell, title: "Avisos y recordatorios", text: "Confirmaciones, recordatorios y cancelaciones al momento." },
  { icon: ChartNoAxesColumn, title: "Finanzas claras", text: "Ventas por método de pago y por paquete, mes contra mes." },
];

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? "/admin";

  const [view, setView] = useState<"login" | "reset">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
      router.push(next);
    } catch {
      setError("Email o contraseña incorrectos.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen lg:grid lg:grid-cols-[1fr_1.05fr]">
      {/* Form */}
      <section className="flex flex-col justify-center px-6 py-14 lg:px-16">
        <div className="mx-auto w-full max-w-md">
          <Link href="/" className="mb-8 inline-flex items-center gap-2 text-sm font-medium text-ink-soft hover:text-ink">
            <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Volver al inicio
          </Link>

          <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-soft">
            {view === "reset" ? (
              <PasswordReset
                initialEmail={email}
                continuePath="/login"
                inputClassName={inputClass}
                onBack={(typed) => {
                  if (typed) setEmail(typed);
                  setError(null);
                  setView("login");
                }}
              />
            ) : (
              <>
                <h1 className="text-2xl font-semibold text-ink">Bienvenido de vuelta</h1>
                <p className="mt-1 text-sm text-ink-soft">Ingresa a tu panel de administración.</p>

                <form onSubmit={handleSubmit} className="mt-8 space-y-4">
                  <FormField label="Email" htmlFor="email" required>
                    <input
                      id="email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={inputClass}
                    />
                  </FormField>

                  <div>
                    <FormField label="Contraseña" htmlFor="password" required>
                      <div className="relative">
                        <input
                          id="password"
                          type={showPassword ? "text" : "password"}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${inputClass} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                          className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-soft hover:text-ink"
                        >
                          {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                        </button>
                      </div>
                    </FormField>
                    <button
                      type="button"
                      onClick={() => setView("reset")}
                      className="mt-2 text-sm font-semibold text-brand-700 hover:underline"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>

                  {error && <p className="text-sm text-red-600">{error}</p>}

                  <Button type="submit" disabled={submitting} className="w-full">
                    {submitting ? "Ingresando..." : "Ingresar"}
                  </Button>
                </form>
              </>
            )}
          </div>

          <p className="mt-6 text-center text-sm text-ink-soft">
            ¿No tienes un estudio todavía?{" "}
            <Link href="/demo" className="font-semibold text-ink hover:underline">
              Pide una demo
            </Link>
          </p>
        </div>
      </section>

      {/* Services */}
      <aside className="bg-brand-900 px-6 py-14 text-white lg:flex lg:flex-col lg:justify-center lg:px-16">
        <div className="mx-auto w-full max-w-xl">
          <LibreWordmark height={30} on="#6CC4A4" off="rgba(255,255,255,0.07)" className="mb-8 h-auto w-[180px]" />
          <h2 className="font-display text-3xl font-semibold leading-tight lg:text-4xl">
            Todo tu estudio de Pilates en un solo lugar
          </h2>
          <p className="mt-3 max-w-md text-[15px] leading-relaxed text-white/70">
            Lo que tienes con LIBRE desde el primer día.
          </p>
          <ul className="mt-8 grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {SERVICES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#9ED3C1]">
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span>
                  <span className="block text-[15px] font-semibold">{title}</span>
                  <span className="mt-0.5 block text-sm leading-snug text-white/65">{text}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-9 text-sm text-white/60">
            ¿Dudas o ayuda?{" "}
            <Link href="/#preguntas" className="font-semibold text-white underline-offset-2 hover:underline">
              Preguntas frecuentes
            </Link>
          </p>
        </div>
      </aside>
    </main>
  );
}
