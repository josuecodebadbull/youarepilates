"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, doc, getDoc, onSnapshot, orderBy, query, Timestamp, where } from "firebase/firestore";
import { signOut } from "firebase/auth";
import { CalendarX, Check, ChevronLeft, ChevronRight, Clock, Hourglass, Ticket } from "lucide-react";

import { auth, db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useTenant } from "@/lib/tenant/TenantProvider";
import { addDays, getMonday, isSameDay, startOfDay } from "@/lib/calendarDate";
import type {
  BookingDoc,
  BookingStatus,
  ClassLevel,
  ClassTypeDoc,
  InstructorDoc,
  PackageDoc,
  RoomDoc,
  ScheduleDoc,
  StudentPassDoc,
  UserDoc,
  WaitlistEntryDoc,
} from "@/lib/types/firestore";
import { DEFAULT_MIN_BOOKING_HOURS } from "@/lib/types/firestore";
import { LEVEL_LABELS, requiredValidatedClasses } from "@/lib/classLevel";
import { expiryCoversClass } from "@/lib/passValidity";
import { ClassCard } from "@/components/student/ClassCard";
import { DayPicker } from "@/components/student/DayPicker";
import { MonthCalendar } from "@/components/student/MonthCalendar";
import { SpotPicker } from "@/components/student/SpotPicker";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

interface Schedule extends ScheduleDoc {
  id: string;
}

interface BookClassSessionResult {
  bookingId: string;
  status: "confirmed" | "waitlisted" | "held";
  purchaseIntentId?: string;
}

interface MyBooking {
  spot: number | null;
  status: BookingStatus;
  /** For a seat held pending payment: the purchase to finish. */
  intentId: string | null;
}

interface PackageItem extends PackageDoc {
  id: string;
}

type CalendarView = "semana" | "mes";

export default function ClassExplorerPage() {
  const { tenantId, tenant } = useTenant();
  const { user, claims } = useAuth();
  const router = useRouter();

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [classTypes, setClassTypes] = useState<Record<string, ClassTypeDoc>>({});
  const [instructors, setInstructors] = useState<Record<string, InstructorDoc>>({});
  const [view, setView] = useState<CalendarView>("semana");
  const [selectedDay, setSelectedDay] = useState(() => startOfDay(new Date()));
  const [weekStart, setWeekStart] = useState(() => getMonday(new Date()));
  const [monthDate, setMonthDate] = useState(() => startOfDay(new Date()));

  function goToDay(day: Date) {
    setSelectedDay(day);
    setWeekStart(getMonday(day));
    setMonthDate(day);
  }

  const [validatedClasses, setValidatedClasses] = useState(0);
  const [levelFilter, setLevelFilter] = useState<ClassLevel | "todos">("todos");
  const [instructorFilter, setInstructorFilter] = useState<string>("todos");

  const [waiverSigned, setWaiverSigned] = useState<boolean | null>(null);
  const [expandedScheduleId, setExpandedScheduleId] = useState<string | null>(null);
  const [expandedRoom, setExpandedRoom] = useState<RoomDoc | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<number | null>(null);
  const [pendingScheduleId, setPendingScheduleId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // The student's own confirmed bookings (scheduleId → spot) and waitlist entries, so
  // classes they're already in don't offer "Reservar". (The stored waitlist position
  // isn't renumbered as people leave, so it isn't shown.)
  const [myBookings, setMyBookings] = useState<Record<string, MyBooking>>({});
  // Error/notice shown under the class the student was trying to book (not at page top).
  const [rowError, setRowError] = useState<{ scheduleId: string; text: string } | null>(null);
  const [myPasses, setMyPasses] = useState<StudentPassDoc[] | null>(null);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [holdPackageId, setHoldPackageId] = useState<string | null>(null);
  const [myWaitlist, setMyWaitlist] = useState<Record<string, number>>({});

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) {
      setMyBookings({});
      return;
    }
    const mine = query(
      collection(db, "tenants", tenantId, "bookings"),
      where("studentId", "==", uid),
      where("status", "in", ["confirmed", "pending_payment"]),
    );
    return onSnapshot(mine, (snap) => {
      const next: Record<string, MyBooking> = {};
      snap.docs.forEach((d) => {
        const booking = d.data() as BookingDoc;
        next[booking.scheduleId] = {
          spot: booking.spotNumber,
          status: booking.status,
          intentId: booking.holdPurchaseIntentId ?? null,
        };
      });
      setMyBookings(next);
    });
  }, [tenantId, uid]);

  // The student's credits, to tell them up front instead of failing at "Confirmar".
  useEffect(() => {
    if (!uid) {
      setMyPasses(null);
      return;
    }
    const mine = query(
      collection(db, "tenants", tenantId, "studentPasses"),
      where("studentId", "==", uid),
      where("status", "==", "active"),
    );
    return onSnapshot(mine, (snap) => setMyPasses(snap.docs.map((d) => d.data() as StudentPassDoc)));
  }, [tenantId, uid]);

  useEffect(() => {
    const active = query(
      collection(db, "tenants", tenantId, "packages"),
      where("active", "==", true),
      orderBy("price", "asc"),
    );
    return onSnapshot(active, (snap) => setPackages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PackageDoc) }))));
  }, [tenantId]);

  useEffect(() => {
    if (!uid) {
      setMyWaitlist({});
      return;
    }
    const mine = query(collection(db, "tenants", tenantId, "waitlist"), where("studentId", "==", uid));
    return onSnapshot(mine, (snap) => {
      const next: Record<string, number> = {};
      snap.docs.forEach((d) => {
        const entry = d.data() as WaitlistEntryDoc;
        next[entry.scheduleId] = entry.position;
      });
      setMyWaitlist(next);
    });
  }, [tenantId, uid]);

  useEffect(() => {
    const schedulesQuery = query(
      collection(db, "tenants", tenantId, "schedules"),
      where("startAt", ">=", Timestamp.now()),
      where("status", "==", "scheduled"),
      orderBy("startAt", "asc"),
    );
    return onSnapshot(schedulesQuery, (snapshot) => {
      setSchedules(snapshot.docs.map((doc) => ({ id: doc.id, ...(doc.data() as ScheduleDoc) })));
    });
  }, [tenantId]);

  useEffect(() => {
    return onSnapshot(collection(db, "tenants", tenantId, "classTypes"), (snapshot) => {
      const next: Record<string, ClassTypeDoc> = {};
      snapshot.docs.forEach((doc) => {
        next[doc.id] = doc.data() as ClassTypeDoc;
      });
      setClassTypes(next);
    });
  }, [tenantId]);

  useEffect(() => {
    if (!user) {
      setValidatedClasses(0);
      return;
    }
    return onSnapshot(doc(db, "users", user.uid), (snap) => {
      setValidatedClasses((snap.data() as UserDoc | undefined)?.validatedBasicClasses ?? 0);
    });
  }, [user]);

  useEffect(() => {
    return onSnapshot(collection(db, "tenants", tenantId, "instructors"), (snapshot) => {
      const next: Record<string, InstructorDoc> = {};
      snapshot.docs.forEach((doc) => {
        next[doc.id] = doc.data() as InstructorDoc;
      });
      setInstructors(next);
    });
  }, [tenantId]);

  useEffect(() => {
    if (!user) {
      setWaiverSigned(null);
      return;
    }
    const waiverVersion = tenant.waiver?.version ?? 0;
    if (waiverVersion === 0) {
      setWaiverSigned(true);
      return;
    }
    const signatureQuery = query(
      collection(db, "tenants", tenantId, "waiverSignatures"),
      where("studentId", "==", user.uid),
      where("version", "==", waiverVersion),
    );
    return onSnapshot(signatureQuery, (snap) => setWaiverSigned(!snap.empty));
  }, [tenantId, user, tenant.waiver?.version]);

  // Levels the admin chose to hide must not leak through the filter either.
  const visibleLevels = useMemo(() => {
    const levels = new Set<ClassLevel>();
    Object.values(classTypes).forEach((c) => {
      if (c.showLevel !== false) levels.add(c.level);
    });
    return (Object.keys(LEVEL_LABELS) as ClassLevel[]).filter((l) => levels.has(l));
  }, [classTypes]);

  const matchesFilters = useMemo(() => {
    return (s: Schedule) => {
      const classType = classTypes[s.classTypeId];
      if (levelFilter !== "todos" && (classType?.showLevel === false || classType?.level !== levelFilter)) return false;
      if (instructorFilter !== "todos" && s.instructorId !== instructorFilter) return false;
      return true;
    };
  }, [classTypes, levelFilter, instructorFilter]);

  const daySchedules = useMemo(() => {
    return schedules.filter((s) => isSameDay(s.startAt.toDate(), selectedDay) && matchesFilters(s));
  }, [schedules, selectedDay, matchesFilters]);

  // First class (with the current filters) on a later day than the one selected.
  const nextClassDay = useMemo(() => {
    const endOfSelected = new Date(selectedDay);
    endOfSelected.setHours(23, 59, 59, 999);
    const next = schedules.find((s) => s.startAt.toMillis() > endOfSelected.getTime() && matchesFilters(s));
    return next ? startOfDay(next.startAt.toDate()) : null;
  }, [schedules, selectedDay, matchesFilters]);

  // Opening the app on a day with no classes left (e.g. tonight) jumps once to the next
  // day that has some, instead of greeting the student with "No hay clases este día".
  const autoJumped = useRef(false);
  useEffect(() => {
    if (autoJumped.current || schedules.length === 0) return;
    autoJumped.current = true;
    if (daySchedules.length === 0 && nextClassDay) goToDay(nextClassDay);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on the first load of classes
  }, [schedules.length]);

  const daysWithClasses = useMemo(() => {
    const keys = new Set<string>();
    for (const s of schedules) {
      if (!matchesFilters(s)) continue;
      const d = s.startAt.toDate();
      keys.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    }
    return keys;
  }, [schedules, matchesFilters]);

  async function openBookingRow(schedule: Schedule) {
    if (schedule.id in myBookings || schedule.id in myWaitlist) return;
    setRowError(null);
    if (!user) {
      router.push(`/s/${tenant.slug}/login`);
      return;
    }
    if (waiverSigned === false) {
      setMessage("Debes firmar la carta responsiva antes de reservar. Ve a tu Perfil.");
      return;
    }

    if (expandedScheduleId === schedule.id) {
      setExpandedScheduleId(null);
      setExpandedRoom(null);
      setSelectedSpot(null);
      return;
    }

    setMessage(null);
    setSelectedSpot(null);
    setExpandedScheduleId(schedule.id);
    setExpandedRoom(null);

    const roomSnap = await getDoc(
      doc(db, "tenants", tenantId, "branches", schedule.branchId, "rooms", schedule.roomId),
    );
    setExpandedRoom(roomSnap.exists() ? (roomSnap.data() as RoomDoc) : null);
  }

  async function confirmBooking(scheduleId: string, payWithPackageId?: string) {
    setPendingScheduleId(scheduleId);
    setMessage(null);
    setRowError(null);
    try {
      const bookClassSession = httpsCallable<
        { scheduleId: string; spotNumber?: number; payWithPackageId?: string },
        BookClassSessionResult
      >(functions, "bookClassSession");
      const result = await bookClassSession({
        scheduleId,
        ...(selectedSpot !== null ? { spotNumber: selectedSpot } : {}),
        ...(payWithPackageId ? { payWithPackageId } : {}),
      });
      if (result.data.status === "held" && result.data.purchaseIntentId) {
        router.push(`/s/${tenant.slug}/precios?pagar=${result.data.purchaseIntentId}`);
        return;
      }
      setMessage(
        result.data.status === "confirmed" ? "¡Reserva confirmada!" : "Clase llena: quedaste en lista de espera.",
      );
      setExpandedScheduleId(null);
      setExpandedRoom(null);
      setSelectedSpot(null);
    } catch (err) {
      setRowError({
        scheduleId,
        text:
          err instanceof Error && err.message && err.message !== "internal"
            ? err.message
            : "No se pudo reservar. Revisa tu conexión e intenta de nuevo.",
      });
    } finally {
      setPendingScheduleId(null);
    }
  }

  const credits = useMemo(() => {
    const now = Date.now();
    const valid = (myPasses ?? []).filter((p) => p.remainingCredits > 0 && p.expiresAt.toMillis() > now);
    return {
      total: valid.reduce((sum, p) => sum + p.remainingCredits, 0),
      valid,
      nextExpiry: valid.map((p) => p.expiresAt.toDate()).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
    };
  }, [myPasses]);

  const instructorOptions = Object.entries(instructors);

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900">Reserva tu clase</h1>

      {claims && claims.role !== "student" && (
        // Admin and student app share the domain (and the session): say why booking is off.
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="min-w-0 flex-1">
            Estás viendo la app con tu cuenta de <strong>administrador</strong>
            {user?.email ? ` (${user.email})` : ""}. Para reservar, entra con una cuenta de alumno.
          </span>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300"
          >
            Cerrar sesión
          </button>
        </div>
      )}

      <div className="sticky top-0 z-10 -mx-4 mt-3 space-y-2 bg-gray-50 px-4 pb-2 pt-1">
        <div className="flex items-center justify-between gap-2">
          {view === "semana" ? (
            <div className="flex items-center gap-1">
              <button
                onClick={() => goToDay(addDays(selectedDay, -7))}
                aria-label="Semana anterior"
                className="rounded-md p-1 text-gray-500 hover:bg-gray-100"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2} />
              </button>
              <p className="text-xs font-medium capitalize text-ink-soft">
                {weekStart.toLocaleDateString("es-MX", { day: "numeric", month: "short" })} –{" "}
                {addDays(weekStart, 6).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}
              </p>
              <button
                onClick={() => goToDay(addDays(selectedDay, 7))}
                aria-label="Semana siguiente"
                className="rounded-md p-1 text-gray-500 hover:bg-gray-100"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          ) : (
            <span />
          )}

          <div className="inline-flex shrink-0 rounded-md border border-gray-200 bg-white p-0.5 text-xs">
            <button
              onClick={() => setView("semana")}
              className="rounded px-2.5 py-1 font-medium transition-colors"
              style={
                view === "semana" ? { backgroundColor: "var(--tenant-primary)", color: "#fff" } : { color: "#4b5563" }
              }
            >
              Semana
            </button>
            <button
              onClick={() => setView("mes")}
              className="rounded px-2.5 py-1 font-medium transition-colors"
              style={
                view === "mes" ? { backgroundColor: "var(--tenant-primary)", color: "#fff" } : { color: "#4b5563" }
              }
            >
              Mes
            </button>
          </div>
        </div>

        {view === "semana" ? (
          <DayPicker weekStart={weekStart} selected={selectedDay} onSelect={goToDay} />
        ) : (
          <MonthCalendar
            monthDate={monthDate}
            selected={selectedDay}
            onSelect={goToDay}
            onPrevMonth={() => goToDay(new Date(monthDate.getFullYear(), monthDate.getMonth() - 1, 1))}
            onNextMonth={() => goToDay(new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 1))}
            onToday={() => goToDay(startOfDay(new Date()))}
            daysWithClasses={daysWithClasses}
          />
        )}

        <div className="flex gap-2 overflow-x-auto">
          {visibleLevels.length > 0 && (
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as ClassLevel | "todos")}
              className="shrink-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-ink"
            >
              <option value="todos">Todos los niveles</option>
              {visibleLevels.map((value) => (
                <option key={value} value={value}>
                  {LEVEL_LABELS[value]}
                </option>
              ))}
            </select>
          )}

          <select
            value={instructorFilter}
            onChange={(e) => setInstructorFilter(e.target.value)}
            className="shrink-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-ink"
          >
            <option value="todos">Todos los instructores</option>
            {instructorOptions.map(([id, instructor]) => (
              <option key={id} value={id}>
                {instructor.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {waiverSigned === false && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Debes firmar la carta responsiva antes de reservar.{" "}
          <button onClick={() => router.push(`/s/${tenant.slug}/perfil`)} className="font-semibold underline">
            Firmar ahora
          </button>
        </div>
      )}

      {user && claims?.role === "student" && myPasses && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Ticket className="h-5 w-5 shrink-0 text-brand-700" strokeWidth={1.8} />
            <div>
              <p className="text-sm font-semibold text-ink">
                {credits.total} {credits.total === 1 ? "crédito disponible" : "créditos disponibles"}
              </p>
              <p className="text-xs text-ink-soft">
                {credits.total > 0 && credits.nextExpiry
                  ? `El más próximo vence el ${credits.nextExpiry.toLocaleDateString("es-MX", { day: "numeric", month: "short" })}`
                  : "Compra un paquete para reservar, o aparta tu clase y paga después."}
              </p>
            </div>
          </div>
          <Link
            href={`/s/${tenant.slug}/precios`}
            className={`shrink-0 rounded-lg px-3 py-2 text-xs font-semibold ${
              credits.total > 0 ? "text-brand-700 hover:bg-brand-50" : "bg-brand-700 text-white hover:bg-brand-800"
            }`}
          >
            {credits.total > 0 ? "Comprar más" : "Comprar créditos"}
          </Link>
        </div>
      )}

      {message && <p className="mt-3 rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-700">{message}</p>}

      <div className="mt-4 space-y-3 pb-4">
        {daySchedules.map((schedule) => {
          const classType = classTypes[schedule.classTypeId];
          const instructor = instructors[schedule.instructorId];
          const isFull = schedule.bookedCount >= schedule.capacity;
          const isExpanded = expandedScheduleId === schedule.id;
          const mine = myBookings[schedule.id];
          const isBooked = mine?.status === "confirmed";
          const isHeld = mine?.status === "pending_payment";
          const bookedSpot = mine?.spot ?? null;
          const waitlistPosition = myWaitlist[schedule.id];
          const minBookingHours = tenant.settings.minBookingHours ?? DEFAULT_MIN_BOOKING_HOURS;
          const bookingClosed =
            minBookingHours > 0 && schedule.startAt.toMillis() - Date.now() < minBookingHours * 3_600_000;
          const required = classType?.requiredCredits ?? 1;
          // A class is charged from a single pass, which must still be valid that day.
          const classStart = schedule.startAt.toMillis();
          const enoughCredits = credits.valid.filter((p) => p.remainingCredits >= required);
          const canPayWithCredits = enoughCredits.some((p) => expiryCoversClass(p.expiresAt.toMillis(), classStart));
          // They have credits, but every package runs out before this class.
          const expiresBeforeClass =
            !canPayWithCredits && enoughCredits.length > 0
              ? new Date(Math.max(...enoughCredits.map((p) => p.expiresAt.toMillis())))
              : null;
          const bigEnoughPackages = packages.filter((p) => p.creditAmount >= required);
          const holdPackages = bigEnoughPackages.filter((p) =>
            expiryCoversClass(Date.now() + p.validityDays * 86_400_000, classStart),
          );
          const chosenPackageId =
            holdPackageId && holdPackages.some((p) => p.id === holdPackageId) ? holdPackageId : holdPackages[0]?.id;

          return (
            <div key={schedule.id}>
              <ClassCard
                schedule={schedule}
                classType={classType}
                instructor={instructor}
                requirement={(() => {
                  const min = requiredValidatedClasses(classType, tenant.settings.minBasicClassesForAdvanced);
                  return min > 0 ? { min, met: validatedClasses >= min } : undefined;
                })()}
                action={
                  isBooked ? (
                    <Link
                      href={`/s/${tenant.slug}/mis-clases`}
                      className="flex shrink-0 flex-col items-end rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800"
                    >
                      <span className="flex items-center gap-1">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> Reservada
                      </span>
                      {bookedSpot != null && <span className="font-medium opacity-80">Cama {bookedSpot}</span>}
                    </Link>
                  ) : isHeld ? (
                    <Link
                      href={`/s/${tenant.slug}/precios${mine?.intentId ? `?pagar=${mine.intentId}` : ""}`}
                      className="flex shrink-0 flex-col items-end rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
                    >
                      <span className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" strokeWidth={2} /> Apartada
                      </span>
                      <span className="font-medium opacity-80">Falta confirmar tu pago</span>
                    </Link>
                  ) : waitlistPosition !== undefined ? (
                    <span className="flex shrink-0 flex-col items-end rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                      <span className="flex items-center gap-1">
                        <Hourglass className="h-3.5 w-3.5" strokeWidth={2} /> En lista de espera
                      </span>
                      <span className="font-medium opacity-80">Te avisamos si se libera</span>
                    </span>
                  ) : bookingClosed ? (
                    <span className="flex shrink-0 flex-col items-end rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-ink-soft">
                      Reservas cerradas
                      <span className="font-medium opacity-80">Cierran {minBookingHours} h antes</span>
                    </span>
                  ) : (
                    <Button
                      onClick={() => openBookingRow(schedule)}
                      disabled={!!claims && claims.role !== "student"}
                      className="px-3 py-1.5 text-xs"
                    >
                      {isFull ? "Lista de espera" : "Reservar"}
                    </Button>
                  )
                }
              />

              {isExpanded && !mine && waitlistPosition === undefined && (
                <div className="mt-2 rounded-xl border border-gray-200 bg-white p-4">
                  {isFull ? (
                    <p className="text-sm text-ink-soft">
                      Esta clase está llena — al confirmar entras a la lista de espera y te avisaremos si se libera un
                      lugar.
                    </p>
                  ) : expandedRoom ? (
                    <>
                      <p className="mb-2 text-sm font-medium text-ink">Elige tu lugar</p>
                      <SpotPicker
                        spots={expandedRoom.spots}
                        blockedSpots={expandedRoom.blockedSpots}
                        takenSpots={schedule.takenSpots ?? []}
                        selected={selectedSpot}
                        onSelect={setSelectedSpot}
                      />
                    </>
                  ) : (
                    <p className="text-sm text-ink-soft">Cargando lugares disponibles…</p>
                  )}

                  {!isFull && !canPayWithCredits && (
                    <div className="mt-4 rounded-lg bg-amber-50 p-3">
                      {expiresBeforeClass && (
                        <p className="mb-2 text-sm text-amber-900">
                          Tu paquete vence el{" "}
                          {expiresBeforeClass.toLocaleDateString("es-MX", { day: "numeric", month: "long" })}, antes de
                          esta clase. Elige una clase hasta esa fecha o compra otro paquete.
                        </p>
                      )}
                      <p className="text-sm font-semibold text-amber-900">
                        Para confirmar tu reserva, selecciona un paquete o una clase
                      </p>
                      {holdPackages.length > 0 ? (
                        <>
                          <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs text-amber-800">
                            <li>Selecciona tu paquete o clase aquí abajo.</li>
                            <li>Haz tu pago y manda el comprobante.</li>
                            <li>
                              Cuando confirmemos que recibimos tu pago, te avisamos por correo que tu reserva quedó
                              confirmada.
                            </li>
                          </ol>
                          <p className="mt-1.5 text-xs text-amber-800">
                            Mientras tanto te apartamos el lugar (hasta 24 h o hasta que empiece la clase).
                          </p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            {holdPackages.map((pkg) => (
                              <button
                                key={pkg.id}
                                type="button"
                                onClick={() => setHoldPackageId(pkg.id)}
                                className={`rounded-lg border px-3 py-2 text-left text-sm ${
                                  chosenPackageId === pkg.id
                                    ? "border-brand-700 bg-white font-semibold text-brand-800 ring-1 ring-brand-700"
                                    : "border-amber-200 bg-white text-ink"
                                }`}
                              >
                                {pkg.name}
                                <span className="block text-xs font-normal text-ink-soft">
                                  ${pkg.price.toLocaleString("es-MX")} · {pkg.creditAmount}{" "}
                                  {pkg.creditAmount === 1 ? "crédito" : "créditos"}
                                </span>
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="mt-0.5 text-xs text-amber-800">
                          {bigEnoughPackages.length > 0
                            ? "Ningún paquete a la venta alcanza a cubrir la fecha de esta clase. Elige una clase más cercana."
                            : "El estudio no tiene paquetes a la venta todavía. Pregúntales cómo comprar."}
                        </p>
                      )}
                    </div>
                  )}

                  {rowError?.scheduleId === schedule.id && (
                    <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{rowError.text}</p>
                  )}

                  <div className="mt-3 flex gap-2">
                    {!isFull && !canPayWithCredits ? (
                      <Button
                        onClick={() => chosenPackageId && confirmBooking(schedule.id, chosenPackageId)}
                        disabled={pendingScheduleId === schedule.id || !chosenPackageId}
                        className="px-3 py-1.5 text-xs"
                      >
                        {pendingScheduleId === schedule.id ? "Un momento..." : "Continuar al pago"}
                      </Button>
                    ) : (
                      <Button
                        onClick={() => confirmBooking(schedule.id)}
                        disabled={pendingScheduleId === schedule.id}
                        className="px-3 py-1.5 text-xs"
                      >
                        {pendingScheduleId === schedule.id
                          ? "Reservando..."
                          : isFull
                            ? "Unirme a la lista de espera"
                            : "Confirmar reserva"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      className="px-3 py-1.5 text-xs"
                      onClick={() => {
                        setExpandedScheduleId(null);
                        setExpandedRoom(null);
                        setSelectedSpot(null);
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {daySchedules.length === 0 && (
          <EmptyState
            icon={<CalendarX className="h-7 w-7" strokeWidth={1.75} />}
            title="No hay clases este día"
            description={
              nextClassDay
                ? "Hay clases más adelante."
                : "No hay más clases programadas por ahora. Prueba quitando algún filtro."
            }
            action={
              nextClassDay && (
                <Button type="button" onClick={() => goToDay(nextClassDay)}>
                  Ver clases del{" "}
                  {nextClassDay.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "short" })}
                </Button>
              )
            }
          />
        )}
      </div>
    </div>
  );
}
