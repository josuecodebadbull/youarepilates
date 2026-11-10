"use client";

import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, where, Timestamp } from "firebase/firestore";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { useAuth } from "@/lib/auth/AuthProvider";
import type { ClassTypeDoc, IntegrationDoc, ScheduleDoc } from "@/lib/types/firestore";
import { formatAgo, formatShortDate, formatTime } from "@/lib/admin/data";
import { sheetInputClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { PlanGate } from "@/components/admin/PlanGate";
import { Tag, cardClass } from "@/components/admin/ui";

interface EventLog {
  id: string;
  type: "booking_requested" | "booking_canceled" | "checkin";
  result: string;
  memberName: string | null;
  externalBookingId: string | null;
  mock?: boolean;
  receivedAt?: Timestamp;
}

const EVENT_LABELS: Record<EventLog["type"], string> = {
  booking_requested: "Reserva",
  booking_canceled: "Cancelación",
  checkin: "Check-in",
};

const ENV_LABELS: Record<IntegrationDoc["env"], string> = {
  mock: "Modo de prueba",
  sandbox: "Sandbox de Wellhub",
  production: "En vivo",
};

type SyncCounts = { synced: number; removed: number; skipped: number; error: number };

function syncMessage(sync: SyncCounts) {
  const parts = [`${sync.synced} clases publicadas`];
  if (sync.skipped) parts.push(`${sync.skipped} omitidas`);
  if (sync.error) parts.push(`${sync.error} con error`);
  return parts.join(" · ");
}

function errorText(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

/** Admin → Configuración: link the studio with Wellhub (ex-Gympass). */
export function WellhubCard() {
  const { claims } = useAuth();
  // Only the owner links partner apps (the data behind this card is owner-only).
  if (claims?.role !== "tenant_owner" && claims?.role !== "superadmin") return null;
  return (
    <PlanGate
      feature="aggregators"
      title="Wellhub"
      description="Recibe a los miembros de Wellhub: tus clases se publican solas en su app, sus reservas ocupan lugar en tu horario y el check-in se valida automáticamente."
      points={["Horarios sincronizados con Wellhub", "Reservas y cancelaciones en tu panel", "Check-in validado para que Wellhub te pague"]}
    >
      <WellhubPanel />
    </PlanGate>
  );
}

function WellhubPanel() {
  const { tenantId } = useTenant();
  const toast = useToast();
  const [integration, setIntegration] = useState<IntegrationDoc | null>(null);
  const [events, setEvents] = useState<EventLog[]>([]);
  const [gymId, setGymId] = useState("");
  const [maxSpots, setMaxSpots] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(doc(db, "tenants", tenantId, "integrations", "wellhub"), (snap) => {
        const data = snap.exists() ? (snap.data() as IntegrationDoc) : null;
        setIntegration(data);
        if (data?.externalGymId) setGymId(data.externalGymId);
        setMaxSpots(data?.maxSpotsPerClass == null ? "" : String(data.maxSpotsPerClass));
      }),
    [tenantId],
  );

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "tenants", tenantId, "integrations", "wellhub", "events"), orderBy("receivedAt", "desc"), limit(8)),
        (snap) => setEvents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventLog, "id">) }))),
        () => setEvents([]),
      ),
    [tenantId],
  );

  const connected = integration?.connected === true;

  async function run<T>(key: string, fn: () => Promise<T>, done: (r: T) => string) {
    setBusy(key);
    setError(null);
    try {
      toast(done(await fn()));
    } catch (err) {
      setError(errorText(err, "Algo salió mal. Intenta de nuevo."));
    } finally {
      setBusy(null);
    }
  }

  const maxSpotsValue = maxSpots.trim() === "" ? null : Number(maxSpots);

  return (
    <section className={`flex flex-col gap-4 p-5 ${cardClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold text-ink">Wellhub</h2>
          <p className="text-[13px] leading-normal text-ink-soft">
            Tus clases de los próximos 30 días se publican en Wellhub y sus miembros reservan desde su app. No se
            descuentan créditos: Wellhub te paga cada visita con check-in validado.
          </p>
        </div>
        {connected && <Tag tone={integration.env === "production" ? "brand" : "neutral"}>{ENV_LABELS[integration.env]}</Tag>}
      </div>

      <form
        className="flex flex-col gap-3 border-t border-ink/[0.06] pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            "connect",
            async () =>
              (
                await httpsCallable<{ gymId: string; maxSpotsPerClass: number | null }, { sync: SyncCounts }>(
                  functions,
                  "connectWellhub",
                )({ gymId: gymId.trim(), maxSpotsPerClass: maxSpotsValue })
              ).data,
            (r) => `Wellhub conectado · ${syncMessage(r.sync)}`,
          );
        }}
      >
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
          ID de tu estudio en Wellhub (Partner ID / gym ID)
          <input
            value={gymId}
            onChange={(e) => setGymId(e.target.value)}
            placeholder="Ej. 123456"
            required
            className={sheetInputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
          Lugares máximos para Wellhub por clase
          <input
            type="number"
            min={0}
            max={200}
            value={maxSpots}
            onChange={(e) => setMaxSpots(e.target.value)}
            placeholder="Vacío = cualquier lugar libre"
            className={sheetInputClass}
          />
          <span className="text-xs font-medium text-ink-soft">
            Útil para reservar camas a tus alumnos con paquete. Wellhub nunca ve más lugares que los libres.
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy !== null || !gymId.trim()}
            className="h-11 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-black disabled:opacity-50"
          >
            {busy === "connect" ? "Conectando…" : connected ? "Guardar" : "Conectar Wellhub"}
          </button>
          {connected && (
            <>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  run(
                    "sync",
                    async () => (await httpsCallable<void, { sync: SyncCounts }>(functions, "syncWellhubNow")()).data,
                    (r) => syncMessage(r.sync),
                  )
                }
                className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-60"
              >
                {busy === "sync" ? "Sincronizando…" : "Sincronizar ahora"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  if (!window.confirm("¿Desconectar Wellhub? Las reservas que ya tienes se quedan en tu panel.")) return;
                  void run(
                    "disconnect",
                    async () => (await httpsCallable(functions, "disconnectWellhub")()).data,
                    () => "Wellhub desconectado",
                  );
                }}
                className="h-11 rounded-xl border border-ink/[0.14] bg-white px-4 text-sm font-semibold text-[#B42318] hover:bg-[#FDF4F3] disabled:opacity-60"
              >
                Desconectar
              </button>
            </>
          )}
        </div>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {connected && integration.lastError && (
        <p className="rounded-xl bg-[#FDF3F2] px-3.5 py-2.5 text-[13px] text-[#8F2A20]">
          Último error: {integration.lastError.message}
        </p>
      )}

      {connected && integration.env === "mock" && (
        <SimulatePanel busy={busy} run={run} events={events} />
      )}

      {connected && events.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-ink/[0.06] pt-4">
          <h3 className="text-sm font-semibold text-ink">Actividad reciente</h3>
          {events.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
              <span className="min-w-0 truncate text-ink">
                <strong className="font-semibold">{EVENT_LABELS[e.type] ?? e.type}</strong>
                {e.memberName ? ` · ${e.memberName}` : ""} · <span className="text-ink-soft">{e.result}</span>
                {e.mock ? <span className="text-ink-faint"> (prueba)</span> : null}
              </span>
              {e.receivedAt && <span className="shrink-0 text-xs text-ink-faint">{formatAgo(e.receivedAt.toDate())}</span>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Mock mode: play a Wellhub booking → cancel / check-in through the real handler. */
function SimulatePanel({
  busy,
  run,
  events,
}: {
  busy: string | null;
  run: <T>(key: string, fn: () => Promise<T>, done: (r: T) => string) => Promise<void>;
  events: EventLog[];
}) {
  const { tenantId } = useTenant();
  const [classes, setClasses] = useState<{ id: string; label: string }[]>([]);
  const [scheduleId, setScheduleId] = useState("");
  const [classTypes, setClassTypes] = useState<Record<string, string>>({});

  useEffect(
    () =>
      onSnapshot(collection(db, "tenants", tenantId, "classTypes"), (snap) =>
        setClassTypes(Object.fromEntries(snap.docs.map((d) => [d.id, (d.data() as ClassTypeDoc).name]))),
      ),
    [tenantId],
  );

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "tenants", tenantId, "schedules"),
          where("startAt", ">=", Timestamp.now()),
          orderBy("startAt", "asc"),
          limit(15),
        ),
        (snap) =>
          setClasses(
            snap.docs
              .map((d) => ({ id: d.id, s: d.data() as ScheduleDoc }))
              .filter(({ s }) => s.status === "scheduled")
              .map(({ id, s }) => {
                const start = s.startAt.toDate();
                return {
                  id,
                  label: `${classTypes[s.classTypeId] ?? "Clase"} · ${formatShortDate(start)} ${formatTime(start)} · ${s.bookedCount}/${s.capacity}`,
                };
              }),
          ),
      ),
    [tenantId, classTypes],
  );

  const lastBooking = events.find((e) => e.type === "booking_requested" && e.result.startsWith("accepted"));

  async function simulate(input: Record<string, unknown>) {
    return (
      await httpsCallable<Record<string, unknown>, { result: string }>(functions, "simulateWellhubEvent")(input)
    ).data;
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-[#F7F6F3] p-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold text-ink">Probar sin Wellhub</h3>
        <p className="text-xs leading-normal text-ink-soft">
          Mientras Wellhub nos da acceso, nada sale de la plataforma. Simula una reserva y revisa que aparezca en tu
          horario.
        </p>
      </div>
      <select value={scheduleId} onChange={(e) => setScheduleId(e.target.value)} className={sheetInputClass}>
        <option value="">Elige una clase…</option>
        {classes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null || !scheduleId}
          onClick={() =>
            run("sim-book", () => simulate({ type: "booking_requested", scheduleId }), (r) => `Simulación: ${r.result}`)
          }
          className="h-10 rounded-xl bg-ink px-3.5 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-50"
        >
          Simular reserva
        </button>
        <button
          type="button"
          disabled={busy !== null || !lastBooking?.externalBookingId}
          onClick={() =>
            run(
              "sim-cancel",
              () => simulate({ type: "booking_canceled", externalBookingId: lastBooking?.externalBookingId }),
              (r) => `Simulación: ${r.result}`,
            )
          }
          className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-white/70 disabled:opacity-50"
        >
          Cancelar la última
        </button>
        <button
          type="button"
          disabled={busy !== null || !lastBooking?.externalBookingId}
          onClick={() =>
            run(
              "sim-checkin",
              () => simulate({ type: "checkin", externalBookingId: lastBooking?.externalBookingId }),
              (r) => `Simulación: ${r.result}`,
            )
          }
          className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-white/70 disabled:opacity-50"
        >
          Check-in de la última
        </button>
      </div>
    </div>
  );
}
