"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { collection, onSnapshot, orderBy, query, type Timestamp } from "firebase/firestore";
import { Copy, MessageCircle, Trash2 } from "lucide-react";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { cardClass } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";
import { sheetInputClass } from "@/components/ui/FormField";
import { PageHead } from "@/components/superadmin/SuperShell";
import { LoadError, Section } from "@/components/superadmin/parts";
import { formatAgo } from "@/lib/admin/data";
import { deleteDemoRequest } from "@/lib/platform";

type DemoStatus = "new" | "contacted" | "approved" | "rejected";

interface DemoRequest {
  id: string;
  name: string;
  email: string;
  phone: string;
  studioName: string;
  city: string;
  size: string;
  message: string;
  status: DemoStatus;
  createdAt?: Timestamp;
  note?: string;
  inviteCode?: string | null;
  inviteExpiresAt?: Timestamp | null;
  tenantId?: string | null;
}

const STATUS: Record<DemoStatus, { label: string; className: string }> = {
  new: { label: "Nueva", className: "bg-[#FEF3C7] text-[#92400E]" },
  contacted: { label: "Contactada", className: "bg-[#E0F2FE] text-[#075985]" },
  approved: { label: "Invitación enviada", className: "bg-brand-50 text-brand-800" },
  rejected: { label: "Descartada", className: "bg-[#F3F2EE] text-ink-soft" },
};

const FILTERS: { key: DemoStatus | "open" | "all"; label: string }[] = [
  { key: "open", label: "Por atender" },
  { key: "approved", label: "Invitadas" },
  { key: "rejected", label: "Descartadas" },
  { key: "all", label: "Todas" },
];

const smallButton =
  "h-9 whitespace-nowrap rounded-xl border border-ink/[0.14] bg-white px-3 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-50";

function inviteUrl(code: string) {
  return `${window.location.origin}/onboarding?invite=${code}`;
}

function whatsappUrl(demo: DemoRequest) {
  const digits = demo.phone.replace(/\D/g, "");
  const phone = digits.length === 10 ? `52${digits}` : digits;
  const text = demo.inviteCode
    ? `¡Hola ${demo.name}! Gracias por tu tiempo en la demo de LIBRE. Aquí está tu enlace para crear la cuenta de ${demo.studioName} (vence en 14 días): ${inviteUrl(demo.inviteCode)}`
    : `¡Hola ${demo.name}! Soy del equipo de LIBRE. Recibimos tu solicitud de demo para ${demo.studioName}. ¿Qué día y hora te queda bien para una videollamada de 30 minutos?`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

/** Demo requests from the landing: contact, approve (sends the invite link) or discard. */
export default function DemoRequestsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<DemoRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("open");
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "demoRequests"), orderBy("createdAt", "desc")),
        (snap) => {
          setRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DemoRequest, "id">) })));
          setLoaded(true);
          setError(null);
        },
        (err) => setError(err.message),
      ),
    [reload],
  );

  const visible = useMemo(
    () =>
      rows.filter((r) =>
        filter === "all" ? true : filter === "open" ? r.status === "new" || r.status === "contacted" : r.status === filter,
      ),
    [rows, filter],
  );

  async function act(demo: DemoRequest, action: "contacted" | "approve" | "reject" | "reopen") {
    setBusy(`${demo.id}:${action}`);
    try {
      const { data } = await httpsCallable<{ requestId: string; action: string }, { inviteCode?: string }>(
        functions,
        "updateDemoRequest",
      )({ requestId: demo.id, action });
      if (data.inviteCode) {
        await navigator.clipboard?.writeText(inviteUrl(data.inviteCode)).catch(() => undefined);
        toast("Invitación creada · enlace copiado");
      } else {
        toast("Solicitud actualizada");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo actualizar");
    } finally {
      setBusy(null);
    }
  }

  async function remove(demo: DemoRequest) {
    if (!window.confirm(`¿Eliminar la solicitud de ${demo.studioName}? Se borra para siempre (el estudio, si existe, no se toca).`)) return;
    setBusy(`${demo.id}:delete`);
    try {
      await deleteDemoRequest(demo.id);
      toast("Solicitud eliminada");
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo eliminar");
    } finally {
      setBusy(null);
    }
  }

  if (error) return <LoadError message={error} onRetry={() => setReload((n) => n + 1)} />;

  const openCount = rows.filter((r) => r.status === "new").length;

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        title="Demos"
        subtitle={`Solo se crea un estudio con invitación · ${openCount} ${openCount === 1 ? "nueva" : "nuevas"}`}
      />

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`h-9 rounded-full border px-3.5 text-[13px] font-semibold ${
              filter === f.key ? "border-ink bg-ink text-white" : "border-ink/[0.12] bg-white text-ink"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {!loaded ? (
        <p className="text-sm text-ink-soft">Cargando…</p>
      ) : visible.length === 0 ? (
        <p className={`${cardClass} p-5 text-sm text-ink-soft`}>No hay solicitudes aquí.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((demo) => (
            <article key={demo.id} className={`${cardClass} flex flex-col gap-3 p-5`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h3 className="text-[15px] font-semibold text-ink">{demo.studioName}</h3>
                  <p className="text-[13px] text-ink-soft">
                    {demo.name} · {demo.email} · {demo.phone}
                  </p>
                  <p className="text-xs text-ink-faint">
                    {[demo.city, demo.size, demo.createdAt ? formatAgo(demo.createdAt.toDate()) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[demo.status].className}`}>
                  {demo.tenantId ? "Estudio creado" : STATUS[demo.status].label}
                </span>
              </div>
              {demo.message && <p className="rounded-xl bg-[#F7F6F3] px-3.5 py-2.5 text-[13px] text-ink">{demo.message}</p>}
              {demo.note && <p className="text-xs text-ink-soft">Nota: {demo.note}</p>}

              {!demo.tenantId && (
                <div className="flex flex-wrap gap-2">
                  {demo.phone && (
                    <a href={whatsappUrl(demo)} target="_blank" rel="noreferrer" className={`${smallButton} flex items-center gap-1.5`}>
                      <MessageCircle className="h-4 w-4" strokeWidth={2} />
                      {demo.inviteCode ? "Mandar enlace por WhatsApp" : "Escribir por WhatsApp"}
                    </a>
                  )}
                  {demo.status === "new" && (
                    <button disabled={busy !== null} onClick={() => act(demo, "contacted")} className={smallButton}>
                      Marcar contactada
                    </button>
                  )}
                  {(demo.status === "new" || demo.status === "contacted") && (
                    <button
                      disabled={busy !== null}
                      onClick={() => act(demo, "approve")}
                      className="h-9 rounded-xl bg-ink px-3 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-50"
                    >
                      Aprobar y crear invitación
                    </button>
                  )}
                  {demo.status === "approved" && demo.inviteCode && (
                    <>
                      <button
                        onClick={() =>
                          navigator.clipboard
                            ?.writeText(inviteUrl(demo.inviteCode!))
                            .then(() => toast("Enlace copiado"))
                            .catch(() => toast(inviteUrl(demo.inviteCode!)))
                        }
                        className={`${smallButton} flex items-center gap-1.5`}
                      >
                        <Copy className="h-4 w-4" strokeWidth={2} /> Copiar enlace
                      </button>
                      <button disabled={busy !== null} onClick={() => act(demo, "approve")} className={smallButton}>
                        Generar enlace nuevo
                      </button>
                    </>
                  )}
                  {demo.status !== "rejected" ? (
                    <button
                      disabled={busy !== null}
                      onClick={() => {
                        if (window.confirm(`¿Descartar la solicitud de ${demo.studioName}? Su enlace dejará de funcionar.`)) {
                          void act(demo, "reject");
                        }
                      }}
                      className={`${smallButton} text-[#B42318]`}
                    >
                      Descartar
                    </button>
                  ) : (
                    <button disabled={busy !== null} onClick={() => act(demo, "reopen")} className={smallButton}>
                      Reabrir
                    </button>
                  )}
                </div>
              )}
              <button
                disabled={busy !== null}
                onClick={() => void remove(demo)}
                className="flex items-center gap-1.5 self-start text-xs font-semibold text-[#B42318] hover:underline disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2} /> Eliminar solicitud
              </button>
              {demo.status === "approved" && demo.inviteExpiresAt && !demo.tenantId && (
                <p className="text-xs text-ink-faint">
                  El enlace vence el{" "}
                  {demo.inviteExpiresAt.toDate().toLocaleDateString("es-MX", { day: "numeric", month: "long" })} y solo
                  sirve con {demo.email}.
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      <DirectInvite />
    </div>
  );
}

/** Invite a studio without a request (a referral, someone met in person). */
function DirectInvite() {
  const toast = useToast();
  const [form, setForm] = useState({ name: "", email: "", phone: "", studioName: "" });
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    try {
      const { data } = await httpsCallable<typeof form, { inviteCode: string }>(functions, "createStudioInvite")(form);
      await navigator.clipboard?.writeText(inviteUrl(data.inviteCode)).catch(() => undefined);
      toast("Invitación creada · enlace copiado");
      setForm({ name: "", email: "", phone: "", studioName: "" });
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo crear la invitación");
    } finally {
      setSending(false);
    }
  }

  const field = (key: keyof typeof form, placeholder: string, type = "text") => (
    <input
      type={type}
      required={key === "email" || key === "studioName"}
      value={form[key]}
      onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
      placeholder={placeholder}
      aria-label={placeholder}
      className={sheetInputClass}
    />
  );

  return (
    <Section title="Invitar directo" subtitle="Para un estudio que ya conoces: crea su enlace sin solicitud de demo.">
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
        {field("studioName", "Nombre del estudio")}
        {field("email", "Correo del dueño", "email")}
        {field("name", "Nombre del dueño (opcional)")}
        {field("phone", "WhatsApp (opcional)", "tel")}
        <button
          type="submit"
          disabled={sending}
          className="h-11 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black disabled:opacity-50 sm:col-span-2 sm:justify-self-start"
        >
          {sending ? "Creando…" : "Crear invitación"}
        </button>
      </form>
    </Section>
  );
}
