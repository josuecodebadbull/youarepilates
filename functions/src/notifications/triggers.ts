import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";

import { adminDb, Timestamp } from "../lib/admin";
import { EMAIL_SECRETS, formatMoney } from "../lib/email";
import type {
  BookingDoc,
  PurchaseIntentDoc,
  RewardEventDoc,
  RewardsSettingsDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
  UserDoc,
  WaitlistEntryDoc,
} from "../lib/types";
import { describeClass } from "./emails";
import { cdmxHour, loadNotificationSettings, notificationsRef, notify, resolveNotifications } from "./notify";

/**
 * Notifications that don't come from an email we already sent: rewards, operations
 * alerts for the studio, and the scheduled ones (reminders, expirations). All go through
 * notify(), which writes the inbox entry and decides push/email.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CDMX_OFFSET_MS = 6 * HOUR_MS;
const OPTIONS = { region: "us-central1", secrets: EMAIL_SECRETS };

type Maybe<T> = T & { demo?: boolean };

async function loadTenant(tenantId: string) {
  return (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc | undefined;
}

// ── Rewards → student celebration + "premio por entregar" for the front desk ──

export const onRewardEventWritten = onDocumentWritten(
  { ...OPTIONS, document: "tenants/{tenantId}/rewardEvents/{eventId}" },
  async (event) => {
    const { tenantId, eventId } = event.params as { tenantId: string; eventId: string };
    const before = event.data?.before.data() as RewardEventDoc | undefined;
    const after = event.data?.after.data() as RewardEventDoc | undefined;
    const refPath = `tenants/${tenantId}/rewardEvents/${eventId}`;

    // Prize handed over → the pending task is done.
    if (before && after?.kind === "club_completed" && !before.deliveredAt && after.deliveredAt) {
      await resolveNotifications(tenantId, refPath, "club_prize");
      return;
    }
    if (before || !after) return;

    const tenant = await loadTenant(tenantId);
    if (!tenant) return;
    const premios = { label: "Ver recompensas", path: `/s/${tenant.slug}/premios` };
    const credits = (n: number) => (n === 1 ? "1 clase bonus" : `${n} clases bonus`);
    const base = {
      tenantId,
      kind: "reward" as const,
      userId: after.studentId,
      key: `reward:${eventId}`,
      cta: premios,
      refPath,
    };

    switch (after.kind) {
      case "ritmo_earned":
        await notify({
          ...base,
          title: "¡Reto Ritmo cumplido!",
          body: `Ganaste ${credits(after.value)} para tu siguiente paquete.`,
        });
        break;
      case "ritmo_applied":
        await notify({
          ...base,
          title: `+${credits(after.value)}`,
          body: "Ya está sumada a tu nuevo paquete. ¡A seguir con ese ritmo!",
        });
        break;
      case "flow_discount":
        await notify({
          ...base,
          title: `¡Ahorraste ${formatMoney(after.value)}!`,
          body: `Renovaste a tiempo y te aplicamos el ${after.label}.`,
        });
        break;
      case "club_completed": {
        const [clubName, reward] = after.label.split(" · ");
        await notify({
          ...base,
          title: `¡Completaste el ${clubName}!`,
          body: `Recoge tus ${reward ?? "premio"} en recepción.`,
        });
        const student = (await adminDb.collection("users").doc(after.studentId).get()).data() as UserDoc | undefined;
        await notify({
          tenantId,
          kind: "club_prize",
          key: `club_prize:${eventId}`,
          title: "Premio Club por entregar",
          body: `${student?.displayName || "Alumno"} completó el ${clubName} · ${reward ?? "premio"}`,
          cta: { label: "Marcar entregado", path: "/admin/recompensas" },
          refPath,
        });
        break;
      }
      case "club_reset":
        await notify({
          ...base,
          title: "Empiezas de nuevo",
          body: `Tu paquete venció antes de renovar, así que ${after.label} vuelve al paquete 1. ¡Tú puedes!`,
        });
        break;
      default:
        break;
    }
  },
);

// ── Studio operations ──

/** A student canceled inside the penalty window. */
/**
 * A student canceled: "Cancelación" (on time) or "Cancelación tardía" for the staff.
 * (The name is historical — it now covers both.)
 */
export const onBookingCanceledLate = onDocumentUpdated(
  { ...OPTIONS, document: "tenants/{tenantId}/bookings/{bookingId}" },
  async (event) => {
    const before = event.data?.before.data() as BookingDoc | undefined;
    const after = event.data?.after.data() as BookingDoc | undefined;
    if (!before || !after || before.status === after.status) return;
    if (after.status !== "canceled" && after.status !== "canceled_late") return;
    // Canceled from the panel (one booking, or the whole class): the staff already knows.
    if (after.canceledByStudio || (after.canceledBy && after.canceledBy !== after.studentId)) return;
    const { tenantId, bookingId } = event.params as { tenantId: string; bookingId: string };
    if (after.status === "canceled") {
      await notifyOnTimeCancel(tenantId, bookingId, after);
      return;
    }
    const [student, scheduleSnap, tenant] = await Promise.all([
      adminDb.collection("users").doc(after.studentId).get(),
      adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(after.scheduleId).get(),
      loadTenant(tenantId),
    ]);
    const schedule = scheduleSnap.data() as ScheduleDoc | undefined;
    if (!schedule || !tenant) return;
    const info = await describeClass(tenantId, schedule);
    const hours = Math.max(
      0,
      Math.round((schedule.startAt.toMillis() - (after.canceledAt?.toMillis() ?? Date.now())) / HOUR_MS),
    );
    await notify({
      tenantId,
      kind: "late_cancel",
      key: `late_cancel:${bookingId}`,
      title: "Cancelación tardía",
      body: `${(student.data() as UserDoc | undefined)?.displayName || "Alumno"} canceló ${info.className} ${info.timeLabel} con ${
        hours === 0 ? "menos de 1 h" : `${hours} h`
      } de anticipación.${after.passUsedId ? " No se le devolvió el crédito." : ""}`,
      cta: { label: "Ver horario", path: "/admin/horarios" },
      refPath: `tenants/${tenantId}/bookings/${bookingId}`,
    });
  },
);

/** "Un alumno canceló" (with time to spare, credit returned): a seat opened up. */
async function notifyOnTimeCancel(tenantId: string, bookingId: string, booking: BookingDoc) {
  const [student, scheduleSnap] = await Promise.all([
    adminDb.collection("users").doc(booking.studentId).get(),
    adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(booking.scheduleId).get(),
  ]);
  const schedule = scheduleSnap.data() as ScheduleDoc | undefined;
  const user = student.data() as Maybe<UserDoc> | undefined;
  if (!schedule || user?.demo) return;
  const info = await describeClass(tenantId, schedule);
  await notify({
    tenantId,
    kind: "booking_canceled",
    key: `booking_canceled:${bookingId}`,
    title: "Cancelación",
    body: `${user?.displayName || "Un alumno"} canceló ${info.className}, ${info.dateLabel} ${info.timeLabel}. Se liberó un lugar${
      booking.passUsedId ? " y su crédito regresó a su paquete" : ""
    }.`,
    cta: { label: "Ver horario", path: "/admin/horarios" },
    refPath: `tenants/${tenantId}/bookings/${bookingId}`,
  });
}

/** Someone joined a waitlist: the class is full. One row per class, updated as the line grows. */
export const onWaitlistJoined = onDocumentCreated(
  { ...OPTIONS, document: "tenants/{tenantId}/waitlist/{entryId}" },
  async (event) => {
    const entry = event.data?.data() as WaitlistEntryDoc | undefined;
    if (!entry) return;
    const { tenantId } = event.params as { tenantId: string };
    const schedule = (
      await adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(entry.scheduleId).get()
    ).data() as ScheduleDoc | undefined;
    if (!schedule) return;
    const info = await describeClass(tenantId, schedule);
    const waiting = Math.max(1, schedule.waitlistCount);
    await notify({
      tenantId,
      kind: "class_full",
      key: `class_full:${entry.scheduleId}`,
      refresh: true,
      title: `Clase llena con ${waiting} en espera`,
      body: `${info.className} · ${info.dateLabel.toLowerCase()} ${info.timeLabel}. Considera abrir otro horario.`,
      cta: { label: "Ver horario", path: "/admin/horarios" },
      refPath: `tenants/${tenantId}/schedules/${entry.scheduleId}`,
    });
  },
);

/** A student account joined the studio from the app (manual profiles don't count). */
export const onStudentJoined = onDocumentWritten({ ...OPTIONS, document: "users/{userId}" }, async (event) => {
  const before = event.data?.before.data() as Maybe<UserDoc> | undefined;
  const after = event.data?.after.data() as Maybe<UserDoc> | undefined;
  if (!after?.tenantId || before?.tenantId === after.tenantId) return;
  if (after.role !== "student" || after.hasAccount === false || after.demo) return;
  const name = after.displayName || after.email || "Alguien";
  await notify({
    tenantId: after.tenantId,
    kind: "new_student",
    key: `new_student:${event.params.userId}`,
    title: "Nuevo registro en la app",
    body: `${name} creó su cuenta desde la app.`,
    cta: {
      label: "Ver alumno",
      path: `/admin/alumnos?q=${encodeURIComponent(after.displayName || after.email || "")}`,
    },
    refPath: `users/${event.params.userId}`,
  });
});

/** The studio's Gmail stopped sending: its students silently stop getting confirmations. */
export const onEmailConfigChanged = onDocumentWritten(
  { ...OPTIONS, document: "tenants/{tenantId}/emailConfig/settings" },
  async (event) => {
    const { tenantId } = event.params as { tenantId: string };
    const before = event.data?.before.data() as { lastError?: { message: string } | null } | undefined;
    const after = event.data?.after.data() as
      { lastError?: { message: string } | null; connected?: boolean } | undefined;
    const refPath = `tenants/${tenantId}/emailConfig/settings`;
    if (!after?.lastError || !after.connected) {
      if (before?.lastError) await resolveNotifications(tenantId, refPath, "email_error");
      return;
    }
    if (before?.lastError) return; // already reported
    await notify({
      tenantId,
      kind: "email_error",
      key: `email_error:${new Date(Date.now() - CDMX_OFFSET_MS).toISOString().slice(0, 10)}`,
      title: "Tu correo dejó de enviar",
      body: `${after.lastError.message} Tus alumnos no reciben confirmaciones por correo.`,
      cta: { label: "Reconectar", path: "/admin/correos" },
      refPath,
    });
  },
);

/** A held seat stopped being held (paid, rejected or released): its reminder task is done. */
export const onHoldEnded = onDocumentUpdated({ ...OPTIONS, document: "purchaseIntents/{intentId}" }, async (event) => {
  const before = event.data?.before.data() as PurchaseIntentDoc | undefined;
  const after = event.data?.after.data() as PurchaseIntentDoc | undefined;
  if (!before || !after || before.holdStatus !== "held" || after.holdStatus === "held") return;
  await resolveNotifications(after.tenantId, `purchaseIntents/${event.params.intentId}`, "hold_expiring_admin");
});

// ── Scheduled: reminders, expirations, cleanup ──

function cdmxDayStart(ms: number) {
  const local = new Date(ms - CDMX_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + CDMX_OFFSET_MS;
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function classReminders(tenantId: string, tenant: TenantDoc, reminder: string, now: number) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  let from: number;
  let to: number;
  let when: (s: ScheduleDoc, time: string) => string;
  if (reminder === "1" || reminder === "2") {
    const lead = Number(reminder) * HOUR_MS;
    // 20-minute window on a 15-minute job, deduped by key, so drift never skips a class.
    from = now + lead - 20 * 60 * 1000;
    to = now + lead;
    when = () => (reminder === "1" ? "Tu clase es en 1 hora" : "Tu clase es en 2 horas");
  } else if (reminder === "night" && cdmxHour(now) === 20) {
    from = cdmxDayStart(now) + DAY_MS;
    to = from + DAY_MS;
    when = (_s, time) => `Mañana tienes clase a las ${time}`;
  } else {
    return;
  }
  const schedules = (
    await tenantRef
      .collection("schedules")
      .where("startAt", ">", Timestamp.fromMillis(Math.max(from, now)))
      .where("startAt", "<=", Timestamp.fromMillis(to))
      .get()
  ).docs.filter((d) => (d.data() as ScheduleDoc).status === "scheduled");

  for (const group of chunks(schedules, 30)) {
    const bookings = await tenantRef
      .collection("bookings")
      .where(
        "scheduleId",
        "in",
        group.map((d) => d.id),
      )
      .where("status", "==", "confirmed")
      .get();
    for (const doc of bookings.docs) {
      const booking = doc.data() as BookingDoc;
      const schedule = group.find((s) => s.id === booking.scheduleId)!.data() as ScheduleDoc;
      const info = await describeClass(tenantId, schedule);
      await notify({
        tenantId,
        kind: "class_reminder",
        userId: booking.studentId,
        key: `class_reminder:${doc.id}`,
        title: when(schedule, info.timeLabel),
        body: `${info.className} · ${info.timeLabel}${info.instructorName ? ` con ${info.instructorName}` : ""}${
          booking.spotNumber ? ` · Cama ${booking.spotNumber}` : ""
        }. Llega 10 min antes.`,
        cta: { label: "Ver mis clases", path: `/s/${tenant.slug}/mis-clases` },
        refPath: `tenants/${tenantId}/bookings/${doc.id}`,
      });
    }
  }
}

async function creditsExpiring(tenantId: string, tenant: TenantDoc, days: number, now: number) {
  if (cdmxHour(now) !== 10) return; // once a day, mid-morning
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const dayStart = cdmxDayStart(now) + days * DAY_MS;
  const [passes, rewardsSnap] = await Promise.all([
    tenantRef
      .collection("studentPasses")
      .where("expiresAt", ">=", Timestamp.fromMillis(dayStart))
      .where("expiresAt", "<", Timestamp.fromMillis(dayStart + DAY_MS))
      .get(),
    tenantRef.collection("settings").doc("rewards").get(),
  ]);
  const flow = (rewardsSnap.data() as Partial<RewardsSettingsDoc> | undefined)?.flow;
  const dateLabel = new Date(dayStart + 12 * HOUR_MS).toLocaleDateString("es-MX", {
    timeZone: "America/Mexico_City",
    weekday: "long",
  });
  for (const doc of passes.docs) {
    const pass = doc.data() as StudentPassDoc;
    if (pass.status !== "active" || pass.remainingCredits <= 0) continue;
    await notify({
      tenantId,
      kind: "credits_expiring",
      userId: pass.studentId,
      key: `credits_expiring:${doc.id}`,
      title: `Tus créditos vencen en ${days} ${days === 1 ? "día" : "días"}`,
      body: `Te ${pass.remainingCredits === 1 ? "queda 1 clase" : `quedan ${pass.remainingCredits} clases`}. Renueva antes del ${dateLabel}${
        flow?.enabled ? ` y ahorra ${flow.discountPct}% con ${flow.name}` : ""
      }.`,
      cta: { label: "Renovar", path: `/s/${tenant.slug}/precios` },
      refPath: `tenants/${tenantId}/studentPasses/${doc.id}`,
    });
  }
}

async function holdsExpiring(tenantId: string, tenant: TenantDoc, now: number) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const held = (await tenantRef.collection("bookings").where("status", "==", "pending_payment").get()).docs.filter(
    (d) => {
      const at = (d.data() as BookingDoc).holdExpiresAt?.toMillis() ?? 0;
      return at > now && at <= now + 2 * HOUR_MS;
    },
  );
  for (const doc of held) {
    const booking = doc.data() as BookingDoc;
    const intentId = booking.holdPurchaseIntentId;
    if (!intentId) continue;
    const intent = (await adminDb.collection("purchaseIntents").doc(intentId).get()).data() as
      PurchaseIntentDoc | undefined;
    if (!intent || intent.status !== "pending") continue;
    const minutes = Math.max(1, Math.round(((booking.holdExpiresAt?.toMillis() ?? now) - now) / 60000));
    const left = minutes >= 60 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
    const student = (await adminDb.collection("users").doc(booking.studentId).get()).data() as UserDoc | undefined;
    const label = intent.holdLabel ?? "tu clase";
    await notify({
      tenantId,
      kind: "hold_expiring",
      userId: booking.studentId,
      key: `hold_expiring:${doc.id}`,
      title: `Tu lugar apartado vence en ${left}`,
      body: intent.receiptPath
        ? `Ya recibimos tu comprobante; el estudio lo está revisando para confirmar ${label}.`
        : `Sube tu comprobante para no perder tu lugar en ${label}.`,
      cta: { label: "Subir comprobante", path: `/s/${tenant.slug}/precios?pagar=${intentId}` },
      refPath: `purchaseIntents/${intentId}`,
    });
    await notify({
      tenantId,
      kind: "hold_expiring_admin",
      key: `hold_expiring_admin:${doc.id}`,
      title: `Apartado vence en ${left} sin pago confirmado`,
      body: `${student?.displayName || "Alumno"} · ${label}`,
      cta: { label: "Ver pago", path: "/admin/pagos" },
      refPath: `purchaseIntents/${intentId}`,
    });
  }
}

async function cleanup(tenantId: string, now: number) {
  const old = await notificationsRef(tenantId).where("expireAt", "<=", Timestamp.fromMillis(now)).limit(300).get();
  if (old.empty) return;
  const batch = adminDb.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

export const notificationsTick = onSchedule(
  { schedule: "every 15 minutes", timeZone: "America/Mexico_City", ...OPTIONS, timeoutSeconds: 300 },
  async () => {
    const now = Date.now();
    const tenants = await adminDb.collection("tenants").get();
    for (const doc of tenants.docs) {
      const tenant = doc.data() as TenantDoc;
      if (tenant.subscriptionStatus === "canceled") continue;
      try {
        const settings = await loadNotificationSettings(doc.id);
        await classReminders(doc.id, tenant, settings.reminder, now);
        await creditsExpiring(doc.id, tenant, settings.expiryNoticeDays, now);
        await holdsExpiring(doc.id, tenant, now);
        await cleanup(doc.id, now);
      } catch (err) {
        logger.error("notificationsTick failed for tenant", { tenantId: doc.id, err: String(err) });
      }
    }
  },
);
