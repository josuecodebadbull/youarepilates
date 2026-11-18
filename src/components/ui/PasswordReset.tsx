"use client";

import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { FirebaseError } from "firebase/app";
import { sendPasswordResetEmail } from "firebase/auth";
import { ArrowLeft, MailCheck } from "lucide-react";

import { auth } from "@/lib/firebase/client";

const STEPS = [
  "Escribe el correo con el que entras.",
  "Te enviamos un enlace (revisa también spam o promociones).",
  "Ábrelo y crea tu nueva contraseña (mínimo 8 caracteres).",
  "Regresa aquí e inicia sesión con tu contraseña nueva.",
];

const RESEND_SECONDS = 30;

/**
 * "¿Olvidaste tu contraseña?" for both logins (studio panel and each studio's student
 * app). Firebase sends the reset email; afterwards the link brings the person back to
 * `continuePath`. It always reports success for a well-formed email, so the form can't
 * be used to find out who has an account.
 */
export function PasswordReset({
  initialEmail = "",
  continuePath,
  onBack,
  accentStyle,
  accentClassName = "bg-brand-700 hover:bg-brand-800",
  inputClassName,
}: {
  initialEmail?: string;
  /** Where the reset link sends the person after they set the new password (e.g. "/login"). */
  continuePath: string;
  onBack: (email: string) => void;
  /** The student app paints buttons with the studio's colour. */
  accentStyle?: CSSProperties;
  accentClassName?: string;
  inputClassName: string;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const address = email.trim().toLowerCase();
    setError(null);
    setSending(true);
    auth.languageCode = "es";
    try {
      try {
        await sendPasswordResetEmail(auth, address, { url: `${window.location.origin}${continuePath}` });
      } catch (err) {
        // The "continue" link needs the domain authorized in Firebase; without it, send the plain email.
        if (err instanceof FirebaseError && err.code === "auth/unauthorized-continue-uri") {
          await sendPasswordResetEmail(auth, address);
        } else {
          throw err;
        }
      }
      setSentTo(address);
      setWait(RESEND_SECONDS);
    } catch (err) {
      const code = err instanceof FirebaseError ? err.code : "";
      if (code === "auth/invalid-email" || code === "auth/missing-email") {
        setError("Ese correo no parece válido.");
      } else if (code === "auth/too-many-requests") {
        setError("Pediste muchos enlaces seguidos. Espera unos minutos e intenta de nuevo.");
      } else if (code === "auth/network-request-failed") {
        setError("Sin conexión. Revisa tu internet e intenta de nuevo.");
      } else {
        // Unknown account or anything else: same answer as success (no account discovery).
        setSentTo(address);
        setWait(RESEND_SECONDS);
      }
    } finally {
      setSending(false);
    }
  }

  const done = sentTo !== null;

  return (
    <div>
      <button
        type="button"
        onClick={() => onBack(email)}
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Volver a iniciar sesión
      </button>

      <h2 className="text-xl font-semibold text-ink">{done ? "Revisa tu correo" : "Recupera tu contraseña"}</h2>
      {done ? (
        <p className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-ink-soft">
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" strokeWidth={2} />
          <span>
            Si <strong className="font-semibold text-ink">{sentTo}</strong> tiene una cuenta, ya te enviamos el enlace.
            Puede tardar un par de minutos.
          </span>
        </p>
      ) : (
        <p className="mt-1 text-sm text-ink-soft">Te mandamos un enlace para crear una nueva.</p>
      )}

      <ol className="mt-5 space-y-2.5">
        {STEPS.map((step, i) => {
          const complete = done ? i === 0 : false;
          const current = done ? i === 1 : i === 0;
          return (
            <li key={step} className="flex items-start gap-3 text-sm leading-snug">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  complete || current ? "text-white" : "bg-[#F1EFEA] text-ink-soft"
                } ${complete || current ? accentClassName.split(" ")[0] : ""}`}
                style={complete || current ? accentStyle : undefined}
              >
                {complete ? "✓" : i + 1}
              </span>
              <span className={current ? "font-semibold text-ink" : "text-ink-soft"}>{step}</span>
            </li>
          );
        })}
      </ol>

      {!done ? (
        <form onSubmit={send} className="mt-6 space-y-3">
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="tu@correo.com"
            aria-label="Correo"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClassName}
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={sending}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50 ${accentClassName}`}
            style={accentStyle}
          >
            {sending ? "Enviando…" : "Enviarme el enlace"}
          </button>
        </form>
      ) : (
        <div className="mt-6 space-y-3">
          <button
            type="button"
            onClick={() => onBack(sentTo ?? email)}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors ${accentClassName}`}
            style={accentStyle}
          >
            Ya cambié mi contraseña, iniciar sesión
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <p className="text-center text-xs text-ink-soft">
            ¿No te llegó?{" "}
            {wait > 0 ? (
              <span>Puedes pedir otro en {wait} s</span>
            ) : (
              <button type="button" onClick={() => send()} disabled={sending} className="font-semibold text-ink underline">
                Reenviar enlace
              </button>
            )}{" "}
            ·{" "}
            <button type="button" onClick={() => setSentTo(null)} className="font-semibold text-ink underline">
              Usar otro correo
            </button>
          </p>
        </div>
      )}
    </div>
  );
}
