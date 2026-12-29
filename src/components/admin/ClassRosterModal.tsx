"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { Search, UserPlus, X } from "lucide-react";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import type {
  BookingDoc,
  ClassTypeDoc,
  RoomDoc,
  InstructorDoc,
  ScheduleDoc,
  SpotNoteDoc,
  StudentPassDoc,
  UserDoc,
  WaitlistEntryDoc,
} from "@/lib/types/firestore";
import { initials } from "@/lib/admin/data";
import { expiryCoversClass } from "@/lib/passValidity";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { NewStudentForm, type CreatedStudent } from "@/components/admin/NewStudentForm";
import { useToast } from "@/components/admin/Toast";

interface Student extends UserDoc {
  id: string;
}
interface Booking extends BookingDoc {
  id: string;
}
interface WaitlistEntry extends WaitlistEntryDoc {
  id: string;
}

interface ClassRosterModalProps {
  tenantId: string;
  scheduleId: string;
  schedule: ScheduleDoc;
  classType?: ClassTypeDoc;
  instructor?: InstructorDoc;
  onClose: () => void;
}

const OVERRIDE_LABELS: Record<string, string> = {
  no_credits: "sin créditos",
  waiver: "sin responsiva",
  advanced_level: "nivel avanzado sin validar",
};

interface CallableError {
  message?: string;
  details?: { overridable?: boolean };
}

function errorMessage(error: unknown): string {
  return (error as CallableError).message ?? "Ocurrió un error. Intenta de nuevo.";
}

/**
 * Admin view of one class: who is booked, who is waiting, and the counter operations
 * (book a student, cancel a booking). All writes go through the same Cloud Functions the
 * student app uses so capacity and credits stay consistent.
 */
export function ClassRosterModal({
  tenantId,
  scheduleId,
  schedule,
  classType,
  instructor,
  onClose,
}: ClassRosterModalProps) {
  const [students, setStudents] = useState<Student[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [creditsByStudent, setCreditsByStudent] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState(false);
  // The free bed staff tapped on the map: the next student they pick gets it.
  const [selectedSpot, setSelectedSpot] = useState<number | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reserving, setReserving] = useState(false);
  // Staff-only notes on the beds set aside without a student, by bed number.
  const [spotNotes, setSpotNotes] = useState<Record<number, string>>({});

  useEffect(() => {
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "spotNotes"), where("scheduleId", "==", scheduleId)),
      (snap) =>
        setSpotNotes(
          Object.fromEntries(
            snap.docs.map((d) => {
              const { spotNumber, note } = d.data() as SpotNoteDoc;
              return [spotNumber, note];
            }),
          ),
        ),
    );
  }, [tenantId, scheduleId]);

  useEffect(() => {
    return onSnapshot(
      query(
        collection(db, "users"),
        where("tenantId", "==", tenantId),
        where("role", "==", "student"),
        orderBy("displayName"),
      ),
      (snap) => setStudents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as UserDoc) }))),
    );
  }, [tenantId]);

  useEffect(() => {
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "bookings"), where("scheduleId", "==", scheduleId)),
      (snap) => setBookings(snap.docs.map((d) => ({ id: d.id, ...(d.data() as BookingDoc) }))),
    );
  }, [tenantId, scheduleId]);

  useEffect(() => {
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "waitlist"), where("scheduleId", "==", scheduleId)),
      (snap) =>
        setWaitlist(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as WaitlistEntryDoc) }))
            .sort((a, b) => a.position - b.position),
        ),
    );
  }, [tenantId, scheduleId]);

  const classStartMs = schedule.startAt.toMillis();
  useEffect(() => {
    return onSnapshot(
      query(collection(db, "tenants", tenantId, "studentPasses"), where("status", "==", "active")),
      (snap) => {
        const totals: Record<string, number> = {};
        const now = Date.now();
        snap.docs.forEach((d) => {
          const pass = d.data() as StudentPassDoc;
          // Only credits that are still valid on the day of this class.
          if (pass.expiresAt.toMillis() > now && expiryCoversClass(pass.expiresAt.toMillis(), classStartMs)) {
            totals[pass.studentId] = (totals[pass.studentId] ?? 0) + pass.remainingCredits;
          }
        });
        setCreditsByStudent(totals);
      },
    );
  }, [tenantId, classStartMs]);

  const [room, setRoom] = useState<RoomDoc | null>(null);
  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, "tenants", tenantId, "branches", schedule.branchId, "rooms", schedule.roomId)).then((snap) => {
      if (!cancelled) setRoom(snap.exists() ? (snap.data() as RoomDoc) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [tenantId, schedule.branchId, schedule.roomId]);

  const studentsById = useMemo(
    () => Object.fromEntries(students.map((s) => [s.id, s])),
    [students],
  );
  const confirmed = bookings.filter((b) => b.status === "confirmed");
  // Seats held while the student's package payment is reviewed (see Pagos).
  const held = bookings.filter((b) => b.status === "pending_payment");
  const bookedIds = new Set(confirmed.map((b) => b.studentId));
  const isPast = schedule.startAt.toMillis() < Date.now();
  const start = schedule.startAt.toDate();
  const timeOpts = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
  const dayLabel = start.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "short" });
  const subtitle = [
    dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1),
    `${start.toLocaleTimeString("es-MX", timeOpts)}–${schedule.endAt.toDate().toLocaleTimeString("es-MX", timeOpts)}`,
    instructor?.name,
  ]
    .filter(Boolean)
    .join(" · ");
  const bookingBySpot = new Map(
    [...confirmed, ...held].filter((b) => b.spotNumber !== null).map((b) => [b.spotNumber as number, b]),
  );
  const spots = room
    ? [...room.spots].sort((a, b) => a.spotNumber - b.spotNumber).map((sp) => ({
        n: sp.spotNumber,
        blocked: room.blockedSpots.includes(sp.spotNumber),
      }))
    : Array.from({ length: schedule.capacity }, (_, i) => ({ n: i + 1, blocked: false }));
  const canBook = !isPast && schedule.status === "scheduled";
  // Beds set aside without a student: taken for students, still assignable by staff.
  const reservedSpots = new Set(schedule.reservedSpots ?? []);
  const reservedList = [...reservedSpots].filter((n) => !bookingBySpot.has(n)).sort((a, b) => a - b);
  const activeSpot = selectedSpot !== null && !bookingBySpot.has(selectedSpot) ? selectedSpot : null;

  async function setReservation(spotNumber: number, reserved: boolean, note: string) {
    const wasReserved = reservedSpots.has(spotNumber);
    setReserving(true);
    setNotice(null);
    try {
      await httpsCallable<{ scheduleId: string; spotNumber: number; reserved: boolean; note?: string }, unknown>(
        functions,
        "setSpotReservation",
      )({ scheduleId, spotNumber, reserved, ...(reserved ? { note } : {}) });
      setAdding(false);
      setSelectedSpot(null);
      setNotice(
        !reserved
          ? `Cama ${spotNumber} liberada.`
          : wasReserved
            ? `Nota de la cama ${spotNumber} guardada.`
            : `Cama ${spotNumber} apartada. Tus alumnos la ven como ocupada.`,
      );
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setReserving(false);
    }
  }

  return (
    <Modal
      title={classType?.name ?? "Clase"}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        canBook && !adding ? (
          <>
            <button
              onClick={onClose}
              className="h-[50px] rounded-[14px] border border-ink/[0.14] bg-white px-[18px] text-[15px] font-semibold text-ink"
            >
              Cerrar
            </button>
            <button
              onClick={() => setAdding(true)}
              className="flex h-[50px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-ink text-[15px] font-semibold text-white"
            >
              <UserPlus className="h-[18px] w-[18px]" />
              Inscribir alumno
            </button>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-[18px]">
        <div className="flex flex-col gap-2.5">
          <div className="flex justify-between text-[13px]">
            <span className="font-semibold text-ink">Mapa de camas</span>
            <span className="text-ink-soft">
              {schedule.bookedCount} de {schedule.capacity} ocupadas
              {reservedSpots.size > 0 && ` · ${reservedSpots.size} ${reservedSpots.size === 1 ? "apartada" : "apartadas"}`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {spots.map(({ n, blocked }) => {
              const booking = bookingBySpot.get(n);
              const student = booking ? studentsById[booking.studentId] : undefined;
              const selected = selectedSpot === n && !blocked && !booking;
              const reserved = reservedSpots.has(n) && !blocked && !booking;
              const spotNote = reserved ? spotNotes[n] : undefined;
              const label = blocked
                ? "—"
                : booking
                  ? initials(student?.displayName || student?.email || "?")
                  : reserved
                    ? spotNote || "Apartada"
                    : selected
                      ? "Elegida"
                      : "Libre";
              return (
                <button
                  key={n}
                  type="button"
                  title={student?.displayName ?? (reserved ? spotNote || "Apartada sin alumno" : undefined)}
                  disabled={!canBook || blocked || !!booking}
                  onClick={() => {
                    setSelectedSpot(selected ? null : n);
                    setAdding(true);
                  }}
                  className={`flex h-[58px] flex-col items-center justify-center gap-0.5 rounded-[14px] ${
                    blocked
                      ? "bg-[#F3F2EE] text-[#B5B3AD]"
                      : booking?.status === "pending_payment"
                        ? "border-[1.5px] border-dashed border-amber-500 bg-amber-50 text-amber-900"
                        : booking
                          ? "bg-ink text-white"
                          : reserved
                            ? `bg-brand-700 text-white ${selected ? "ring-2 ring-brand-300 ring-offset-2" : ""}`
                            : selected
                              ? "border-[1.5px] border-brand-700 bg-brand-50 text-brand-800"
                              : "border-[1.5px] border-dashed border-brand-300 bg-white text-brand-700"
                  }`}
                >
                  <span className="text-[11px] opacity-70">Cama {n}</span>
                  <span className="max-w-full truncate px-1.5 text-sm font-bold">{label}</span>
                </button>
              );
            })}
          </div>
          {canBook && (
            <p className="text-xs text-ink-soft">
              Toca una cama libre para inscribir a un alumno o apartarla sin alumno.
            </p>
          )}
        </div>

        {notice && (
          <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800">{notice}</p>
        )}

        {adding && (
          <StudentPicker
            tenantId={tenantId}
            scheduleId={scheduleId}
            students={students}
            bookedIds={bookedIds}
            creditsByStudent={creditsByStudent}
            spotNumber={activeSpot}
            spotReserved={activeSpot !== null && reservedSpots.has(activeSpot)}
            spotNote={activeSpot !== null ? spotNotes[activeSpot] ?? "" : ""}
            reserving={reserving}
            onSetReservation={(reserved, note) =>
              activeSpot !== null && void setReservation(activeSpot, reserved, note)
            }
            onClearSpot={() => setSelectedSpot(null)}
            onDone={(message) => {
              setAdding(false);
              setSelectedSpot(null);
              if (message) setNotice(message);
            }}
          />
        )}

        <section>
          <h3 className="mb-2 text-[13px] font-semibold text-ink">Inscritos ({confirmed.length})</h3>
          {confirmed.length === 0 ? (
            <p className="rounded-2xl border-[1.5px] border-dashed border-ink/15 p-4 text-center text-sm text-ink-soft">
              Nadie inscrito todavía.
            </p>
          ) : (
            <ul className="divide-y divide-ink/[0.06] overflow-hidden rounded-2xl border border-ink/[0.08]">
              {confirmed.map((booking) => {
                const student = studentsById[booking.studentId];
                return (
                  <li key={booking.id} className="flex items-center gap-2.5 px-3 py-2.5">
                    <Avatar name={student?.displayName || student?.email || "?"} avatar={student?.avatar} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">
                        {student?.displayName || student?.email || "Alumno"}
                      </p>
                      <p className="text-xs text-ink-soft">
                        {booking.spotNumber !== null ? `Cama ${booking.spotNumber}` : "Sin cama asignada"}
                        {booking.overrides && booking.overrides.length > 0 &&
                          ` · cortesía (${booking.overrides.map((o) => OVERRIDE_LABELS[o] ?? o).join(", ")})`}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      className="h-[34px] rounded-[10px] px-3 py-0 text-xs"
                      onClick={() => setCancelTarget(booking)}
                    >
                      Cancelar
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {reservedList.length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-ink">Apartadas sin alumno ({reservedList.length})</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {reservedList.map((n) => (
                <li key={n} className="flex items-center gap-2.5 rounded-[14px] bg-brand-50 px-3 py-2.5">
                  <span className="shrink-0 font-semibold text-brand-800">Cama {n}</span>
                  <span className={`min-w-0 flex-1 break-words ${spotNotes[n] ? "text-ink" : "text-ink-soft"}`}>
                    {spotNotes[n] || "Sin nota"}
                  </span>
                  {canBook && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSpot(n);
                        setAdding(true);
                      }}
                      className="shrink-0 text-xs font-semibold text-brand-800 underline"
                    >
                      Editar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {held.length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-ink">Apartados · pendientes de pago ({held.length})</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {held.map((booking) => {
                const student = studentsById[booking.studentId];
                return (
                  <li key={booking.id} className="flex items-center gap-2.5 rounded-[14px] bg-amber-50 px-3 py-2.5">
                    <Avatar
                      name={student?.displayName || student?.email || "?"}
                      avatar={student?.avatar}
                      size={32}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">
                        {student?.displayName || student?.email || "Alumno"}
                      </p>
                      <p className="text-xs text-amber-900">
                        {booking.spotNumber !== null ? `Cama ${booking.spotNumber} · ` : ""}Confírmalo en Pagos
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {waitlist.length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-ink">
              Lista de espera ({waitlist.length})
            </h3>
            <ol className="flex flex-col gap-2 text-sm">
              {waitlist.map((entry, index) => {
                const student = studentsById[entry.studentId];
                return (
                  <li key={entry.id} className="flex items-center gap-2.5 rounded-[14px] bg-[#FEF7E6] px-3 py-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-800 text-[11px] font-bold text-white">
                      {index + 1}
                    </span>
                    <span className="font-semibold text-ink">
                      {student?.displayName || student?.email || "Alumno"}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {schedule.status === "scheduled" && schedule.endAt.toMillis() > Date.now() && (
          <CancelClassSection
            scheduleId={scheduleId}
            bookedCount={confirmed.length}
            waitlistCount={waitlist.length}
            requiredCredits={classType?.requiredCredits ?? 1}
            onCanceled={onClose}
          />
        )}
      </div>

      {cancelTarget && (
        <CancelDialog
          booking={cancelTarget}
          studentName={
            studentsById[cancelTarget.studentId]?.displayName ||
            studentsById[cancelTarget.studentId]?.email ||
            "el alumno"
          }
          requiredCredits={classType?.requiredCredits ?? 1}
          onClose={(message) => {
            setCancelTarget(null);
            if (message) setNotice(message);
          }}
        />
      )}
    </Modal>
  );
}

function StudentPicker({
  scheduleId,
  students,
  bookedIds,
  creditsByStudent,
  spotNumber,
  spotReserved,
  spotNote,
  reserving,
  onSetReservation,
  onClearSpot,
  onDone,
}: {
  tenantId: string;
  scheduleId: string;
  students: Student[];
  bookedIds: Set<string>;
  creditsByStudent: Record<string, number>;
  /** The bed picked on the map, or null to book without one. */
  spotNumber: number | null;
  /** Whether that bed is already set aside without a student. */
  spotReserved: boolean;
  /** The note already saved for that bed ("" when none). */
  spotNote: string;
  reserving: boolean;
  /** Sets the picked bed aside without a student (true, also used to save its note) or
   * frees it again (false). */
  onSetReservation: (reserved: boolean, note: string) => void;
  onClearSpot: () => void;
  onDone: (message?: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A restriction the admin must confirm before we retry with override.
  const [pending, setPending] = useState<{ student: Student; reason: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState(spotNote);
  // Picking another bed (or the saved note arriving) resets the draft to that bed's note.
  useEffect(() => setNote(spotNote), [spotNumber, spotNote]);

  const matches = students.filter((s) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return `${s.displayName} ${s.email} ${s.phone}`.toLowerCase().includes(needle);
  });

  async function book(student: Student, override: boolean) {
    setBusyId(student.id);
    setError(null);
    try {
      const bookClassSession = httpsCallable<
        { scheduleId: string; studentId: string; override: boolean; spotNumber?: number },
        { status: "confirmed" | "waitlisted" }
      >(functions, "bookClassSession");
      const { data } = await bookClassSession({
        scheduleId,
        studentId: student.id,
        override,
        ...(spotNumber !== null ? { spotNumber } : {}),
      });
      const name = student.displayName || student.email;
      onDone(
        data.status === "waitlisted"
          ? `${name} entró a la lista de espera (la clase está llena).`
          : spotNumber !== null
            ? `${name} quedó inscrito en la cama ${spotNumber}.`
            : `${name} quedó inscrito.`,
      );
    } catch (err) {
      const callableError = err as CallableError;
      if (callableError.details?.overridable) {
        setPending({ student, reason: errorMessage(err) });
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  if (creating) {
    return (
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
        <p className="mb-3 text-sm font-medium text-gray-900">Nuevo alumno (sin cuenta)</p>
        <NewStudentForm
          submitLabel="Crear e inscribir"
          onCancel={() => setCreating(false)}
          onCreated={(created: CreatedStudent) => {
            setCreating(false);
            // A brand-new profile has no credits, so this will ask to confirm the courtesy.
            void book(
              { ...created, role: "student", tenantId: "", emergencyContact: null, validatedBasicClasses: 0, hasAccount: false },
              false,
            );
          }}
        />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar alumno por nombre, correo o teléfono"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-8 pr-3 text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </div>
        <button
          onClick={() => onDone()}
          aria-label="Cerrar buscador"
          className="rounded-md p-1.5 text-gray-500 hover:bg-gray-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {spotNumber !== null ? (
        <div className="mb-2 flex flex-col gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800">
          <p className="flex items-center justify-between gap-2">
            <span>
              {spotReserved
                ? `La cama ${spotNumber} está apartada. Elige un alumno para asignársela o libérala.`
                : `Se apartará la cama ${spotNumber} para el alumno que elijas.`}
            </span>
            <button onClick={onClearSpot} className="shrink-0 text-xs font-semibold underline">
              Quitar
            </button>
          </p>
          <label className="flex flex-col gap-1 text-xs font-semibold">
            Nota <span className="sr-only">de la cama</span>
            <input
              value={note}
              maxLength={120}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej. Ana López · ClassPass"
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
            <span className="font-normal opacity-80">Opcional. Solo la ve tu equipo, no tus alumnos.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {spotReserved ? (
              <>
                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  disabled={reserving || busyId !== null || note.trim() === spotNote}
                  onClick={() => onSetReservation(true, note)}
                >
                  {reserving ? "..." : "Guardar nota"}
                </Button>
                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  disabled={reserving || busyId !== null}
                  onClick={() => onSetReservation(false, "")}
                >
                  Liberar cama
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                disabled={reserving || busyId !== null}
                onClick={() => onSetReservation(true, note)}
              >
                {reserving ? "..." : "Apartar sin alumno"}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="mb-2 text-xs text-gray-500">
          Sin cama elegida. Toca una cama libre en el mapa si quieres apartarle una.
        </p>
      )}

      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

      {pending && (
        <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{pending.reason}</p>
          <p className="mt-0.5">¿Inscribirlo de todos modos? Quedará marcado como cortesía.</p>
          <div className="mt-2 flex gap-2">
            <Button
              className="px-3 py-1.5 text-xs"
              disabled={busyId !== null}
              onClick={() => {
                const target = pending.student;
                setPending(null);
                void book(target, true);
              }}
            >
              Inscribir de todos modos
            </Button>
            <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setPending(null)}>
              No
            </Button>
          </div>
        </div>
      )}

      <button
        onClick={() => setCreating(true)}
        className="mb-2 flex w-full items-center gap-2 rounded-lg border border-dashed border-gray-300 bg-white p-2.5 text-left text-sm font-medium text-brand-700 hover:bg-gray-50"
      >
        <UserPlus className="h-4 w-4" /> Nuevo alumno sin cuenta
      </button>

      <ul className="max-h-60 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
        {matches.length === 0 && <li className="p-3 text-sm text-gray-500">Sin resultados.</li>}
        {matches.map((student) => {
          const credits = creditsByStudent[student.id] ?? 0;
          const alreadyBooked = bookedIds.has(student.id);
          return (
            <li key={student.id} className="flex items-center gap-3 p-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {student.displayName || student.email}
                </p>
                <p className={`text-xs ${credits > 0 ? "text-gray-500" : "text-amber-700"}`}>
                  {credits} {credits === 1 ? "crédito" : "créditos"} vigentes para esta clase
                </p>
              </div>
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                disabled={alreadyBooked || busyId !== null}
                onClick={() => book(student, false)}
              >
                {alreadyBooked ? "Inscrito" : busyId === student.id ? "..." : "Inscribir"}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CancelDialog({
  booking,
  studentName,
  requiredCredits,
  onClose,
}: {
  booking: Booking;
  studentName: string;
  requiredCredits: number;
  onClose: (message?: string) => void;
}) {
  const [forceRefund, setForceRefund] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasCredit = booking.passUsedId !== "";

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const cancelBookingSession = httpsCallable<
        { bookingId: string; forceRefund: boolean },
        { creditRefunded: boolean }
      >(functions, "cancelBookingSession");
      const { data } = await cancelBookingSession({ bookingId: booking.id, forceRefund });
      onClose(
        `Reserva de ${studentName} cancelada${
          data.creditRefunded ? " y crédito devuelto" : " sin devolver crédito"
        }.`,
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm">
      <p className="font-medium text-red-900">¿Cancelar la reserva de {studentName}?</p>
      {hasCredit ? (
        <label className="mt-2 flex items-start gap-2 text-gray-800">
          <input
            type="checkbox"
            checked={forceRefund}
            onChange={(e) => setForceRefund(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Devolver {requiredCredits} {requiredCredits === 1 ? "crédito" : "créditos"}, aunque ya
            haya pasado la ventana de cancelación
          </span>
        </label>
      ) : (
        <p className="mt-1 text-gray-700">Esta reserva fue de cortesía: no hay crédito que devolver.</p>
      )}
      {error && <p className="mt-2 text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button className="bg-red-700 px-3 py-1.5 text-xs hover:bg-red-800" disabled={busy} onClick={confirm}>
          {busy ? "Cancelando..." : "Sí, cancelar reserva"}
        </Button>
        <Button variant="secondary" className="px-3 py-1.5 text-xs" disabled={busy} onClick={() => onClose()}>
          Volver
        </Button>
      </div>
    </div>
  );
}

/**
 * Cancels the whole class through the `cancelSchedule` function: every booking gets its
 * credits back in full, the waitlist is cleared and students are emailed.
 */
function CancelClassSection({
  scheduleId,
  bookedCount,
  waitlistCount,
  requiredCredits,
  onCanceled,
}: {
  scheduleId: string;
  bookedCount: number;
  waitlistCount: number;
  requiredCredits: number;
  onCanceled: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCancel() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await httpsCallable<
        { scheduleId: string; reason: string },
        { refundedBookings: number; removedFromWaitlist: number }
      >(functions, "cancelSchedule")({ scheduleId, reason });
      toast(
        data.refundedBookings > 0
          ? `Clase cancelada · ${data.refundedBookings} ${data.refundedBookings === 1 ? "crédito devuelto" : "créditos devueltos"}`
          : "Clase cancelada",
      );
      onCanceled();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="border-t border-ink/[0.08] pt-4">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-11 rounded-xl px-4 text-sm font-semibold text-[#B42318] hover:bg-[#FDF3F2]"
        >
          Cancelar clase
        </button>
      </div>
    );
  }

  const affected = bookedCount + waitlistCount;
  return (
    <div className="flex flex-col gap-3 rounded-[18px] border border-[#F4C7C3] bg-[#FDF3F2] p-4">
      <p className="text-sm font-semibold text-[#7A1A12]">¿Cancelar esta clase?</p>
      <ul className="list-disc space-y-1 pl-5 text-[13px] leading-normal text-[#8F2A20]">
        {bookedCount > 0 ? (
          <li>
            {bookedCount} {bookedCount === 1 ? "alumno inscrito recibe" : "alumnos inscritos reciben"} de vuelta{" "}
            {requiredCredits === 1 ? "su crédito" : `sus ${requiredCredits} créditos`}, sin penalización.
          </li>
        ) : (
          <li>No hay alumnos inscritos.</li>
        )}
        {waitlistCount > 0 && (
          <li>
            {waitlistCount} {waitlistCount === 1 ? "persona sale" : "personas salen"} de la lista de espera.
          </li>
        )}
        {affected > 0 && <li>Les avisamos por correo a todos.</li>}
        <li>La clase deja de aparecer en tu horario y en la app. No se puede deshacer.</li>
      </ul>
      {affected > 0 && (
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-[#7A1A12]">
          Motivo para tus alumnos <span className="font-normal text-[#8F2A20]">(opcional)</span>
          <textarea
            rows={2}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ej. La instructora se enfermó. ¡Perdón por el cambio!"
            className="resize-y rounded-xl border border-[#E8A39C] bg-white px-3 py-2 text-sm font-normal text-ink focus:border-red-600 focus:outline-none"
          />
        </label>
      )}
      {error && <p className="text-sm text-[#7A1A12]">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleCancel}
          disabled={busy}
          className="h-11 flex-1 rounded-xl bg-[#B42318] px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? "Cancelando..." : "Sí, cancelar clase"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={busy}
          className="h-11 rounded-xl px-4 text-sm font-semibold text-ink-soft hover:bg-white/60"
        >
          No
        </button>
      </div>
    </div>
  );
}
