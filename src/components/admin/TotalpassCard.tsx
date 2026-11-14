"use client";

import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, where, Timestamp } from "firebase/firestore";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { useAuth } from "@/lib/auth/AuthProvider";
import type { BranchDoc, ClassTypeDoc, ScheduleDoc, TotalpassLinkDoc } from "@/lib/types/firestore";
import { formatAgo, formatShortDate, formatTime } from "@/lib/admin/data";
import { sheetInputClass } from "@/components/ui/FormField";
import { useToast } from "@/components/admin/Toast";
import { PlanGate } from "@/components/admin/PlanGate";
import { Tag, cardClass } from "@/components/admin/ui";

type SyncCounts = { synced: number; removed: number; skipped: number; error: number } | null;

interface EventLog {
  id: string;
  type: "booking" | "checkin";
  result: string;
  memberName: string | null;
  memberId?: string;
  externalBookingId: string | null;
  mock?: boolean;
  receivedAt?: Timestamp;
}

const ENV_LABELS: Record<TotalpassLinkDoc["env"], string> = {
  mock: "Modo de prueba",
  staging: "Pruebas de TotalPass",
  production: "En vivo",
};

const secondary =
  "h-10 rounded-xl border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3] disabled:opacity-50";
const primary = "h-10 rounded-xl bg-ink px-3.5 text-[13px] font-semibold text-white hover:bg-black disabled:opacity-50";

function syncMessage(sync: SyncCounts) {
  if (!sync) return "Elige el plan de TotalPass para publicar tus clases";
  const parts = [`${sync.synced} clases publicadas`];
  if (sync.error) parts.push(`${sync.error} con error`);
  return parts.join(" · ");
}

/** Admin → Configuración: link each sede with TotalPass (one place_api_key per sede). */
export function TotalpassCard() {
  const { claims } = useAuth();
  if (claims?.role !== "tenant_owner" && claims?.role !== "superadmin") return null;
  return (
    <PlanGate
      feature="aggregators"
      title="TotalPass"
      description="Recibe a los usuarios de TotalPass: tus clases se publican en su app, sus reservas ocupan lugar en tu horario y el check-in se valida automáticamente."
      points={["Horarios sincronizados por sede", "Reservas y cancelaciones en tu panel", "Check-in validado para que TotalPass te pague"]}
    >
      <TotalpassPanel />
    </PlanGate>
  );
}

function TotalpassPanel() {
  const { tenantId } = useTenant();
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);

  useEffect(
    () =>
      onSnapshot(collection(db, "tenants", tenantId, "branches"), (snap) =>
        setBranches(snap.docs.map((d) => ({ id: d.id, name: (d.data() as BranchDoc).name || "Sede" }))),
      ),
    [tenantId],
  );

  return (
    <section className={`flex flex-col gap-4 p-5 ${cardClass}`}>
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold text-ink">TotalPass</h2>
        <p className="text-[13px] leading-normal text-ink-soft">
          Cada sede se conecta con su propia clave. En el{" "}
          <strong className="font-semibold text-ink">Portal de Academias y Aliados</strong> de TotalPass entra a{" "}
          <strong className="font-semibold text-ink">Integraciones</strong>, genera la clave de la sede (place_api_key) y
          pégala aquí. No se descuentan créditos: TotalPass te paga cada visita validada.
        </p>
      </div>
      {branches.length === 0 ? (
        <p className="text-sm text-ink-soft">Primero crea una sede en Sedes.</p>
      ) : (
        branches.map((b) => <BranchRow key={b.id} branchId={b.id} branchName={b.name} />)
      )}
    </section>
  );
}

function BranchRow({ branchId, branchName }: { branchId: string; branchName: string }) {
  const { tenantId } = useTenant();
  const toast = useToast();
  const [link, setLink] = useState<TotalpassLinkDoc | null>(null);
  const [events, setEvents] = useState<EventLog[]>([]);
  const [placeKey, setPlaceKey] = useState("");
  const [maxSpots, setMaxSpots] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(doc(db, "tenants", tenantId, "integrations", `totalpass_${branchId}`), (snap) => {
        const data = snap.exists() ? (snap.data() as TotalpassLinkDoc) : null;
        setLink(data);
        setMaxSpots(data?.maxSpotsPerClass == null ? "" : String(data.maxSpotsPerClass));
      }),
    [tenantId, branchId],
  );

  useEffect(
    () =>
      onSnapshot(
        query(
          collection(db, "tenants", tenantId, "integrations", `totalpass_${branchId}`, "events"),
          orderBy("receivedAt", "desc"),
          limit(6),
        ),
        (snap) => setEvents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventLog, "id">) }))),
        () => setEvents([]),
      ),
    [tenantId, branchId],
  );

  const connected = link?.connected === true;
  const maxSpotsValue = maxSpots.trim() === "" ? null : Number(maxSpots);

  async function run<T>(key: string, fn: () => Promise<T>, done: (r: T) => string) {
    setBusy(key);
    setError(null);
    try {
      toast(done(await fn()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Algo salió mal. Intenta de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  const call = <I, O>(name: string, input: I) => httpsCallable<I, O>(functions, name)(input).then((r) => r.data);

  return (
    <div className="flex flex-col gap-3 border-t border-ink/[0.06] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">
          {branchName}
          {connected && link.placeName ? <span className="font-normal text-ink-soft"> · {link.placeName} en TotalPass</span> : null}
        </h3>
        {connected && <Tag tone={link.env === "production" ? "brand" : "neutral"}>{ENV_LABELS[link.env]}</Tag>}
      </div>

      {!connected ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              "connect",
              () =>
                call<object, { sync: SyncCounts; env: string }>("connectTotalpass", {
                  branchId,
                  placeApiKey: placeKey.trim(),
                  maxSpotsPerClass: maxSpotsValue,
                }),
              (r) => {
                setPlaceKey("");
                return `TotalPass conectado · ${syncMessage(r.sync)}`;
              },
            );
          }}
        >
          <input
            value={placeKey}
            onChange={(e) => setPlaceKey(e.target.value)}
            placeholder="Clave de la sede (place_api_key)"
            aria-label={`Clave de TotalPass de ${branchName}`}
            autoComplete="off"
            className={sheetInputClass}
          />
          <MaxSpotsInput value={maxSpots} onChange={setMaxSpots} />
          <button type="submit" disabled={busy !== null} className={`${primary} self-start`}>
            {busy === "connect" ? "Conectando…" : "Conectar sede"}
          </button>
        </form>
      ) : (
        <div className="flex flex-col gap-2">
          {link.plans.length > 1 && (
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
              Plan de TotalPass para tus clases
              <select
                value={link.planId ?? ""}
                disabled={busy !== null}
                onChange={(e) =>
                  run(
                    "plan",
                    () =>
                      call<object, { sync: SyncCounts }>("updateTotalpassSettings", {
                        branchId,
                        planId: e.target.value ? Number(e.target.value) : null,
                      }),
                    (r) => syncMessage(r.sync),
                  )
                }
                className={sheetInputClass}
              >
                <option value="">Elige un plan…</option>
                {link.plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          <MaxSpotsInput value={maxSpots} onChange={setMaxSpots} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                run(
                  "save",
                  () => call<object, { sync: SyncCounts }>("updateTotalpassSettings", { branchId, maxSpotsPerClass: maxSpotsValue }),
                  (r) => `Guardado · ${syncMessage(r.sync)}`,
                )
              }
              className={primary}
            >
              Guardar
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                run("sync", () => call<object, { sync: SyncCounts }>("syncTotalpassNow", { branchId }), (r) => syncMessage(r.sync))
              }
              className={secondary}
            >
              {busy === "sync" ? "Sincronizando…" : "Sincronizar ahora"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (!window.confirm(`¿Desconectar ${branchName} de TotalPass? Sus clases se ocultan en TotalPass; las reservas que ya tienes se quedan.`)) return;
                void run("disconnect", () => call("disconnectTotalpass", { branchId }), () => "TotalPass desconectado");
              }}
              className={`${secondary} text-[#B42318]`}
            >
              Desconectar
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}
      {connected && link.lastError && (
        <p className="rounded-xl bg-[#FDF3F2] px-3.5 py-2.5 text-[13px] text-[#8F2A20]">Último error: {link.lastError.message}</p>
      )}
      {connected && link.env === "mock" && (
        <SimulatePanel branchId={branchId} busy={busy} run={run} events={events} call={call} />
      )}
      {connected && events.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {events.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 py-1 text-[13px]">
              <span className="min-w-0 truncate text-ink">
                <strong className="font-semibold">{e.type === "checkin" ? "Check-in" : "Reserva"}</strong>
                {e.memberName ? ` · ${e.memberName}` : ""} · <span className="text-ink-soft">{e.result}</span>
                {e.mock ? <span className="text-ink-faint"> (prueba)</span> : null}
              </span>
              {e.receivedAt && <span className="shrink-0 text-xs text-ink-faint">{formatAgo(e.receivedAt.toDate())}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function MaxSpotsInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink">
      Lugares máximos para TotalPass por clase
      <input
        type="number"
        min={0}
        max={200}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Vacío = cualquier lugar libre"
        className={sheetInputClass}
      />
    </label>
  );
}

/** Mock mode: a TotalPass reservation, cancellation or check-in through the real handler. */
function SimulatePanel({
  branchId,
  busy,
  run,
  events,
  call,
}: {
  branchId: string;
  busy: string | null;
  run: <T>(key: string, fn: () => Promise<T>, done: (r: T) => string) => Promise<void>;
  events: EventLog[];
  call: <I, O>(name: string, input: I) => Promise<O>;
}) {
  const { tenantId } = useTenant();
  const [classTypes, setClassTypes] = useState<Record<string, string>>({});
  const [classes, setClasses] = useState<{ id: string; label: string }[]>([]);
  const [scheduleId, setScheduleId] = useState("");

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
          where("startAt", ">=", Timestamp.fromMillis(Date.now() - 30 * 60_000)),
          orderBy("startAt", "asc"),
          limit(30),
        ),
        (snap) =>
          setClasses(
            snap.docs
              .map((d) => ({ id: d.id, s: d.data() as ScheduleDoc }))
              .filter(({ s }) => s.branchId === branchId && s.status === "scheduled")
              .slice(0, 15)
              .map(({ id, s }) => {
                const start = s.startAt.toDate();
                return {
                  id,
                  label: `${classTypes[s.classTypeId] ?? "Clase"} · ${formatShortDate(start)} ${formatTime(start)} · ${s.bookedCount}/${s.capacity}`,
                };
              }),
          ),
      ),
    [tenantId, branchId, classTypes],
  );

  const last = events.find((e) => e.type === "booking" && e.result.startsWith("accepted"));
  const simulate = (input: Record<string, unknown>) =>
    call<Record<string, unknown>, { result: string }>("simulateTotalpassEvent", { branchId, ...input });

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl bg-[#F7F6F3] p-4">
      <div className="flex flex-col gap-0.5">
        <h4 className="text-sm font-semibold text-ink">Probar sin TotalPass</h4>
        <p className="text-xs leading-normal text-ink-soft">
          Nada sale de la plataforma. Simula una reserva y revisa tu horario. Para el check-in, elige una clase que empiece
          en menos de 30 minutos.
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
          onClick={() => run("sim-book", () => simulate({ type: "booking", scheduleId }), (r) => `Simulación: ${r.result}`)}
          className={primary}
        >
          Simular reserva
        </button>
        <button
          type="button"
          disabled={busy !== null || !last?.externalBookingId}
          onClick={() =>
            run(
              "sim-cancel",
              () => simulate({ type: "cancel", slotId: last?.externalBookingId, memberId: last?.memberId }),
              (r) => `Simulación: ${r.result}`,
            )
          }
          className={secondary}
        >
          Cancelar la última
        </button>
        <button
          type="button"
          disabled={busy !== null || !last?.memberId}
          onClick={() =>
            run("sim-checkin", () => simulate({ type: "checkin", memberId: last?.memberId }), (r) => `Simulación: ${r.result}`)
          }
          className={secondary}
        >
          Check-in de la última
        </button>
      </div>
    </div>
  );
}
