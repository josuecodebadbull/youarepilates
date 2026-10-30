import type { Timestamp } from "firebase-admin/firestore";

/**
 * Every notification the app sends, with its priority and default channels. The web app
 * mirrors this list in src/lib/notifications.ts — keep both in sync.
 *
 * Priority:
 *   - critica: touches someone's seat, credit or money. Always goes out on its default
 *     channels; neither the studio nor the student can turn it off.
 *   - importante: useful, can be turned off.
 *   - info: inbox by default.
 * The in-app inbox always gets everything; push and email are copies.
 */

export type NotificationPriority = "critica" | "importante" | "info";
export type StaffRole = "tenant_owner" | "staff" | "instructor";

/** What a student can mute per topic (never critical ones). */
export type StudentTopic = "reservas" | "pagos" | "recompensas";

export const STUDENT_KINDS = {
  waitlist_promoted: { priority: "critica", push: true, email: true, topic: "reservas" },
  class_canceled: { priority: "critica", push: true, email: true, topic: "reservas" },
  hold_expiring: { priority: "critica", push: true, email: false, topic: "pagos" },
  payment_failed: { priority: "critica", push: true, email: true, topic: "pagos" },
  class_reminder: { priority: "importante", push: true, email: false, topic: "reservas" },
  booking_confirmed: { priority: "importante", push: false, email: true, topic: "reservas" },
  payment_confirmed: { priority: "importante", push: true, email: true, topic: "pagos" },
  credits_expiring: { priority: "importante", push: true, email: false, topic: "pagos" },
  payment_received: { priority: "info", push: false, email: true, topic: "pagos" },
  reward: { priority: "info", push: true, email: false, topic: "recompensas" },
} as const satisfies Record<
  string,
  { priority: NotificationPriority; push: boolean; email: boolean; topic: StudentTopic }
>;

export const STAFF_KINDS = {
  receipt_review: { priority: "critica", push: true, email: true, roles: ["tenant_owner", "staff"], action: true },
  email_error: { priority: "critica", push: true, email: false, roles: ["tenant_owner"], action: true },
  subscription: { priority: "critica", push: true, email: false, roles: ["tenant_owner"], action: false },
  hold_expiring_admin: {
    priority: "importante",
    push: true,
    email: false,
    roles: ["tenant_owner", "staff"],
    action: true,
  },
  club_prize: { priority: "info", push: false, email: false, roles: ["tenant_owner", "staff"], action: true },
  new_booking: { priority: "info", push: true, email: false, roles: ["tenant_owner", "staff"], action: false },
  booking_canceled: { priority: "info", push: true, email: false, roles: ["tenant_owner", "staff"], action: false },
  late_cancel: { priority: "info", push: false, email: false, roles: ["tenant_owner", "staff"], action: false },
  class_full: { priority: "info", push: false, email: false, roles: ["tenant_owner"], action: false },
  new_student: { priority: "info", push: false, email: false, roles: ["tenant_owner", "staff"], action: false },
} as const satisfies Record<
  string,
  { priority: NotificationPriority; push: boolean; email: boolean; roles: StaffRole[]; action: boolean }
>;

export type StudentKind = keyof typeof STUDENT_KINDS;
export type StaffKind = keyof typeof STAFF_KINDS;
export type NotificationKind = StudentKind | StaffKind;

/** tenants/{t}/settings/notifications — what the studio sends, and how. */
export interface NotificationSettingsDoc {
  /** Per-kind channel overrides (critical kinds ignore these). */
  kinds?: Partial<Record<NotificationKind, { push?: boolean; email?: boolean }>>;
  /** Class reminder: hours before, the night before at 20:00, or off. */
  reminder?: "1" | "2" | "night" | "off";
  /** Days before a package expires to warn the student. */
  expiryNoticeDays?: number;
  /** No staff push 22:00–7:00 (critical ones still go out). */
  quietHours?: boolean;
}

export const DEFAULT_NOTIFICATION_SETTINGS: Required<Omit<NotificationSettingsDoc, "kinds">> = {
  reminder: "2",
  expiryNoticeDays: 3,
  quietHours: true,
};

/** users/{u}.notificationPrefs — a student can only lower the volume, never mute critical ones. */
export interface StudentNotificationPrefs {
  push?: Partial<Record<StudentTopic, boolean>>;
  email?: boolean;
}

/** tenants/{t}/notifications/{id} */
export interface NotificationDoc {
  audience: "student" | "staff";
  /** The student it's for (audience "student"). */
  userId: string | null;
  /** Staff roles that see it (audience "staff"). */
  roles: StaffRole[];
  kind: NotificationKind;
  priority: NotificationPriority;
  title: string;
  body: string;
  /** Deep link inside the app. */
  cta: { label: string; path: string } | null;
  /** Rows with the same key collapse into one in the admin inbox ("5 comprobantes por revisar"). */
  groupKey: string;
  requiresAction: boolean;
  /** The document this is about, to resolve it when the pending thing gets done. */
  refPath: string | null;
  createdAt: Timestamp;
  readAt: Timestamp | null;
  resolvedAt: Timestamp | null;
  delivery: { push: "sent" | "skipped" | "failed"; email: "sent" | "skipped" | "failed" };
  expireAt: Timestamp;
}
