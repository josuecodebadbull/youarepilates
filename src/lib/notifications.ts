"use client";

import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, Timestamp, where, writeBatch } from "firebase/firestore";
import {
  AlarmClock,
  CalendarCheck,
  CalendarX,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  Clock,
  CreditCard,
  Gift,
  Hourglass,
  MailWarning,
  Receipt,
  UserPlus,
  Users,
  UserX,
  type LucideIcon,
} from "lucide-react";

import { db } from "@/lib/firebase/client";

/**
 * Notifications module (inbox + push + email). The server decides and sends everything
 * (functions/src/notifications); this mirrors its catalog for labels and preferences.
 * Keep in sync with functions/src/notifications/catalog.ts.
 */

export type NotificationPriority = "critica" | "importante" | "info";
export type StudentTopic = "reservas" | "pagos" | "recompensas";
type StaffRole = "tenant_owner" | "staff" | "instructor";

interface KindDef {
  label: string;
  group: string;
  icon: LucideIcon;
  priority: NotificationPriority;
  push: boolean;
  email: boolean;
  /** Has an email version at all (otherwise the Correo column shows "—"). */
  hasEmail: boolean;
}

export const STUDENT_KINDS = {
  waitlist_promoted: {
    label: "Se liberó tu lugar",
    group: "Reservas",
    icon: CircleArrowUp,
    priority: "critica",
    push: true,
    email: true,
    hasEmail: true,
    topic: "reservas",
  },
  class_canceled: {
    label: "Clase cancelada",
    group: "Reservas",
    icon: CalendarX,
    priority: "critica",
    push: true,
    email: true,
    hasEmail: true,
    topic: "reservas",
  },
  class_reminder: {
    label: "Recordatorio de clase",
    group: "Reservas",
    icon: AlarmClock,
    priority: "importante",
    push: true,
    email: false,
    hasEmail: false,
    topic: "reservas",
  },
  booking_confirmed: {
    label: "Reserva confirmada",
    group: "Reservas",
    icon: CalendarCheck,
    priority: "importante",
    push: false,
    email: true,
    hasEmail: true,
    topic: "reservas",
  },
  hold_expiring: {
    label: "Lugar apartado por vencer",
    group: "Pagos",
    icon: Hourglass,
    priority: "critica",
    push: true,
    email: false,
    hasEmail: false,
    topic: "pagos",
  },
  payment_failed: {
    label: "Pago no confirmado",
    group: "Pagos",
    icon: CircleAlert,
    priority: "critica",
    push: true,
    email: true,
    hasEmail: true,
    topic: "pagos",
  },
  payment_confirmed: {
    label: "Pago confirmado",
    group: "Pagos",
    icon: CircleCheck,
    priority: "importante",
    push: true,
    email: true,
    hasEmail: true,
    topic: "pagos",
  },
  credits_expiring: {
    label: "Créditos por vencer",
    group: "Pagos",
    icon: Clock,
    priority: "importante",
    push: true,
    email: false,
    hasEmail: false,
    topic: "pagos",
  },
  payment_received: {
    label: "Comprobante recibido",
    group: "Pagos",
    icon: Receipt,
    priority: "info",
    push: false,
    email: true,
    hasEmail: true,
    topic: "pagos",
  },
  reward: {
    label: "Recompensas ganadas",
    group: "Recompensas",
    icon: Gift,
    priority: "info",
    push: true,
    email: false,
    hasEmail: false,
    topic: "recompensas",
  },
} as const satisfies Record<string, KindDef & { topic: StudentTopic }>;

export const STAFF_KINDS = {
  receipt_review: {
    label: "Comprobante por revisar",
    group: "Por atender",
    icon: Receipt,
    priority: "critica",
    push: true,
    email: true,
    hasEmail: true,
    roles: ["tenant_owner", "staff"],
    plural: "comprobantes por revisar",
  },
  hold_expiring_admin: {
    label: "Apartado por vencer sin pago",
    group: "Por atender",
    icon: Hourglass,
    priority: "importante",
    push: true,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "apartados por vencer",
  },
  club_prize: {
    label: "Premio Club por entregar",
    group: "Por atender",
    icon: Gift,
    priority: "info",
    push: false,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "premios Club por entregar",
  },
  email_error: {
    label: "Tu correo dejó de enviar",
    group: "Sistema",
    icon: MailWarning,
    priority: "critica",
    push: true,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner"],
    plural: "",
  },
  subscription: {
    label: "Tu suscripción a YouArePilates",
    group: "Sistema",
    icon: CreditCard,
    priority: "critica",
    push: true,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner"],
    plural: "",
  },
  new_booking: {
    label: "Un alumno reservó",
    group: "Operación",
    icon: CalendarCheck,
    priority: "info",
    push: true,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "reservas nuevas",
  },
  booking_canceled: {
    label: "Un alumno canceló a tiempo",
    group: "Operación",
    icon: CalendarX,
    priority: "info",
    push: true,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "cancelaciones",
  },
  late_cancel: {
    label: "Cancelación tardía",
    group: "Operación",
    icon: UserX,
    priority: "info",
    push: false,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "cancelaciones tardías",
  },
  class_full: {
    label: "Clase llena con lista de espera",
    group: "Operación",
    icon: Users,
    priority: "info",
    push: false,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner"],
    plural: "clases llenas",
  },
  new_student: {
    label: "Nuevo registro en la app",
    group: "Operación",
    icon: UserPlus,
    priority: "info",
    push: false,
    email: false,
    hasEmail: false,
    roles: ["tenant_owner", "staff"],
    plural: "registros nuevos",
  },
} as const satisfies Record<string, KindDef & { roles: StaffRole[]; plural: string }>;

export type StudentKind = keyof typeof STUDENT_KINDS;
export type StaffKind = keyof typeof STAFF_KINDS;
export type NotificationKind = StudentKind | StaffKind;

export function kindDef(kind: string): KindDef | undefined {
  return (STUDENT_KINDS as Record<string, KindDef>)[kind] ?? (STAFF_KINDS as Record<string, KindDef>)[kind];
}

export const PRIORITY_LABELS: Record<NotificationPriority, string> = {
  critica: "Crítica",
  importante: "Importante",
  info: "Informativa",
};

export const ROLE_LABELS: Record<StaffRole, string> = {
  tenant_owner: "Dueño(a)",
  staff: "Staff",
  instructor: "Instructor(a)",
};

export interface NotificationDoc {
  audience: "student" | "staff";
  userId: string | null;
  roles: StaffRole[];
  kind: NotificationKind;
  priority: NotificationPriority;
  title: string;
  body: string;
  cta: { label: string; path: string } | null;
  groupKey: string;
  requiresAction: boolean;
  refPath: string | null;
  createdAt: Timestamp;
  readAt: Timestamp | null;
  resolvedAt: Timestamp | null;
}

export interface AppNotification extends NotificationDoc {
  id: string;
}

export interface NotificationSettingsDoc {
  kinds?: Partial<Record<NotificationKind, { push?: boolean; email?: boolean }>>;
  reminder?: "1" | "2" | "night" | "off";
  expiryNoticeDays?: number;
  quietHours?: boolean;
}

export interface StudentNotificationPrefs {
  push?: Partial<Record<StudentTopic, boolean>>;
  email?: boolean;
}

/** Channel state for the preferences table: critical ones are locked to their default. */
export function channelOn(settings: NotificationSettingsDoc, kind: NotificationKind, channel: "push" | "email") {
  const def = kindDef(kind)!;
  if (def.priority === "critica") return def[channel];
  return settings.kinds?.[kind]?.[channel] ?? def[channel];
}

// ── Live data ──

/** Latest 60 inbox entries: a student's own ("student", uid) or a staff role's ("staff", role). */
function useInbox(tenantId: string, audience: "student" | "staff", match: string | undefined) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!match) return;
    const scope = audience === "student" ? where("userId", "==", match) : where("roles", "array-contains", match);
    return onSnapshot(
      query(
        collection(db, "tenants", tenantId, "notifications"),
        where("audience", "==", audience),
        scope,
        orderBy("createdAt", "desc"),
        limit(60),
      ),
      (snap) => {
        setItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as NotificationDoc) })));
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [tenantId, audience, match]);
  return { items, loaded };
}

export function useStudentInbox(tenantId: string, userId: string | undefined) {
  return useInbox(tenantId, "student", userId);
}

/** Staff inbox for the caller's role (a superadmin inside a studio sees the owner's). */
export function useStaffInbox(tenantId: string, role: string | undefined) {
  const asRole = role === "superadmin" ? "tenant_owner" : role;
  return useInbox(tenantId, "staff", asRole && asRole !== "student" ? asRole : undefined);
}

export async function markRead(tenantId: string, items: AppNotification[]) {
  const unread = items.filter((n) => !n.readAt);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  const now = Timestamp.now();
  unread
    .slice(0, 400)
    .forEach((n) => batch.update(doc(db, "tenants", tenantId, "notifications", n.id), { readAt: now }));
  await batch.commit();
}

export function useNotificationSettings(tenantId: string) {
  const [settings, setSettings] = useState<NotificationSettingsDoc>({});
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "tenants", tenantId, "settings", "notifications"),
        (snap) => {
          setSettings((snap.data() as NotificationSettingsDoc | undefined) ?? {});
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [tenantId],
  );
  return { settings, loaded };
}

/** "Hace 20 min", "Ayer", "12 sep". */
export function timeAgo(ts: Timestamp | null, now = Date.now()) {
  if (!ts) return "";
  const minutes = Math.floor((now - ts.toMillis()) / 60000);
  if (minutes < 1) return "Ahora";
  if (minutes < 60) return `Hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Hace ${hours} h`;
  if (hours < 48) return "Ayer";
  return ts.toDate().toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");
}

/** Pending staff tasks collapse by kind: "3 comprobantes por revisar". */
export function groupPending(items: AppNotification[]) {
  const groups: { kind: NotificationKind; items: AppNotification[] }[] = [];
  for (const item of items) {
    const group = groups.find((g) => g.kind === item.kind);
    if (group) group.items.push(item);
    else groups.push({ kind: item.kind, items: [item] });
  }
  return groups;
}
