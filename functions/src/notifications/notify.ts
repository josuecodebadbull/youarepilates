import { logger } from "firebase-functions/v2";
import { getMessaging } from "firebase-admin/messaging";

import { adminDb, Timestamp } from "../lib/admin";
import { sendEmail } from "../lib/email";
import type { EmailKind, TenantDoc, UserDoc } from "../lib/types";
import { planAllows } from "../platform/plans";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  STAFF_KINDS,
  STUDENT_KINDS,
  type NotificationDoc,
  type NotificationKind,
  type NotificationSettingsDoc,
  type StaffKind,
  type StaffRole,
  type StudentKind,
  type StudentNotificationPrefs,
} from "./catalog";

/**
 * The single way the app notifies someone. Every event first becomes a document in
 * tenants/{t}/notifications (the inbox — the source of truth, so nothing is lost if an
 * email bounces or a phone is offline); push and email are copies sent from it,
 * according to the priority and the studio's + student's preferences.
 *
 * Idempotent by `key`: a retried trigger never notifies twice. Never throws — a failed
 * notification must not break the business flow that caused it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 90;
/** Mexico City: fixed UTC−6 (no DST since 2022). */
const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;

export function cdmxHour(ms = Date.now()) {
  return new Date(ms - CDMX_OFFSET_MS).getUTCHours();
}

export function notificationsRef(tenantId: string) {
  return adminDb.collection("tenants").doc(tenantId).collection("notifications");
}

export function notificationSettingsRef(tenantId: string) {
  return adminDb.collection("tenants").doc(tenantId).collection("settings").doc("notifications");
}

export async function loadNotificationSettings(tenantId: string) {
  const raw = (await notificationSettingsRef(tenantId).get()).data() as NotificationSettingsDoc | undefined;
  return { ...DEFAULT_NOTIFICATION_SETTINGS, ...(raw ?? {}), kinds: raw?.kinds ?? {} };
}

const EMAIL_KIND: Partial<Record<NotificationKind, EmailKind>> = {
  booking_confirmed: "bookingConfirmed",
  waitlist_promoted: "bookingConfirmed",
  payment_received: "paymentReceived",
  payment_confirmed: "paymentResult",
  payment_failed: "paymentResult",
  class_canceled: "classCanceled",
  receipt_review: "ownerAlerts",
};

interface NotifyBase {
  tenantId: string;
  /** Unique per logical notification (e.g. `booking_confirmed:<bookingId>`). */
  key: string;
  title: string;
  body: string;
  cta?: { label: string; path: string } | null;
  refPath?: string | null;
  groupKey?: string;
  /** Email version, for kinds that have one. Without it the email channel is skipped. */
  email?: { subject: string; html: string; replyTo?: string };
  /** Overwrite the same notification (e.g. "clase llena con N en espera" as N grows). */
  refresh?: boolean;
}

export type NotifyStudentInput = NotifyBase & { kind: StudentKind; userId: string };
export type NotifyStaffInput = NotifyBase & { kind: StaffKind };

function docId(key: string) {
  return key.replace(/\//g, "_").slice(0, 400);
}

function isStudentInput(input: NotifyStudentInput | NotifyStaffInput): input is NotifyStudentInput {
  return input.kind in STUDENT_KINDS;
}

export async function notify(input: NotifyStudentInput | NotifyStaffInput): Promise<void> {
  try {
    await deliver(input);
  } catch (err) {
    logger.error("notify failed", { key: input.key, kind: input.kind, err: String(err) });
  }
}

async function deliver(input: NotifyStudentInput | NotifyStaffInput) {
  const { tenantId, kind } = input;
  const ref = notificationsRef(tenantId).doc(docId(input.key));
  const settings = await loadNotificationSettings(tenantId);
  const override = settings.kinds[kind] ?? {};
  const now = Timestamp.now();

  let audience: NotificationDoc["audience"];
  let roles: StaffRole[] = [];
  let userId: string | null = null;
  let push: boolean;
  let email: boolean;
  let requiresAction = false;
  const priority = isStudentInput(input) ? STUDENT_KINDS[input.kind].priority : STAFF_KINDS[input.kind].priority;
  const critical = priority === "critica";

  if (isStudentInput(input)) {
    const def = STUDENT_KINDS[input.kind];
    audience = "student";
    userId = input.userId;
    const user = (await adminDb.collection("users").doc(userId).get()).data() as
      (UserDoc & { notificationPrefs?: StudentNotificationPrefs }) | undefined;
    const prefs = user?.notificationPrefs ?? {};
    push = critical ? def.push : (override.push ?? def.push) && prefs.push?.[def.topic] !== false;
    email = critical ? def.email : (override.email ?? def.email) && prefs.email !== false;
  } else {
    const def = STAFF_KINDS[input.kind];
    audience = "staff";
    roles = [...def.roles];
    requiresAction = def.action;
    push = critical ? def.push : (override.push ?? def.push);
    email = critical ? def.email : (override.email ?? def.email);
    const hour = cdmxHour();
    if (!critical && settings.quietHours && (hour >= 22 || hour < 7)) push = false;
  }
  if (!input.email) email = false;
  // Plan Gratis: the inbox only — push and email copies are a paid feature.
  const tenant = (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc | undefined;
  if (!planAllows(tenant, "notifications")) {
    push = false;
    email = false;
  }

  const doc: NotificationDoc = {
    audience,
    userId,
    roles,
    kind,
    priority,
    title: input.title,
    body: input.body,
    cta: input.cta ?? null,
    groupKey: input.groupKey ?? `${kind}:${new Date(now.toMillis() - CDMX_OFFSET_MS).toISOString().slice(0, 10)}`,
    requiresAction,
    refPath: input.refPath ?? null,
    createdAt: now,
    readAt: null,
    resolvedAt: null,
    delivery: { push: "skipped", email: "skipped" },
    expireAt: Timestamp.fromMillis(now.toMillis() + KEEP_DAYS * DAY_MS),
  };

  if (input.refresh) {
    await ref.set(doc);
  } else {
    try {
      await ref.create(doc);
    } catch {
      return; // already notified (trigger retry / duplicate event)
    }
  }

  // Who receives the copies.
  const recipients =
    audience === "student"
      ? [userId!]
      : (await adminDb.collection("users").where("tenantId", "==", tenantId).where("role", "in", roles).get()).docs.map(
          (d) => d.id,
        );

  const delivery: NotificationDoc["delivery"] = { push: "skipped", email: "skipped" };
  if (push && !input.refresh) {
    delivery.push = await sendPush(tenantId, recipients, {
      title: input.title,
      body: input.body,
      path: input.cta?.path ?? "",
      tag: docId(input.key),
      urgent: critical,
    });
  }
  // A critical student alert that couldn't go by push goes by email if it has one.
  if (!email && critical && audience === "student" && delivery.push !== "sent" && input.email) email = true;

  if (email && input.email && !input.refresh) {
    const users = await adminDb.getAll(...recipients.map((id) => adminDb.collection("users").doc(id)));
    const to = users.map((u) => (u.data() as UserDoc | undefined)?.email ?? "").filter(Boolean);
    const sent = await sendEmail({
      tenantId,
      kind: EMAIL_KIND[kind] ?? "ownerAlerts",
      to,
      subject: input.email.subject,
      html: input.email.html,
      replyTo: input.email.replyTo,
      idempotencyKey: `notify-${tenantId}-${docId(input.key)}`,
      skipKindSwitch: true,
    });
    delivery.email = sent ? "sent" : "failed";
  }
  if (delivery.push !== "skipped" || delivery.email !== "skipped") await ref.update({ delivery });
}

/**
 * Web push (FCM) to every device the recipients registered for this studio. Data-only
 * message: public/sw.js shows it and opens `path` on tap. Dead tokens are removed.
 */
async function sendPush(
  tenantId: string,
  userIds: string[],
  message: { title: string; body: string; path: string; tag: string; urgent: boolean },
): Promise<"sent" | "skipped" | "failed"> {
  const devices = (
    await Promise.all(
      userIds.map((uid) =>
        adminDb.collection("users").doc(uid).collection("devices").where("tenantId", "==", tenantId).get(),
      ),
    )
  ).flatMap((snap) => snap.docs);
  if (devices.length === 0) return "skipped";

  const tokens = devices.map((d) => d.id);
  try {
    const result = await getMessaging().sendEachForMulticast({
      tokens,
      data: { title: message.title, body: message.body, path: message.path, tag: message.tag },
      webpush: { headers: { Urgency: message.urgent ? "high" : "normal", TTL: String(24 * 60 * 60) } },
    });
    await Promise.all(
      result.responses.map((r, i) => {
        const code = r.error?.code ?? "";
        if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
          return devices[i]!.ref.delete();
        }
        return null;
      }),
    );
    return result.successCount > 0 ? "sent" : "failed";
  } catch (err) {
    logger.warn("Push failed", { tenantId, err: String(err) });
    return "failed";
  }
}

/** Marks pending staff notifications about `refPath` as done (the thing got handled elsewhere). */
export async function resolveNotifications(tenantId: string, refPath: string, kind?: StaffKind) {
  try {
    let query = notificationsRef(tenantId).where("refPath", "==", refPath);
    if (kind) query = query.where("kind", "==", kind);
    const snap = await query.get();
    const now = Timestamp.now();
    await Promise.all(
      snap.docs
        .filter((d) => !d.get("resolvedAt"))
        .map((d) => d.ref.update({ resolvedAt: now, readAt: d.get("readAt") ?? now })),
    );
  } catch (err) {
    logger.warn("resolveNotifications failed", { tenantId, refPath, err: String(err) });
  }
}
