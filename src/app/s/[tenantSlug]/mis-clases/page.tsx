"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { collection, doc, getDoc, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { Archive, CalendarDays } from "lucide-react";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import type { BookingDoc, BookingStatus, ClassTypeDoc, InstructorDoc, ScheduleDoc } from "@/lib/types/firestore";
import { ClassCard } from "@/components/student/ClassCard";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

interface Booking extends BookingDoc {
  id: string;
}

const STATUS_LABELS: Record<BookingStatus, string> = {
  confirmed: "Confirmada",
  attended: "Asististe",
  no_show: "No asististe",
  canceled: "Cancelada",
  canceled_late: "Cancelada fuera de tiempo",
  pending_payment: "Apartada · falta confirmar tu pago",
};

/** History label, with the cases the plain status doesn't explain. */
function historyLabel(booking: BookingDoc) {
  if (booking.canceledByStudio) {
    return booking.passUsedId ? "Cancelada por el estudio · crédito devuelto" : "Cancelada por el estudio";
  }
  if (booking.status === "canceled" && booking.holdPurchaseIntentId && !booking.passUsedId) {
    return "Apartado liberado · el pago no se confirmó a tiempo";
  }
  return STATUS_LABELS[booking.status];
}

function isToday(date: Date): boolean {
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  );
}

function hoursLabel(hours: number) {
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

/** "hoy 5:00 p.m." / "mar 3 nov, 7:00 a.m." — the last moment to cancel and get the credit back. */
function cancelDeadline(schedule: ScheduleDoc, hours: number) {
  const deadline = new Date(schedule.startAt.toMillis() - hours * 60 * 60 * 1000);
  const time = deadline.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
  return isToday(deadline)
    ? `hoy ${time}`
    : `${deadline.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

export default function MisClasesPage() {
  const { tenantId, tenant } = useTenant();
  const { user } = useAuth();
  const [tab, setTab] = useState<"proximas" | "historial">("proximas");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [schedules, setSchedules] = useState<Record<string, ScheduleDoc>>({});
  const [classTypes, setClassTypes] = useState<Record<string, ClassTypeDoc>>({});
  const [instructors, setInstructors] = useState<Record<string, InstructorDoc>>({});
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const bookingsQuery = query(
      collection(db, "tenants", tenantId, "bookings"),
      where("studentId", "==", user.uid),
      orderBy("createdAt", "desc"),
    );
    return onSnapshot(bookingsQuery, (snapshot) => {
      setBookings(snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as BookingDoc) })));
    });
  }, [tenantId, user]);

  useEffect(() => {
    return onSnapshot(collection(db, "tenants", tenantId, "classTypes"), (snapshot) => {
      const next: Record<string, ClassTypeDoc> = {};
      snapshot.docs.forEach((d) => (next[d.id] = d.data() as ClassTypeDoc));
      setClassTypes(next);
    });
  }, [tenantId]);

  useEffect(() => {
    return onSnapshot(collection(db, "tenants", tenantId, "instructors"), (snapshot) => {
      const next: Record<string, InstructorDoc> = {};
      snapshot.docs.forEach((d) => (next[d.id] = d.data() as InstructorDoc));
      setInstructors(next);
    });
  }, [tenantId]);

  // Bookings only carry a scheduleId — fetch whichever schedule docs we don't have
  // cached yet (schedules don't change once created, so a one-time read is enough).
  useEffect(() => {
    const missingIds = [...new Set(bookings.map((b) => b.scheduleId))].filter((id) => !(id in schedules));
    if (missingIds.length === 0) return;

    missingIds.forEach(async (scheduleId) => {
      const snap = await getDoc(doc(db, "tenants", tenantId, "schedules", scheduleId));
      if (snap.exists()) {
        setSchedules((prev) => ({ ...prev, [scheduleId]: snap.data() as ScheduleDoc }));
      }
    });
  }, [bookings, schedules, tenantId]);

  const cancelWindowHours = tenant.settings.cancelWindowHours ?? 0;

  /** Same rule as cancelBookingSession: on time = at least `cancelWindowHours` before the class. */
  function cancelsOnTime(schedule: ScheduleDoc) {
    return schedule.startAt.toMillis() - Date.now() >= cancelWindowHours * 60 * 60 * 1000;
  }

  async function handleCancel(bookingId: string, schedule: ScheduleDoc) {
    const message = cancelsOnTime(schedule)
      ? "¿Cancelar esta reserva? Tu crédito regresa a tu paquete."
      : `Faltan menos de ${hoursLabel(cancelWindowHours)} para tu clase: si cancelas ahora no recuperas tu crédito. ¿Cancelar de todos modos?`;
    if (!window.confirm(message)) return;
    setError(null);
    setCancelingId(bookingId);
    try {
      const cancelBookingSession = httpsCallable(functions, "cancelBookingSession");
      await cancelBookingSession({ bookingId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cancelar la reserva.");
    } finally {
      setCancelingId(null);
    }
  }

  if (!user) {
    return <p className="text-sm text-gray-500">Inicia sesión para ver tus clases.</p>;
  }

  const upcoming = bookings.filter((b) => b.status === "confirmed" || b.status === "pending_payment");
  const history = bookings.filter((b) => b.status !== "confirmed" && b.status !== "pending_payment");
  const visible = tab === "proximas" ? upcoming : history;

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Mis clases</h1>

      <div className="mt-3 inline-flex rounded-md border border-gray-200 bg-white p-0.5 text-sm">
        <button
          onClick={() => setTab("proximas")}
          className={`rounded px-3 py-1 ${tab === "proximas" ? "bg-brand-700 text-white" : "text-gray-600"}`}
        >
          Próximas
        </button>
        <button
          onClick={() => setTab("historial")}
          className={`rounded px-3 py-1 ${tab === "historial" ? "bg-brand-700 text-white" : "text-gray-600"}`}
        >
          Historial
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      <div className="mt-4 space-y-3 pb-4">
        {visible.map((booking) => {
          const schedule = schedules[booking.scheduleId];
          if (!schedule) return null;

          const classType = classTypes[schedule.classTypeId];
          const instructor = instructors[schedule.instructorId];
          const startAt = schedule.startAt.toDate();

          if (tab === "historial") {
            return (
              <div key={booking.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-gray-900">{classType?.name ?? "Clase"}</p>
                  <span className="text-xs font-medium text-gray-500">{historyLabel(booking)}</span>
                </div>
                <p className="mt-0.5 text-sm text-gray-500">
                  {startAt.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" })}
                </p>
              </div>
            );
          }

          return (
            <div key={booking.id} className="space-y-2">
              <ClassCard
                schedule={schedule}
                classType={classType}
                instructor={instructor}
                action={
                  booking.status === "pending_payment" ? (
                    <Link
                      href={`/s/${tenant.slug}/precios${
                        booking.holdPurchaseIntentId ? `?pagar=${booking.holdPurchaseIntentId}` : ""
                      }`}
                      className="shrink-0 rounded-lg bg-amber-50 px-3 py-1.5 text-right text-xs font-semibold text-amber-800"
                    >
                      Apartada
                      <span className="block font-medium opacity-80">Ver mi pago</span>
                    </Link>
                  ) : (
                    <Button
                      variant="secondary"
                      className="px-3 py-1.5 text-xs"
                      disabled={cancelingId === booking.id}
                      onClick={() => handleCancel(booking.id, schedule)}
                    >
                      {cancelingId === booking.id ? "Cancelando..." : "Cancelar"}
                    </Button>
                  )
                }
              />
              {booking.status === "confirmed" && cancelWindowHours > 0 && (
                <p className={`px-1 text-xs ${cancelsOnTime(schedule) ? "text-gray-500" : "font-medium text-amber-700"}`}>
                  {cancelsOnTime(schedule)
                    ? `Cancela sin costo hasta ${hoursLabel(cancelWindowHours)} antes (${cancelDeadline(schedule, cancelWindowHours)}).`
                    : `Ya pasó el límite para cancelar sin costo (${hoursLabel(cancelWindowHours)} antes): si cancelas no recuperas tu crédito.`}
                </p>
              )}
              {isToday(startAt) && booking.status === "confirmed" && (
                <div className="rounded-xl border border-dashed border-gray-300 bg-white p-3 text-center">
                  <p className="text-xs text-gray-500">Código de check-in de hoy</p>
                  <p className="font-mono text-lg font-bold tracking-widest">{booking.id.slice(0, 8).toUpperCase()}</p>
                </div>
              )}
            </div>
          );
        })}

        {visible.length === 0 && (
          <EmptyState
            icon={
              tab === "proximas" ? (
                <CalendarDays className="h-7 w-7" strokeWidth={1.75} />
              ) : (
                <Archive className="h-7 w-7" strokeWidth={1.75} />
              )
            }
            title={tab === "proximas" ? "No tienes clases próximas" : "Sin historial todavía"}
            description={
              tab === "proximas"
                ? "Ve a Reservar para elegir tu próxima clase."
                : "Aquí verás tus clases pasadas y canceladas."
            }
          />
        )}
      </div>
    </div>
  );
}
