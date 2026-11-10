"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { doc, onSnapshot, updateDoc } from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { CircleAlert, CircleCheck, Eye, EyeOff, ExternalLink, Mail, Send } from "lucide-react";
import { PlanGate } from "@/components/admin/PlanGate";

import { db, functions, storage } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import type { EmailKind, EmailSettingsDoc } from "@/lib/types/firestore";
import { FileInput } from "@/components/ui/FileInput";
import { PageHeader } from "@/components/ui/PageHeader";
import { sheetInputClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { cardClass, fieldLabelClass } from "@/components/admin/ui";

/** Legacy per-email switches (now managed in Notificaciones); kept on so old settings don't block anything. */
const ALL_ON: Record<EmailKind, boolean> = {
  bookingConfirmed: true,
  paymentReceived: true,
  paymentResult: true,
  classCanceled: true,
  ownerAlerts: true,
};

function errorMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

function ago(ms: number) {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return "hace un momento";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return new Date(ms).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });
}

type SavePayload = {
  gmailUser?: string;
  appPassword?: string;
  fromName: string;
  replyTo: string;
  kinds: Record<EmailKind, boolean>;
};

const save = (payload: SavePayload) =>
  httpsCallable<SavePayload, { connected: boolean; tested: boolean }>(functions, "saveEmailSettings")(payload);

export default function CorreosPage() {
  return (
    <PlanGate
      feature="studioEmail"
      title="Correos desde tu Gmail"
      description="Tus alumnas reciben sus confirmaciones de reserva, pagos y cancelaciones desde el correo de tu estudio, con tu nombre."
      points={["Confirmación de cada reserva", "Pago recibido y pago confirmado", "Aviso si se cancela una clase"]}
    >
      <EmailSettingsPage />
    </PlanGate>
  );
}

function EmailSettingsPage() {
  const { tenantId, tenant } = useTenant();
  const { claims } = useAuth();
  const toast = useToast();
  const isOwner = claims?.role === "tenant_owner" || claims?.role === "superadmin";

  const [settings, setSettings] = useState<EmailSettingsDoc | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [changingAccount, setChangingAccount] = useState(false);

  useEffect(() => {
    if (!isOwner) return;
    return onSnapshot(
      doc(db, "tenants", tenantId, "emailConfig", "settings"),
      (snap) => {
        setSettings(snap.exists() ? (snap.data() as EmailSettingsDoc) : null);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [tenantId, isOwner]);

  if (!isOwner) {
    return (
      <div className="flex max-w-[760px] flex-col gap-[18px]">
        <PageHeader title="Correos" />
        <p className={`${cardClass} p-5 text-sm text-ink-soft`}>
          Solo el dueño del estudio puede configurar los correos.
        </p>
      </div>
    );
  }

  const fromName = settings?.fromName || tenant.name;
  const replyTo = settings?.replyTo ?? "";
  const kinds = { ...ALL_ON, ...(settings?.kinds ?? {}) };
  const connected = settings?.connected === true;

  return (
    <div className="flex max-w-[760px] flex-col gap-[18px]">
      <PageHeader
        title="Correos"
        description="Tus alumnos reciben sus confirmaciones de reserva y de pago desde tu propia cuenta de Gmail."
      />

      <section className={`-mt-6 flex flex-col gap-4 p-5 ${cardClass}`}>
        <h2 className="text-xl font-semibold text-ink">Cuenta de Gmail</h2>
        {!loaded ? (
          <div className="h-24 animate-pulse rounded-2xl bg-[#F3F2EE]" />
        ) : connected && !changingAccount ? (
          <ConnectedAccount settings={settings!} onChange={() => setChangingAccount(true)} />
        ) : (
          <ConnectForm
            initialUser={settings?.gmailUser || ""}
            fromName={fromName}
            replyTo={replyTo}
            kinds={kinds}
            canCancel={connected}
            onCancel={() => setChangingAccount(false)}
            onConnected={() => {
              setChangingAccount(false);
              toast("Correo conectado. Te enviamos un correo de prueba.");
            }}
          />
        )}
      </section>

      <SenderForm
        key={`${fromName}|${replyTo}`}
        fromName={fromName}
        replyTo={replyTo}
        kinds={kinds}
        contactEmail={tenant.profile?.email ?? ""}
      />

      <BookingImageForm tenantId={tenantId} initialUrl={tenant.bookingEmailImageUrl ?? null} />

      <Link
        href="/admin/notificaciones"
        className={`flex items-center justify-between gap-3 p-5 ${cardClass} hover:bg-[#FAF9F6]`}
      >
        <span>
          <span className="block text-xl font-semibold text-ink">Qué correos se envían</span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            Elige qué avisos salen por correo, por push o solo en la app, en Notificaciones.
          </span>
        </span>
        <span className="shrink-0 text-sm font-semibold text-brand-700">Configurar →</span>
      </Link>

      <p className="px-1 text-xs leading-relaxed text-ink-faint">
        Gmail permite unos 500 correos al día en cuentas gratuitas y 2,000 en Google Workspace. Tu contraseña de
        aplicación se guarda cifrada y nunca se muestra de nuevo; puedes revocarla cuando quieras desde tu cuenta de
        Google.
      </p>
    </div>
  );
}

function ConnectedAccount({ settings, onChange }: { settings: EmailSettingsDoc; onChange: () => void }) {
  const toast = useToast();
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleTest(event: FormEvent) {
    event.preventDefault();
    setTesting(true);
    setError(null);
    try {
      const { data } = await httpsCallable<{ to: string }, { to: string }>(
        functions,
        "sendTestEmail",
      )({ to: testTo.trim() });
      toast(`Correo de prueba enviado a ${data.to}`);
      setTestTo("");
    } catch (err) {
      setError(errorMessage(err, "No se pudo enviar la prueba."));
    } finally {
      setTesting(false);
    }
  }

  async function handleDisconnect() {
    if (
      !window.confirm("¿Desconectar tu Gmail? Tus alumnos dejarán de recibir correos hasta que lo vuelvas a conectar.")
    )
      return;
    setDisconnecting(true);
    try {
      await httpsCallable(functions, "disconnectEmail")();
      toast("Correo desconectado");
    } catch (err) {
      setError(errorMessage(err, "No se pudo desconectar."));
      setDisconnecting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-2xl bg-brand-50 px-4 py-3.5">
        <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" strokeWidth={2} />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-brand-800">Conectado</p>
          <p className="break-all text-sm text-ink">{settings.gmailUser}</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            {settings.lastSentAt ? `Último envío ${ago(settings.lastSentAt.toMillis())}` : "Aún no se ha enviado nada"}
          </p>
        </div>
      </div>

      {settings.lastError && (
        <div className="flex items-start gap-3 rounded-2xl bg-[#FDECEA] px-4 py-3.5 text-[#B42318]">
          <CircleAlert className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={2} />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">Falló el último envío ({ago(settings.lastError.at.toMillis())})</p>
            <p>{settings.lastError.message}</p>
            <button onClick={onChange} className="mt-1.5 font-semibold underline underline-offset-2">
              Volver a conectar
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleTest} className="flex flex-col gap-2 sm:flex-row">
        <input
          type="email"
          value={testTo}
          onChange={(e) => setTestTo(e.target.value)}
          placeholder="Correo para la prueba (vacío = el tuyo)"
          aria-label="Correo para la prueba"
          className={`${sheetInputClass} sm:flex-1`}
        />
        <button
          type="submit"
          disabled={testing}
          className="flex h-12 items-center justify-center gap-2 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
        >
          <Send className="h-4 w-4" strokeWidth={2} />
          {testing ? "Enviando…" : "Enviar prueba"}
        </button>
      </form>

      {error && <p className="text-sm text-[#B42318]">{error}</p>}

      <div className="flex flex-wrap gap-2 border-t border-ink/[0.06] pt-4">
        <button
          onClick={onChange}
          className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink hover:bg-[#F7F6F3]"
        >
          Cambiar cuenta o contraseña
        </button>
        <button
          onClick={() => void handleDisconnect()}
          disabled={disconnecting}
          className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-[#B42318] hover:bg-[#FDF4F3] disabled:opacity-60"
        >
          {disconnecting ? "Desconectando…" : "Desconectar"}
        </button>
      </div>
    </div>
  );
}

function ConnectForm({
  initialUser,
  fromName,
  replyTo,
  kinds,
  canCancel,
  onCancel,
  onConnected,
}: {
  initialUser: string;
  fromName: string;
  replyTo: string;
  kinds: Record<EmailKind, boolean>;
  canCancel: boolean;
  onCancel: () => void;
  onConnected: () => void;
}) {
  const [gmailUser, setGmailUser] = useState(initialUser);
  const [appPassword, setAppPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const digits = appPassword.replace(/\s/g, "").length;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setConnecting(true);
    setError(null);
    try {
      await save({
        gmailUser: gmailUser.trim(),
        appPassword,
        fromName,
        replyTo,
        kinds,
      });
      setAppPassword("");
      onConnected();
    } catch (err) {
      setError(errorMessage(err, "No se pudo conectar tu cuenta."));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <ol className="flex flex-col gap-2.5 rounded-2xl bg-[#F7F6F3] px-4 py-4 text-sm text-ink">
        <li className="flex gap-2.5">
          <Step n={1} />
          <span>
            En tu cuenta de Google activa la{" "}
            <a
              href="https://myaccount.google.com/signinoptions/twosv"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
            >
              verificación en 2 pasos <ExternalLink className="h-3 w-3" strokeWidth={2} />
            </a>{" "}
            (si ya la tienes, sigue al paso 2).
          </span>
        </li>
        <li className="flex gap-2.5">
          <Step n={2} />
          <span>
            Abre{" "}
            <a
              href="https://myaccount.google.com/apppasswords"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2"
            >
              Contraseñas de aplicación <ExternalLink className="h-3 w-3" strokeWidth={2} />
            </a>
            , escribe un nombre como “YouArePilates” y dale a <strong>Crear</strong>.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Step n={3} />
          <span>
            Copia la contraseña de 16 letras que te muestra Google y pégala aquí abajo. <strong>No</strong> es la
            contraseña normal de tu correo.
          </span>
        </li>
      </ol>

      <label className={fieldLabelClass}>
        Correo de Gmail
        <input
          type="email"
          required
          autoComplete="off"
          value={gmailUser}
          onChange={(e) => setGmailUser(e.target.value)}
          placeholder="tuestudio@gmail.com"
          className={sheetInputClass}
        />
        <span className="text-xs font-normal text-ink-faint">
          Desde aquí saldrán los correos. Puede ser Gmail o Google Workspace.
        </span>
      </label>

      <label className={fieldLabelClass}>
        Contraseña de aplicación
        <span className="relative">
          <input
            type={showPassword ? "text" : "password"}
            required
            autoComplete="new-password"
            spellCheck={false}
            value={appPassword}
            onChange={(e) => setAppPassword(e.target.value)}
            placeholder="xxxx xxxx xxxx xxxx"
            className={`${sheetInputClass} pr-12 font-mono tracking-wider`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-ink-soft hover:text-ink"
          >
            {showPassword ? (
              <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.8} />
            ) : (
              <Eye className="h-[18px] w-[18px]" strokeWidth={1.8} />
            )}
          </button>
        </span>
        <span className={`text-xs font-normal ${digits > 0 && digits !== 16 ? "text-[#B42318]" : "text-ink-faint"}`}>
          {digits > 0 && digits !== 16 ? `Lleva ${digits} de 16 letras.` : "16 letras, con o sin espacios."}
        </span>
      </label>

      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-[#FDECEA] px-4 py-3 text-sm text-[#B42318]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {canCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="h-12 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink"
          >
            Cancelar
          </button>
        )}
        <button
          type="submit"
          disabled={connecting || digits !== 16 || !gmailUser.includes("@")}
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-ink px-5 text-sm font-semibold text-white hover:bg-black disabled:opacity-50 sm:flex-none"
        >
          <Mail className="h-4 w-4" strokeWidth={2} />
          {connecting ? "Probando conexión con Gmail…" : "Conectar y enviar prueba"}
        </button>
      </div>
      <p className="-mt-1 text-xs text-ink-faint">
        Probamos la conexión y te mandamos un correo de prueba a esa misma cuenta antes de guardar.
      </p>
    </form>
  );
}

function Step({ n }: { n: number }) {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">
      {n}
    </span>
  );
}

function SenderForm({
  fromName,
  replyTo,
  kinds,
  contactEmail,
}: {
  fromName: string;
  replyTo: string;
  kinds: Record<EmailKind, boolean>;
  contactEmail: string;
}) {
  const toast = useToast();
  const [name, setName] = useState(fromName);
  const [reply, setReply] = useState(replyTo);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = name.trim() !== fromName || reply.trim() !== replyTo;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await save({ fromName: name.trim(), replyTo: reply.trim(), kinds });
      toast("Remitente guardado");
    } catch (err) {
      setError(errorMessage(err, "No se pudo guardar."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={`flex flex-col gap-4 p-5 ${cardClass}`}>
      <h2 className="text-xl font-semibold text-ink">Remitente</h2>
      <label className={fieldLabelClass}>
        Nombre que ven tus alumnos
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={sheetInputClass} />
      </label>
      <label className={fieldLabelClass}>
        Correo para respuestas
        <input
          type="email"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder={contactEmail || "Opcional"}
          className={sheetInputClass}
        />
        <span className="text-xs font-normal text-ink-faint">
          Si un alumno responde, le llega aquí. Vacío ={" "}
          {contactEmail ? `el correo de tu perfil (${contactEmail})` : "tu Gmail conectado"}.
        </span>
      </label>
      {error && <p className="text-sm text-[#B42318]">{error}</p>}
      <button
        type="submit"
        disabled={!dirty || saving}
        className="h-12 self-start rounded-xl bg-ink px-5 text-sm font-semibold text-white hover:bg-black disabled:opacity-40"
      >
        {saving ? "Guardando…" : "Guardar remitente"}
      </button>
    </form>
  );
}

/** Storage rules cap `branding/` uploads at 5 MB. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * The studio's own image for the "reserva confirmada" email (rules, what to bring…).
 * Uploaded as-is — no re-encoding — so its text stays sharp and it's a format every
 * mail app can show.
 */
function BookingImageForm({ tenantId, initialUrl }: { tenantId: string; initialUrl: string | null }) {
  const toast = useToast();
  const [url, setUrl] = useState(initialUrl);
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function replaceWith(nextUrl: string | null) {
    await updateDoc(doc(db, "tenants", tenantId), {
      bookingEmailImageUrl: nextUrl,
    });
    if (url) await deleteObject(ref(storage, url)).catch(() => undefined);
    setUrl(nextUrl);
    setFile(null);
    setInputKey((k) => k + 1);
  }

  async function handleSave() {
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setError("Sube la imagen en JPG o PNG para que se vea en cualquier correo.");
      return;
    }
    if (file.size >= MAX_IMAGE_BYTES) {
      setError("La imagen pesa más de 5 MB. Expórtala más ligera e intenta de nuevo.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const extension = file.type === "image/png" ? "png" : "jpg";
      // A new name each time: mail apps cache images by URL.
      const imageRef = ref(storage, `tenants/${tenantId}/branding/booking-email-${Date.now()}.${extension}`);
      await uploadBytes(imageRef, file, { contentType: file.type });
      await replaceWith(await getDownloadURL(imageRef));
      toast("Imagen guardada. Saldrá en las próximas confirmaciones de reserva.");
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setBusy(true);
    setError(null);
    try {
      await replaceWith(null);
      toast("Imagen quitada");
    } catch {
      setError("No se pudo quitar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`flex flex-col gap-4 p-5 ${cardClass}`}>
      <div>
        <h2 className="text-xl font-semibold text-ink">Imagen en la confirmación de reserva</h2>
        <p className="mt-0.5 text-xs text-ink-soft">
          Tu imagen con reglas y recomendaciones aparece en el correo que recibe el alumno al reservar, debajo de los
          datos de su clase.
        </p>
      </div>
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt="Imagen actual del correo de reserva"
          className="w-full max-w-[240px] rounded-2xl border border-ink/[0.08]"
        />
      )}
      <FileInput
        key={inputKey}
        id="booking-email-image"
        accept="image/*"
        onChange={(next) => {
          setFile(next);
          setError(null);
        }}
        buttonLabel={url ? "Cambiar imagen" : "Elegir imagen"}
      />
      <p className="-mt-2 text-xs text-ink-faint">JPG o PNG, vertical, hasta 5 MB.</p>
      {error && <p className="text-sm text-[#B42318]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => void handleSave()}
          disabled={!file || busy}
          className="h-12 rounded-xl bg-ink px-5 text-sm font-semibold text-white hover:bg-black disabled:opacity-40"
        >
          {busy && file ? "Guardando…" : "Guardar imagen"}
        </button>
        {url && (
          <button
            onClick={() => void handleRemove()}
            disabled={busy}
            className="h-12 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-[#B42318] hover:bg-[#FDF4F3] disabled:opacity-60"
          >
            Quitar imagen
          </button>
        )}
      </div>
    </section>
  );
}
