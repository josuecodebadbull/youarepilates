"use client";

import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { Gem, Gift, RefreshCw, Search, Trash2, Zap } from "lucide-react";

import { db, functions } from "@/lib/firebase/client";
import { httpsCallable } from "@/lib/firebase/callable";
import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  PAYMENT_METHOD_LABELS,
  adjustPassCredits,
  sellAtCounter,
  formatMoney,
  formatShortDate,
  initials,
  useCreditsByStudent,
  type StudentCredits,
} from "@/lib/admin/data";
import type {
  CreditAdjustmentDoc,
  PackageDoc,
  PaymentMethod,
  RewardsSettingsDoc,
  StudentPassDoc,
  UserDoc,
} from "@/lib/types/firestore";
import { methodEarnsRewards, previewRenewal, useRewardsSettings, useStudentPasses } from "@/lib/rewards";
import { Avatar } from "@/components/ui/Avatar";
import { chipClass, sheetInputClass } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { NewStudentForm } from "@/components/admin/NewStudentForm";
import { useToast } from "@/components/admin/Toast";
import { Stepper } from "@/components/admin/ui";

interface Student extends UserDoc {
  id: string;
}
interface PackageItem extends PackageDoc {
  id: string;
}
interface Pass extends StudentPassDoc {
  id: string;
}

type Filter = "todos" | "sin" | "vencer" | "cuenta";

const EXPIRING_DAYS = 7;

const FILTERS: { key: Filter; label: string; test: (s: Student, c?: StudentCredits) => boolean }[] = [
  { key: "todos", label: "Todos", test: () => true },
  { key: "sin", label: "Sin créditos", test: (_, c) => !(c && c.credits > 0) },
  {
    key: "vencer",
    label: "Por vencer",
    test: (_, c) =>
      !!c && c.credits > 0 && !!c.nextExpiry && c.nextExpiry.getTime() - Date.now() < EXPIRING_DAYS * 86_400_000,
  },
  { key: "cuenta", label: "Sin cuenta", test: (s) => s.hasAccount === false },
];

function isFilter(value: string | null): value is Filter {
  return FILTERS.some((f) => f.key === value);
}

export default function AlumnosPage() {
  return (
    <Suspense>
      <AlumnosContent />
    </Suspense>
  );
}

function AlumnosContent() {
  const { tenantId } = useTenant();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [students, setStudents] = useState<Student[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [managingId, setManagingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState(searchParams.get("q") ?? "");
  const [filter, setFilter] = useState<Filter>(() => {
    const initial = searchParams.get("filtro");
    return isFilter(initial) ? initial : "todos";
  });
  const toast = useToast();
  const { byStudent: credits } = useCreditsByStudent(tenantId);

  // Header search / quick actions deep-link here with ?q=, ?filtro= or ?nuevo=1.
  const paramQ = searchParams.get("q");
  const paramFilter = searchParams.get("filtro");
  const wantsNew = searchParams.get("nuevo") === "1";
  useEffect(() => {
    if (paramQ !== null) setQ(paramQ);
    if (isFilter(paramFilter)) setFilter(paramFilter);
    if (wantsNew) setCreating(true);
    if (paramQ !== null || paramFilter !== null || wantsNew) router.replace("/admin/alumnos");
  }, [paramQ, paramFilter, wantsNew, router]);

  useEffect(() => {
    const studentsQuery = query(
      collection(db, "users"),
      where("tenantId", "==", tenantId),
      where("role", "==", "student"),
      orderBy("displayName"),
    );
    return onSnapshot(studentsQuery, (snapshot) => {
      setStudents(snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as UserDoc) })));
      setLoaded(true);
    });
  }, [tenantId]);

  useEffect(() => {
    return onSnapshot(query(collection(db, "tenants", tenantId, "packages"), orderBy("name")), (snap) =>
      setPackages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PackageDoc) }))),
    );
  }, [tenantId]);

  const needle = q.trim().toLowerCase();
  const activeFilter = FILTERS.find((f) => f.key === filter)!;
  const rows = useMemo(
    () =>
      students
        .filter((s) => activeFilter.test(s, credits[s.id]))
        .filter((s) => !needle || `${s.displayName} ${s.email} ${s.phone}`.toLowerCase().includes(needle)),
    [students, credits, activeFilter, needle],
  );

  const managingStudent = managingId ? students.find((s) => s.id === managingId) : undefined;

  return (
    <div className="flex flex-col gap-[18px]">
      <PageHeader
        title="Alumnos"
        description={
          loaded
            ? `${students.length} ${students.length === 1 ? "alumno" : "alumnos"} · toca uno para gestionar sus créditos`
            : "Cargando…"
        }
      />

      <div className="-mt-6 flex h-12 items-center gap-2.5 rounded-[14px] border border-ink/[0.12] bg-white px-3.5 focus-within:border-brand-600">
        <Search className="h-[18px] w-[18px] shrink-0 text-ink-faint" strokeWidth={1.8} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nombre, email o teléfono"
          aria-label="Buscar alumno"
          className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
        />
      </div>

      <div className="no-scrollbar -mx-0.5 flex gap-2 overflow-x-auto px-0.5">
        {FILTERS.map((f) => {
          const count = students.filter((s) => f.test(s, credits[s.id])).length;
          return (
            <button key={f.key} onClick={() => setFilter(f.key)} className={chipClass(filter === f.key)}>
              {f.label}
              <span className="text-xs font-semibold opacity-60">{count}</span>
            </button>
          );
        })}
      </div>

      {loaded && students.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-[22px] border-[1.5px] border-dashed border-ink/15 px-5 py-10 text-center">
          <p className="text-[15px] font-semibold text-ink">Todavía no tienes alumnos</p>
          <p className="max-w-sm text-sm text-ink-soft">
            Agrega a tu primer alumno, o comparte el link de tu app para que se registren solos.
          </p>
          <button
            onClick={() => setCreating(true)}
            className="h-11 rounded-xl bg-ink px-[18px] text-sm font-semibold text-white"
          >
            Agregar mi primer alumno
          </button>
        </div>
      ) : loaded && rows.length === 0 ? (
        <p className="rounded-[22px] border-[1.5px] border-dashed border-ink/15 p-7 text-center text-sm text-ink-soft">
          Sin resultados para esta búsqueda.
        </p>
      ) : (
        <>
          {/* Phones / tablets: tappable list. */}
          <div className="overflow-hidden rounded-[22px] border border-ink/[0.08] bg-white lg:hidden">
            {rows.map((student) => {
              const c = credits[student.id];
              return (
                <button
                  key={student.id}
                  onClick={() => setManagingId(student.id)}
                  className="flex min-h-[68px] w-full items-center gap-3 border-b border-ink/[0.06] px-4 py-3.5 text-left text-ink last:border-b-0 hover:bg-[#FAFAF8]"
                >
                  <StudentAvatar
                    name={student.displayName || student.email}
                    hasCredits={!!c && c.credits > 0}
                    avatar={student.avatar}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <StudentName student={student} className="text-[15px]" />
                    <span className="truncate text-[13px] text-ink-soft">{contactOf(student)}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <CreditsLabel credits={c} />
                    <span className="text-[11px] text-ink-faint">
                      {c && c.credits > 0 && c.nextExpiry ? `Vencen ${formatShortDate(c.nextExpiry)}` : "—"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop: table. */}
          <div className="hidden overflow-hidden rounded-[22px] border border-ink/[0.08] bg-white lg:block">
            <div className="grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_170px] gap-4 border-b border-ink/[0.08] px-5 py-3 text-xs font-semibold uppercase tracking-[0.04em] text-ink-faint">
              <span>Alumno</span>
              <span>Créditos</span>
              <span>Vencen</span>
              <span />
            </div>
            {rows.map((student) => {
              const c = credits[student.id];
              const expiringSoon =
                !!c?.nextExpiry && c.credits > 0 && c.nextExpiry.getTime() - Date.now() < EXPIRING_DAYS * 86_400_000;
              return (
                <div
                  key={student.id}
                  className="grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_170px] items-center gap-4 border-b border-ink/[0.06] px-5 py-3 last:border-b-0"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <StudentAvatar
                      name={student.displayName || student.email}
                      hasCredits={!!c && c.credits > 0}
                      avatar={student.avatar}
                    />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <StudentName student={student} className="text-sm" />
                      <span className="truncate text-xs text-ink-soft">{contactOf(student)}</span>
                    </div>
                  </div>
                  <CreditsLabel credits={c} />
                  <span className={`text-[13px] ${expiringSoon ? "font-semibold text-amber-800" : "text-ink-soft"}`}>
                    {c && c.credits > 0 && c.nextExpiry ? formatShortDate(c.nextExpiry) : "—"}
                  </span>
                  <button
                    onClick={() => setManagingId(student.id)}
                    className="h-9 justify-self-end rounded-[10px] border border-ink/[0.14] bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]"
                  >
                    Gestionar
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {creating && (
        <Modal title="Nuevo alumno" subtitle="Para ventas en mostrador o cortesías" onClose={() => setCreating(false)}>
          <NewStudentForm
            onCreated={(student) => {
              setCreating(false);
              toast("Alumno creado");
              setManagingId(student.id);
            }}
            onCancel={() => setCreating(false)}
          />
        </Modal>
      )}

      {managingStudent && (
        <StudentSheet
          tenantId={tenantId}
          student={managingStudent}
          packages={packages.filter((p) => p.active !== false)}
          accounts={students.filter((s) => s.hasAccount !== false)}
          onClose={() => setManagingId(null)}
        />
      )}
    </div>
  );
}

function contactOf(student: Student) {
  return student.email || student.phone || "Sin datos de contacto";
}

function StudentAvatar({
  name,
  hasCredits,
  avatar,
}: {
  name: string;
  hasCredits: boolean;
  avatar?: UserDoc["avatar"];
}) {
  if (avatar) return <Avatar name={name} avatar={avatar} size={42} />;
  return (
    <span
      className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
        hasCredits ? "bg-brand-50 text-brand-800" : "bg-[#F3F2EE] text-ink-soft"
      }`}
    >
      {initials(name)}
    </span>
  );
}

function StudentName({ student, className }: { student: Student; className: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className={`truncate font-semibold text-ink ${className}`}>{student.displayName || "(sin nombre)"}</span>
      {student.hasAccount === false && (
        <span className="shrink-0 rounded-full bg-amber-100 px-[7px] py-px text-[10px] font-bold text-amber-800">
          Sin cuenta
        </span>
      )}
    </div>
  );
}

function CreditsLabel({ credits }: { credits?: StudentCredits }) {
  const n = credits?.credits ?? 0;
  return (
    <span className={`text-sm font-bold ${n > 0 ? "text-ink" : "text-[#B42318]"}`}>
      {n > 0 ? `${n} ${n === 1 ? "crédito" : "créditos"}` : "Sin créditos"}
    </span>
  );
}

function errorText(err: unknown): string {
  return (err as { message?: string }).message ?? "Ocurrió un error. Intenta de nuevo.";
}

function StudentSheet({
  tenantId,
  student,
  packages,
  accounts,
  onClose,
}: {
  tenantId: string;
  student: Student;
  packages: PackageItem[];
  accounts: Student[];
  onClose: () => void;
}) {
  const [passes, setPasses] = useState<Pass[]>([]);

  useEffect(() => {
    const passesQuery = query(
      collection(db, "tenants", tenantId, "studentPasses"),
      where("studentId", "==", student.id),
      // Depleted ones too, so a pass taken to 0 by mistake can still be corrected.
      where("status", "in", ["active", "depleted"]),
    );
    return onSnapshot(passesQuery, (snapshot) => {
      const now = Date.now();
      setPasses(
        snapshot.docs
          .map((d) => ({ id: d.id, ...(d.data() as StudentPassDoc) }))
          // Expired ones with credits left stay listed so staff can extend their vigencia.
          .filter((p) => p.expiresAt.toMillis() > now || p.remainingCredits > 0)
          .sort((a, b) => a.expiresAt.toMillis() - b.expiresAt.toMillis()),
      );
    });
  }, [tenantId, student.id]);

  const liveNow = Date.now();
  const livePasses = passes.filter((p) => p.expiresAt.toMillis() > liveNow);
  const totalCredits = livePasses.reduce((sum, pass) => sum + pass.remainingCredits, 0);
  const nextExpiry = livePasses
    .filter((p) => p.remainingCredits > 0)
    .map((p) => p.expiresAt.toDate())
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const phoneDigits = (student.phone ?? "").replace(/\D/g, "");

  return (
    <Modal title={student.displayName || student.email || "Alumno"} subtitle={contactOf(student)} onClose={onClose}>
      <div className="flex flex-col gap-[18px]">
        <div className="flex items-end justify-between gap-3 rounded-[20px] bg-ink p-[18px] text-white">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-[0.06em] text-brand-200">Créditos activos</span>
            <span className="font-display text-[44px] font-semibold leading-none">{totalCredits}</span>
          </div>
          <span className="text-right text-[13px] text-white/75">
            {nextExpiry ? `Vencen ${formatShortDate(nextExpiry)}` : "Sin paquete activo"}
          </span>
        </div>

        {passes.length > 0 && (
          <PassesManager tenantId={tenantId} studentId={student.id} passes={passes} packages={packages} />
        )}

        <AddCredits tenantId={tenantId} studentId={student.id} packages={packages} />

        {student.hasAccount === false && <NoAccountTools student={student} accounts={accounts} onLinked={onClose} />}

        {phoneDigits && (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`https://wa.me/${phoneDigits.length === 10 ? `52${phoneDigits}` : phoneDigits}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 items-center justify-center rounded-xl bg-[#F3F2EE] text-sm font-semibold text-ink hover:bg-[#EAE8E3]"
            >
              WhatsApp
            </a>
            <a
              href={`tel:${student.phone}`}
              className="flex h-11 items-center justify-center rounded-xl bg-[#F3F2EE] text-sm font-semibold text-ink hover:bg-[#EAE8E3]"
            >
              Llamar
            </a>
          </div>
        )}

        <DeleteStudent student={student} onDeleted={onClose} />
      </div>
    </Modal>
  );
}

interface DeletionClass {
  className: string;
  startAt: number;
}

/** Mirrors `StudentDeletionPreview` in functions/src/students/studentProfiles.ts. */
interface DeletionPreview {
  bookings: DeletionClass[];
  heldSeats: DeletionClass[];
  waitlist: DeletionClass[];
  pendingPurchases: { packageName: string; price: number }[];
  passes: number;
  unusedCredits: number;
  signatures: number;
  kept: { pastBookings: number; sales: number };
  hasAccount: boolean;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function classLabel({ className, startAt }: DeletionClass) {
  if (!startAt) return className;
  const date = new Date(startAt);
  return `${className} · ${date.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}, ${date.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

/** The preview as the lines staff read before confirming: what goes, and what stays. */
function describeDeletion(preview: DeletionPreview) {
  const groups: { title: string; note: string; items?: string[] }[] = [];
  if (preview.bookings.length > 0) {
    groups.push({
      title: plural(preview.bookings.length, "reserva se cancelará", "reservas se cancelarán"),
      note: "El lugar se libera para la lista de espera o vuelve a quedar disponible.",
      items: preview.bookings.map(classLabel),
    });
  }
  if (preview.heldSeats.length > 0) {
    groups.push({
      title: plural(preview.heldSeats.length, "lugar apartado se liberará", "lugares apartados se liberarán"),
      note: "Estaban apartados en espera de un pago.",
      items: preview.heldSeats.map(classLabel),
    });
  }
  if (preview.waitlist.length > 0) {
    groups.push({
      title: plural(preview.waitlist.length, "lugar en lista de espera se quitará", "lugares en lista de espera se quitarán"),
      note: "Sale de la fila de estas clases.",
      items: preview.waitlist.map(classLabel),
    });
  }
  if (preview.pendingPurchases.length > 0) {
    groups.push({
      title: plural(preview.pendingPurchases.length, "compra pendiente se cancelará", "compras pendientes se cancelarán"),
      note: "Si ya te transfirió, revisa el pago antes de eliminarlo.",
      items: preview.pendingPurchases.map((p) => `${p.packageName} · ${formatMoney(p.price)}`),
    });
  }
  if (preview.passes > 0) {
    groups.push({
      title: plural(preview.passes, "paquete se eliminará", "paquetes se eliminarán"),
      note:
        preview.unusedCredits > 0
          ? `Pierde ${plural(preview.unusedCredits, "crédito", "créditos")} sin usar. No se reembolsa nada automáticamente.`
          : "No le quedan créditos vigentes.",
    });
  }
  if (preview.signatures > 0) {
    groups.push({
      title: plural(preview.signatures, "responsiva firmada se eliminará", "responsivas firmadas se eliminarán"),
      note: "Ya no quedará registro de su firma.",
    });
  }
  if (preview.hasAccount) {
    groups.push({
      title: "Su cuenta de acceso se eliminará",
      note: "Ya no podrá entrar a la app con este correo, a menos que se registre de nuevo.",
    });
  }

  const kept = [
    preview.kept.sales > 0 ? plural(preview.kept.sales, "venta", "ventas") : "",
    preview.kept.pastBookings > 0 ? plural(preview.kept.pastBookings, "reserva anterior", "reservas anteriores") : "",
  ].filter(Boolean);

  return { groups, kept };
}

/**
 * Removes the student from the roster. Nothing blocks it, so the first tap only asks the
 * server what would go with them (bookings, credits, waitlist…) and staff confirm on that.
 */
function DeleteStudent({ student, onDeleted }: { student: Student; onDeleted: () => void }) {
  const toast = useToast();
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = student.displayName || student.email || "este alumno";

  async function loadPreview() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await httpsCallable<{ studentId: string }, DeletionPreview>(
        functions,
        "previewStudentDeletion",
      )({ studentId: student.id });
      setPreview(data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      await httpsCallable(functions, "deleteStudent")({ studentId: student.id });
      toast("Alumno eliminado");
      onDeleted();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const { groups, kept } = preview ? describeDeletion(preview) : { groups: [], kept: [] };

  return (
    <div className="flex flex-col gap-2 border-t border-ink/[0.08] pt-4">
      <button
        onClick={loadPreview}
        disabled={busy}
        className="flex h-11 items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 text-sm font-semibold text-[#B42318] hover:bg-red-100 disabled:opacity-50"
      >
        <Trash2 className="h-4 w-4" strokeWidth={2} />
        {busy && !preview ? "Revisando..." : "Eliminar alumno"}
      </button>
      {error && !preview && <p className="text-sm text-red-600">{error}</p>}

      {preview && (
        <ConfirmDialog title={`¿Eliminar a ${name}?`} onClose={() => !busy && setPreview(null)}>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1">
            <p className="text-[13px] text-ink-soft">Esto es lo que se va a borrar junto con el alumno:</p>
            <ul className="mt-3 flex flex-col gap-2">
              {groups.map((group) => (
                <li key={group.title} className="flex flex-col gap-0.5 rounded-[14px] bg-[#FDF3F2] px-3.5 py-2.5">
                  <span className="text-sm font-semibold text-ink">{group.title}</span>
                  <span className="text-xs text-ink-soft">{group.note}</span>
                  {group.items && (
                    <ul className="mt-1 flex flex-col gap-0.5 text-xs font-medium text-ink">
                      {group.items.map((item, i) => (
                        <li key={i}>· {item}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            {groups.length === 0 && (
              <p className="mt-3 rounded-[14px] bg-[#F7F6F3] px-3.5 py-2.5 text-[13px] text-ink">
                No tiene reservas, paquetes ni compras pendientes. Solo se borrará su perfil.
              </p>
            )}
            <p className="mt-3 text-xs text-ink-soft">
              {kept.length > 0
                ? `Se conserva en tu historial y finanzas: ${kept.join(" y ")}. `
                : "No tiene ventas ni reservas anteriores. "}
              <span className="font-semibold text-[#B42318]">Esta acción no se puede deshacer.</span>
            </p>
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          </div>
          <div className="flex shrink-0 gap-2 p-5 pt-4">
            <button
              onClick={() => setPreview(null)}
              disabled={busy}
              className="h-11 flex-1 rounded-xl bg-[#F3F2EE] text-sm font-semibold text-ink hover:bg-[#EAE8E3] disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              onClick={handleDelete}
              disabled={busy}
              className="h-11 flex-1 rounded-xl bg-[#B42318] text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Eliminando..." : "Sí, eliminar"}
            </button>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * Centered confirmation on top of the student sheet. Rendered in a portal and with its own
 * Escape handling so closing it doesn't also close the sheet underneath.
 */
function ConfirmDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div onClick={onClose} className="absolute inset-0 bg-ink/50" aria-hidden />
      <div
        role="alertdialog"
        aria-modal
        aria-label={title}
        className="relative flex max-h-[85dvh] w-full max-w-[420px] flex-col rounded-3xl bg-white shadow-[0_30px_60px_-20px_rgba(22,24,29,0.45)]"
      >
        <div className="flex shrink-0 items-center gap-3 px-5 pb-3 pt-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-[#B42318]">
            <Trash2 className="h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <h2 className="min-w-0 text-lg font-semibold leading-tight text-ink">{title}</h2>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** yyyy-mm-dd in local time, the format <input type="date"> expects. */
function toDateInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function endOfDay(dateInput: string): Date {
  const [y, m, d] = dateInput.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 23, 59, 59);
}

const ADJUST_REASONS = [
  "Clase tomada antes de registrarse",
  "Corrección de un error",
  "Clase tomada sin reserva en la app",
  "Devolución por cortesía",
  "Extensión de vigencia",
];

/**
 * The student's current passes with a manual "Ajustar" per pass (e.g. a class taken
 * before they were registered), plus the history of those adjustments.
 */
function PassesManager({
  tenantId,
  studentId,
  passes,
  packages,
}: {
  tenantId: string;
  studentId: string;
  passes: Pass[];
  packages: PackageItem[];
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [history, setHistory] = useState<(CreditAdjustmentDoc & { id: string })[]>([]);

  useEffect(() => {
    const mine = query(collection(db, "tenants", tenantId, "creditAdjustments"), where("studentId", "==", studentId));
    return onSnapshot(mine, (snap) =>
      setHistory(
        snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as CreditAdjustmentDoc) }))
          .sort((a, b) => b.at.toMillis() - a.at.toMillis()),
      ),
    );
  }, [tenantId, studentId]);

  const packageName = (pass: Pass) =>
    packages.find((p) => p.id === pass.packageId)?.name ??
    (pass.packageId === "manual" ? "Pase personalizado" : "Paquete");

  return (
    <div className="-mt-1 flex flex-col gap-2">
      <span className="text-[13px] font-semibold text-ink">Paquetes</span>
      <ul className="flex flex-col gap-2">
        {passes.map((pass) =>
          editingId === pass.id ? (
            <AdjustPassForm
              key={pass.id}
              tenantId={tenantId}
              pass={pass}
              packageName={packageName(pass)}
              onDone={() => setEditingId(null)}
            />
          ) : (
            <li key={pass.id} className="flex items-center gap-3 rounded-[14px] border border-ink/[0.08] px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{packageName(pass)}</p>
                <p className="text-xs text-ink-soft">
                  <span className={`font-semibold ${pass.remainingCredits === 0 ? "text-[#B42318]" : "text-ink"}`}>
                    {pass.remainingCredits} de {pass.initialCredits}
                  </span>{" "}
                  créditos ·{" "}
                  {pass.expiresAt.toMillis() > Date.now() ? (
                    `vence ${formatShortDate(pass.expiresAt.toDate())}`
                  ) : (
                    <span className="font-semibold text-[#B42318]">
                      venció {formatShortDate(pass.expiresAt.toDate())}
                    </span>
                  )}
                </p>
              </div>
              <button
                onClick={() => setEditingId(pass.id)}
                className="h-9 shrink-0 rounded-[10px] border border-ink/[0.14] bg-white px-3 text-[13px] font-semibold text-ink hover:bg-[#F7F6F3]"
              >
                Editar
              </button>
            </li>
          ),
        )}
      </ul>

      {history.length > 0 && (
        <details className="rounded-[14px] bg-[#F7F6F3] px-3.5 py-2.5 text-xs text-ink-soft">
          <summary className="cursor-pointer font-semibold text-ink">Historial de ajustes ({history.length})</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {history.map((h) => (
              <li key={h.id}>
                {h.delta !== 0 && (
                  <span className={`font-semibold ${h.delta < 0 ? "text-[#B42318]" : "text-brand-700"}`}>
                    {h.delta > 0 ? `+${h.delta}` : h.delta}{" "}
                  </span>
                )}
                {h.packageName}
                {h.delta !== 0 && ` (${h.before} → ${h.after})`}
                {h.expiresBefore && h.expiresAfter && (
                  <>
                    {" "}
                    · vigencia {formatShortDate(h.expiresBefore.toDate())} → {formatShortDate(h.expiresAfter.toDate())}
                  </>
                )}{" "}
                · {h.reason} · {h.at.toDate().toLocaleDateString("es-MX", { day: "numeric", month: "short" })} por{" "}
                {h.byName}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function AdjustPassForm({
  tenantId,
  pass,
  packageName,
  onDone,
}: {
  tenantId: string;
  pass: Pass;
  packageName: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [remaining, setRemaining] = useState(pass.remainingCredits);
  const [expiryDate, setExpiryDate] = useState(toDateInput(pass.expiresAt.toDate()));
  const [reason, setReason] = useState(ADJUST_REASONS[0]!);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const delta = remaining - pass.remainingCredits;
  // Untouched date keeps the original timestamp; a picked date means the end of that day.
  const expiryChanged = expiryDate !== toDateInput(pass.expiresAt.toDate());
  const newExpiresAt = expiryChanged && expiryDate ? endOfDay(expiryDate) : undefined;
  const unchanged = delta === 0 && !newExpiresAt;

  function pickExpiry(value: string) {
    setExpiryDate(value);
    // The default reason is about credits; a date change deserves its own.
    if (reason === ADJUST_REASONS[0]) setReason("Extensión de vigencia");
  }

  function extendDays(days: number) {
    const now = new Date();
    const from = pass.expiresAt.toDate() > now ? pass.expiresAt.toDate() : now;
    pickExpiry(toDateInput(new Date(from.getTime() + days * 86_400_000)));
  }

  async function handleSave() {
    if (unchanged) return onDone();
    if (!reason.trim()) {
      setError("Escribe el motivo del ajuste.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { id, ...passData } = pass;
      await adjustPassCredits({
        tenantId,
        passId: id,
        pass: passData,
        packageName,
        newRemaining: remaining,
        newExpiresAt,
        reason,
      });
      toast(
        `${packageName}: ${remaining} de ${pass.initialCredits} créditos${newExpiresAt ? ` · vence ${formatShortDate(newExpiresAt)}` : ""}`,
      );
      onDone();
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
      setSaving(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-[14px] border-[1.5px] border-brand-700 bg-brand-50/40 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{packageName}</p>
          <p className="text-xs text-ink-soft">Créditos que le quedan (de {pass.initialCredits})</p>
        </div>
        <Stepper
          label="créditos"
          value={remaining}
          onDecrement={() => setRemaining((n) => Math.max(0, n - 1))}
          onIncrement={() => setRemaining((n) => Math.min(pass.initialCredits, n + 1))}
        />
      </div>

      {delta !== 0 && (
        <p className={`text-xs font-semibold ${delta < 0 ? "text-[#B42318]" : "text-brand-700"}`}>
          {delta < 0 ? `Se descontarán ${-delta}` : `Se devolverán ${delta}`}{" "}
          {Math.abs(delta) === 1 ? "crédito" : "créditos"} ({pass.remainingCredits} → {remaining})
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-ink">Vigencia (vence el)</span>
        <input
          type="date"
          value={expiryDate}
          onChange={(e) => pickExpiry(e.target.value)}
          className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3 text-sm text-ink focus:border-brand-600 focus:outline-none"
        />
        <div className="flex flex-wrap gap-1.5">
          {[7, 15, 30].map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => extendDays(days)}
              className="rounded-full border border-ink/[0.12] bg-white px-2.5 py-1 text-xs font-semibold text-ink"
            >
              +{days} días
            </button>
          ))}
        </div>
        {pass.expiresAt.toMillis() <= Date.now() && !newExpiresAt && (
          <p className="text-xs text-[#B42318]">Este paquete ya venció. Elige una nueva fecha para reactivarlo.</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-ink">Motivo</span>
        <div className="flex flex-wrap gap-1.5">
          {ADJUST_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReason(r)}
              className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${
                reason === r ? "border-ink bg-ink text-white" : "border-ink/[0.12] bg-white text-ink"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={140}
          placeholder="O escribe el motivo"
          className="h-10 rounded-xl border border-ink/[0.14] bg-white px-3 text-sm text-ink focus:border-brand-600 focus:outline-none"
        />
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={saving || unchanged}
          className="h-10 flex-1 rounded-xl bg-brand-700 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
        >
          {saving ? "Guardando..." : "Guardar cambios"}
        </button>
        <button
          onClick={onDone}
          disabled={saving}
          className="h-10 rounded-xl px-4 text-sm font-semibold text-ink-soft hover:bg-white"
        >
          Cancelar
        </button>
      </div>
    </li>
  );
}

/**
 * Front-desk sale: pick a package (or a custom pass), say how much was charged and how,
 * and it creates the pass plus its entry in the finance ledger.
 */
function AddCredits({
  tenantId,
  studentId,
  packages,
}: {
  tenantId: string;
  studentId: string;
  packages: PackageItem[];
}) {
  const toast = useToast();
  const [packageId, setPackageId] = useState<string>(packages[0]?.id ?? "custom");
  const [customCredits, setCustomCredits] = useState(1);
  const [customValidityDays, setCustomValidityDays] = useState(30);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [amount, setAmount] = useState<number | "">(packages[0]?.price ?? "");
  /** The front desk typed the amount; otherwise it follows the suggested (rewards) price. */
  const [amountTouched, setAmountTouched] = useState(false);
  const { settings: rewards } = useRewardsSettings(tenantId);
  const { passes: allPasses } = useStudentPasses(tenantId, studentId);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branchId, setBranchId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return onSnapshot(query(collection(db, "tenants", tenantId, "branches"), orderBy("name")), (snap) => {
      const next = snap.docs.map((d) => ({ id: d.id, name: (d.data() as { name: string }).name }));
      setBranches(next);
      setBranchId((current) => current || next[0]?.id || "");
    });
  }, [tenantId]);

  const selectedPackage = packages.find((p) => p.id === packageId);
  const creditAmount = selectedPackage?.creditAmount ?? customCredits;
  const isCourtesy = method === "courtesy";
  // Preview only — the server recomputes the rewards when it creates the pass.
  // Card and courtesy sales don't take part in rewards: list price, no Flow/Ritmo/Club.
  const earnsRewards = methodEarnsRewards(method);
  const preview = selectedPackage && earnsRewards ? previewRenewal(rewards, allPasses, selectedPackage) : null;
  const suggestedPrice = preview?.price ?? selectedPackage?.price;

  useEffect(() => {
    if (!amountTouched && suggestedPrice !== undefined) setAmount(suggestedPrice);
  }, [suggestedPrice, amountTouched]);

  function pickPackage(id: string) {
    setPackageId(id);
    setAmountTouched(false);
    const pkg = packages.find((p) => p.id === id);
    setAmount(pkg ? (earnsRewards ? previewRenewal(rewards, allPasses, pkg).price : pkg.price) : "");
  }

  async function handleAdd() {
    if (!isCourtesy && amount === "") {
      setError("Escribe cuánto cobraste, o marca la venta como cortesía.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await sellAtCounter({
        studentId,
        packageId: selectedPackage?.id ?? "manual",
        ...(selectedPackage ? {} : { custom: { credits: creditAmount, validityDays: customValidityDays } }),
        amount: isCourtesy ? null : !selectedPackage || amountTouched ? Number(amount) : null,
        method,
        branchId: branchId || null,
      });
      const total = creditAmount + result.bonusCredits;
      const extras = [
        result.bonusCredits ? `+${result.bonusCredits} bonus Ritmo` : "",
        result.flowDiscount && !isCourtesy ? `Flow −${formatMoney(result.flowDiscount)}` : "",
        result.clubCycle !== null && result.clubCycle === rewards.club.cycles
          ? `¡Club completo! Entrega: ${rewards.club.reward}`
          : "",
      ].filter(Boolean);
      toast(
        `${total} ${total === 1 ? "crédito agregado" : "créditos agregados"}${
          isCourtesy ? " · cortesía" : ` · ${formatMoney(result.amount)}`
        }${extras.length ? ` · ${extras.join(" · ")}` : ""}`,
      );
      setAmountTouched(false);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "No se pudo guardar. Revisa tu conexión e intenta de nuevo.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const tileClass = (selected: boolean) =>
    `flex min-h-[62px] flex-col items-start justify-center gap-0.5 rounded-[14px] px-3 py-2.5 text-left ${
      selected
        ? "border-[1.5px] border-brand-700 bg-brand-50 text-brand-800"
        : "border border-ink/[0.12] bg-white text-ink"
    }`;

  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[13px] font-semibold text-ink">Dar créditos</span>
      <div className="grid grid-cols-2 gap-2">
        {packages.map((pkg) => (
          <button key={pkg.id} onClick={() => pickPackage(pkg.id)} className={tileClass(packageId === pkg.id)}>
            <span className="text-sm font-semibold">{pkg.name}</span>
            <span className="text-xs opacity-75">
              {formatMoney(pkg.price)} · {pkg.validityDays} días
            </span>
          </button>
        ))}
        <button onClick={() => pickPackage("custom")} className={tileClass(packageId === "custom")}>
          <span className="text-sm font-semibold">Personalizado</span>
          <span className="text-xs opacity-75">Cortesía o pase manual</span>
        </button>
      </div>

      {packageId === "custom" && (
        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
            Créditos
            <input
              type="number"
              min={1}
              value={customCredits}
              onChange={(e) => setCustomCredits(Math.max(1, Number(e.target.value)))}
              className={sheetInputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
            Vigencia (días)
            <input
              type="number"
              min={1}
              value={customValidityDays}
              onChange={(e) => setCustomValidityDays(Math.max(1, Number(e.target.value)))}
              className={sheetInputClass}
            />
          </label>
        </div>
      )}

      {preview && <RewardsPreview preview={preview} rewards={rewards} listPrice={selectedPackage!.price} />}
      {method === "card" && selectedPackage && anyRewardActive(rewards) && (
        <p className="rounded-xl bg-[#F3F2EE] px-3 py-2 text-[13px] text-ink-soft">
          Con tarjeta no aplican recompensas: se cobra el precio completo y este paquete no cuenta para Ritmo, Flow ni
          Club.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-semibold text-ink">¿Cómo pagó?</span>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
            <button key={m} type="button" onClick={() => setMethod(m)} className={chipClass(method === m)}>
              {PAYMENT_METHOD_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      <div className={`grid gap-2.5 ${branches.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
        {!isCourtesy && (
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
            Cobrado
            <span className="flex h-12 items-center overflow-hidden rounded-xl border border-ink/[0.14] bg-white focus-within:border-brand-600">
              <span className="pl-3.5 pr-1 font-semibold text-ink-faint">$</span>
              <input
                type="number"
                min={0}
                value={amount}
                onChange={(e) => {
                  setAmountTouched(true);
                  setAmount(e.target.value === "" ? "" : Math.max(0, Number(e.target.value)));
                }}
                placeholder="0"
                className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
              />
            </span>
          </label>
        )}
        {branches.length > 1 && (
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink">
            Sede
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={sheetInputClass}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        onClick={handleAdd}
        disabled={submitting}
        className="h-[50px] rounded-[14px] bg-brand-700 text-[15px] font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
      >
        {submitting
          ? "Guardando..."
          : `Agregar ${creditAmount} ${creditAmount === 1 ? "crédito" : "créditos"}${
              isCourtesy ? " (cortesía)" : amount !== "" ? ` · ${formatMoney(Number(amount))}` : ""
            }`}
      </button>
    </div>
  );
}

function anyRewardActive(rewards: RewardsSettingsDoc) {
  return rewards.ritmo.enabled || rewards.flow.enabled || rewards.club.enabled;
}

/** What this sale will give the student, from the studio's reward campaigns. */
function RewardsPreview({
  preview,
  rewards,
  listPrice,
}: {
  preview: ReturnType<typeof previewRenewal>;
  rewards: RewardsSettingsDoc;
  listPrice: number;
}) {
  const lines: { icon: typeof Zap; text: string; tone: string }[] = [];
  if (preview.discount > 0) {
    lines.push({
      icon: RefreshCw,
      tone: "text-[#78350f] bg-[#fffbeb]",
      text: `${rewards.flow.name}: renueva a tiempo → ${formatMoney(listPrice)} − ${formatMoney(preview.discount)} = ${formatMoney(preview.price)}`,
    });
  }
  if (preview.bonus > 0) {
    lines.push({
      icon: Zap,
      tone: "text-brand-800 bg-brand-50",
      text: `${rewards.ritmo.name}: +${preview.bonus} ${preview.bonus === 1 ? "clase bonus" : "clases bonus"} en este paquete`,
    });
  }
  if (preview.nextClubCycle !== null) {
    const done = preview.nextClubCycle === rewards.club.cycles;
    lines.push({
      icon: done ? Gift : Gem,
      tone: "text-[#6d28d9] bg-[#f3e8ff]",
      text: done
        ? `${rewards.club.name}: ¡completa el club! Entrégale ${rewards.club.reward}`
        : preview.clubResets
          ? `${rewards.club.name}: su paquete venció, el conteo vuelve a 1 de ${rewards.club.cycles}`
          : `${rewards.club.name}: paquete ${preview.nextClubCycle} de ${rewards.club.cycles}`,
    });
  }
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {lines.map(({ icon: Icon, text, tone }) => (
        <li key={text} className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold ${tone}`}>
          <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Tools that only make sense for a student the studio created by hand. */
function NoAccountTools({
  student,
  accounts,
  onLinked,
}: {
  student: Student;
  accounts: Student[];
  onLinked: () => void;
}) {
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    const target = accounts.find((a) => a.id === accountId);
    if (!target) return;
    const name = target.displayName || target.email;
    if (
      !window.confirm(
        `Se moverán las reservas, créditos e historial de ${student.displayName} a la cuenta de ${name}, y este perfil se eliminará. ¿Continuar?`,
      )
    ) {
      return;
    }
    await run(async () => {
      await httpsCallable(functions, "linkStudentProfile")({ profileId: student.id, accountId });
      onLinked();
      return "Vinculado.";
    });
  }

  const amberButton =
    "h-[42px] rounded-xl border border-amber-800/30 bg-white px-3 text-[13px] font-semibold text-amber-900 disabled:opacity-50";

  return (
    <div className="flex flex-col gap-2.5 rounded-[18px] bg-[#FEF7E6] p-4">
      <p className="text-sm font-semibold text-amber-900">Este alumno no tiene cuenta</p>
      <p className="text-[13px] leading-normal text-amber-800">
        Si ya se registró en la app, vincula su cuenta para conservar reservas y créditos.
      </p>
      <div className="flex gap-2">
        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          aria-label="Cuenta a vincular"
          className="h-[42px] min-w-0 flex-1 rounded-xl border border-amber-800/30 bg-white px-3 text-[13px] text-ink"
        >
          <option value="">Elige su cuenta registrada…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName || "(sin nombre)"} · {a.email}
            </option>
          ))}
        </select>
        <button className={amberButton} disabled={!accountId || busy} onClick={link}>
          Vincular
        </button>
      </div>
      <button
        className={amberButton}
        disabled={busy}
        onClick={() =>
          run(async () => {
            const { data } = await httpsCallable<{ studentId: string }, { alreadySigned: boolean }>(
              functions,
              "recordPaperWaiver",
            )({ studentId: student.id });
            return data.alreadySigned
              ? "Ya tenía la responsiva vigente registrada."
              : "Responsiva firmada en papel registrada.";
          })
        }
      >
        Registrar responsiva en papel
      </button>
      {message && <p className="text-sm text-brand-800">{message}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
