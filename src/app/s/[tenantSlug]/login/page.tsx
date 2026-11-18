"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from "firebase/auth";

import { auth, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { currentLegalVersions, recordLegalAcceptance, usePlatformLegalDocs } from "@/lib/legal";
import { InAppBrowserGate } from "@/components/student/InAppBrowserNotice";
import { PasswordReset } from "@/components/ui/PasswordReset";

const studentInput = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";

export default function StudentLoginPage() {
  const router = useRouter();
  const { tenantId, tenant } = useTenant();

  const [mode, setMode] = useState<"login" | "signup" | "reset">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const platformLegal = usePlatformLegalDocs();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === "login") {
        const credential = await signInWithEmailAndPassword(auth, email, password);
        // Heals an account whose signup never finished (e.g. a dropped network call
        // to registerStudent left it with tenantId: null) — safe to retry any number
        // of times, and only touches accounts that never joined a tenant at all.
        const tokenResult = await credential.user.getIdTokenResult();
        if (tokenResult.claims.tenantId == null) {
          const registerStudent = httpsCallable(functions, "registerStudent");
          await registerStudent({ tenantId });
          await credential.user.getIdToken(true);
        }
      } else {
        const credential = await createUserWithEmailAndPassword(auth, email, password);
        const registerStudent = httpsCallable(functions, "registerStudent");
        await registerStudent({ tenantId, displayName });
        await credential.user.getIdToken(true);
        // Proof of exactly which versions they agreed to. If this write fails the account
        // still exists and the acceptance prompt asks again on the first screen.
        await recordLegalAcceptance({
          tenantId,
          studentId: credential.user.uid,
          versions: currentLegalVersions(tenant, platformLegal ?? null),
          via: "signup",
        }).catch(() => undefined);
      }
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Algo salió mal.");
    } finally {
      setSubmitting(false);
    }
  }

  if (mode === "reset") {
    return (
      <div className="mx-auto max-w-sm">
        <PasswordReset
          initialEmail={email}
          continuePath={`/s/${tenant.slug}/login`}
          inputClassName={studentInput}
          accentClassName=""
          accentStyle={{ backgroundColor: "var(--tenant-primary)" }}
          onBack={(typed) => {
            if (typed) setEmail(typed);
            setError(null);
            setMode("login");
          }}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-sm">
      <div className="mb-4 flex gap-4 text-sm">
        <button onClick={() => setMode("login")} className={mode === "login" ? "font-semibold" : "text-gray-500"}>
          Ingresar
        </button>
        <button onClick={() => setMode("signup")} className={mode === "signup" ? "font-semibold" : "text-gray-500"}>
          Crear cuenta
        </button>
      </div>

      <InAppBrowserGate
        reason={
          mode === "signup"
            ? "Si creas tu cuenta aquí, tu sesión se queda dentro de esta app y al abrir la app del estudio desde tu navegador te pedirá entrar otra vez."
            : "Si entras aquí, tu sesión se queda dentro de esta app. Desde tu navegador podrás instalar la app y recibir avisos."
        }
      />

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === "signup" && (
          <input
            required
            placeholder="Nombre completo"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        )}
        <input
          type="email"
          required
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <input
          type="password"
          required
          minLength={8}
          placeholder="Contraseña"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
        />

        {mode === "signup" && (
          <label className="flex items-start gap-2 text-xs text-gray-600">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              He leído y acepto los{" "}
              <Link href={`/s/${tenant.slug}/legal/terminos`} target="_blank" className="font-semibold underline">
                términos y condiciones
              </Link>{" "}
              y el{" "}
              <Link href={`/s/${tenant.slug}/legal/privacidad`} target="_blank" className="font-semibold underline">
                aviso de privacidad
              </Link>
              .
            </span>
          </label>
        )}

        {mode === "login" && (
          <button
            type="button"
            onClick={() => setMode("reset")}
            className="text-sm font-semibold underline-offset-2 hover:underline"
            style={{ color: "var(--tenant-primary)" }}
          >
            ¿Olvidaste tu contraseña?
          </button>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={submitting || (mode === "signup" && (!accepted || platformLegal === undefined))}
          className="w-full rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--tenant-primary)" }}
        >
          {submitting ? "Un momento..." : mode === "login" ? "Ingresar" : "Crear cuenta"}
        </button>
      </form>
    </div>
  );
}
