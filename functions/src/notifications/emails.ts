import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";

import { adminDb } from "../lib/admin";
import { notify, resolveNotifications } from "./notify";
import {
  APP_BASE_URL,
  EMAIL_TIME_ZONE,
  EMAIL_SECRETS,
  detailRows,
  emailLayout,
  escapeHtml,
  folioFor,
  formatMoney,
} from "../lib/email";
import type {
  BookingDoc,
  BranchDoc,
  ClassTypeDoc,
  InstructorDoc,
  PurchaseIntentDoc,
  ScheduleDoc,
  TenantDoc,
  UserDoc,
} from "../lib/types";

const TRIGGER_OPTIONS = { secrets: EMAIL_SECRETS, region: "us-central1" };

export async function loadTenant(tenantId: string) {
  const snap = await adminDb.collection("tenants").doc(tenantId).get();
  return snap.exists ? (snap.data() as TenantDoc) : null;
}

export async function loadUser(userId: string) {
  const snap = await adminDb.collection("users").doc(userId).get();
  return snap.exists ? (snap.data() as UserDoc) : null;
}

function firstName(user: UserDoc | null) {
  return (user?.displayName || "").trim().split(/\s+/)[0] || "";
}

export function greeting(user: UserDoc | null) {
  const name = firstName(user);
  return `<p style="margin:0 0 10px">Hola${name ? ` ${escapeHtml(name)}` : ""},</p>`;
}

/** Human-readable facts about a class, in the studio's local time, for email bodies. */
export async function describeClass(tenantId: string, schedule: ScheduleDoc) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const [classTypeSnap, instructorSnap, branchSnap] = await Promise.all([
    tenantRef.collection("classTypes").doc(schedule.classTypeId).get(),
    tenantRef.collection("instructors").doc(schedule.instructorId).get(),
    tenantRef.collection("branches").doc(schedule.branchId).get(),
  ]);
  const classType = classTypeSnap.data() as ClassTypeDoc | undefined;
  const instructor = instructorSnap.data() as InstructorDoc | undefined;
  const branch = branchSnap.data() as BranchDoc | undefined;

  const start = schedule.startAt.toDate();
  const dateLabel = start.toLocaleDateString("es-MX", {
    timeZone: EMAIL_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const timeLabel = start.toLocaleTimeString("es-MX", {
    timeZone: EMAIL_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return {
    className: classType?.name ?? "tu clase",
    dateLabel: dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1),
    timeLabel,
    instructorName: instructor?.name ?? "",
    branchLabel: branch ? `${branch.name}${branch.address ? ` · ${branch.address}` : ""}` : "",
  };
}

export function studentAppUrl(tenant: TenantDoc, path = "") {
  return `${APP_BASE_URL.value().replace(/\/$/, "")}/s/${tenant.slug}${path}`;
}

/**
 * Purchase request lifecycle emails:
 *   - receipt attached  → student: "recibimos tu comprobante"; owners: "nuevo comprobante"
 *   - pending → paid    → student: "pago confirmado, ya tienes N créditos"
 *   - pending → failed  → student: "no pudimos confirmar tu pago"
 */
export const onPurchaseIntentUpdated = onDocumentUpdated(
  { ...TRIGGER_OPTIONS, document: "purchaseIntents/{intentId}" },
  async (event) => {
    const before = event.data?.before.data() as PurchaseIntentDoc | undefined;
    const after = event.data?.after.data() as PurchaseIntentDoc | undefined;
    if (!before || !after) return;
    const intentId = event.params.intentId as string;

    const tenantId = after.tenantId;
    const refPath = `purchaseIntents/${intentId}`;
    // Anything pending about this purchase is handled once it leaves "pending".
    if (before.status === "pending" && after.status !== "pending") await resolveNotifications(tenantId, refPath);

    const receiptAdded = !before.receiptPath && !!after.receiptPath && after.status === "pending";
    const paid = before.status === "pending" && after.status === "paid";
    const failed = before.status === "pending" && after.status === "failed";
    if (!receiptAdded && !paid && !failed) return;

    const [tenant, student] = await Promise.all([loadTenant(tenantId), loadUser(after.studentId)]);
    if (!tenant) return;
    const folio = folioFor(intentId);
    const details = detailRows([
      ["Paquete", after.packageName],
      ["Créditos", String(after.creditAmount)],
      ["Monto", formatMoney(after.price)],
      ["Folio", folio],
    ]);
    const replyTo = tenant.profile?.email;
    const credits = `${after.creditAmount} ${after.creditAmount === 1 ? "crédito" : "créditos"}`;
    const base = `/s/${tenant.slug}`;

    if (receiptAdded) {
      const held = after.holdLabel && after.holdStatus === "held";
      await notify({
        tenantId,
        kind: "payment_received",
        userId: after.studentId,
        key: `payment_received:${intentId}`,
        title: "Recibimos tu comprobante",
        body: held
          ? `Tu lugar en ${after.holdLabel} sigue apartado. Te avisamos al confirmar tu pago · Folio ${folio}.`
          : `El estudio lo revisará y te avisamos al confirmarlo · Folio ${folio}.`,
        cta: { label: "Ver compra", path: `${base}/precios` },
        refPath,
        email: {
          replyTo,
          subject: `Recibimos tu comprobante · ${folio}`,
          html: emailLayout({
            studioName: tenant.name,
            title: "Recibimos tu comprobante",
            body: `${greeting(student)}<p style="margin:0">${
              held
                ? `Gracias por tu pago. Tu lugar en <strong>${escapeHtml(after.holdLabel!)}</strong> sigue apartado. Una vez que confirmemos que recibimos tu pago, te avisaremos por correo que tu reserva quedó confirmada.`
                : `Gracias por tu pago. ${escapeHtml(tenant.name)} lo revisará y en cuanto lo confirme se activarán tus créditos. Te avisaremos por aquí.`
            }</p>${details}`,
          }),
        },
      });

      // Something for the studio to do: stays "por atender" until the payment is resolved.
      await notify({
        tenantId,
        kind: "receipt_review",
        key: `receipt_review:${intentId}`,
        title: "Comprobante por revisar",
        body: `${student?.displayName || "Alumno"} · ${after.packageName} · ${formatMoney(after.price)}`,
        cta: { label: "Revisar", path: "/admin/pagos" },
        refPath,
        email: {
          subject: `Nuevo comprobante por revisar · ${student?.displayName || "Alumno"}`,
          html: emailLayout({
            studioName: tenant.name,
            title: "Tienes un comprobante por revisar",
            body: `<p style="margin:0">${escapeHtml(student?.displayName || "Un alumno")} envió su comprobante de pago. Revísalo contra tu banco y confírmalo para activar sus créditos.</p>${details}`,
            cta: { label: "Revisar en Pagos", url: `${APP_BASE_URL.value().replace(/\/$/, "")}/admin/pagos` },
          }),
        },
      });
      return;
    }

    if (paid) {
      // A purchase that pays for a held seat gets "tu reserva quedó confirmada" from
      // onPurchaseIntentHoldResolved instead (bookings/holds.ts).
      if (after.holdBookingId) return;
      await notify({
        tenantId,
        kind: "payment_confirmed",
        userId: after.studentId,
        key: `payment_confirmed:${intentId}`,
        title: "¡Pago confirmado!",
        body: `Ya tienes ${credits}, vigentes ${after.validityDays} días. Reserva tu siguiente clase.`,
        cta: { label: "Reservar", path: base },
        refPath,
        email: {
          replyTo,
          subject: `¡Pago confirmado! Ya tienes ${credits}`,
          html: emailLayout({
            studioName: tenant.name,
            title: "Tu pago está confirmado",
            body: `${greeting(student)}<p style="margin:0">Ya tienes <strong>${credits}</strong> disponibles, con vigencia de ${after.validityDays} días a partir de hoy. Ya puedes reservar tus clases.</p>${details}`,
            cta: { label: "Reservar mi clase", url: studentAppUrl(tenant) },
          }),
        },
      });
      return;
    }

    await notify({
      tenantId,
      kind: "payment_failed",
      userId: after.studentId,
      key: `payment_failed:${intentId}`,
      title: "No pudimos confirmar tu pago",
      body: `El estudio no encontró tu transferencia · Folio ${folio}.${
        after.holdLabel ? ` Liberamos tu lugar en ${after.holdLabel}.` : ""
      } Escríbeles con tu comprobante.`,
      cta: { label: "Ver compra", path: `${base}/precios` },
      refPath,
      email: {
        replyTo,
        subject: `No pudimos confirmar tu pago · ${folio}`,
        html: emailLayout({
          studioName: tenant.name,
          title: "No pudimos confirmar tu pago",
          body: `${greeting(student)}<p style="margin:0">${escapeHtml(tenant.name)} no encontró el pago de esta compra.${
            after.holdLabel
              ? ` Liberamos el lugar que apartaste en <strong>${escapeHtml(after.holdLabel)}</strong>.`
              : ""
          } Si ya pagaste, responde a este correo o escríbele al estudio con tu comprobante y tu folio.</p>${details}`,
          cta: { label: "Ver mis compras", url: studentAppUrl(tenant, "/precios") },
        }),
      },
    });
  },
);

/**
 * "Reserva confirmada" for every confirmed booking — whether the student booked it,
 * staff booked it for them, or they came in off the waitlist.
 */
export const onBookingCreated = onDocumentCreated(
  { ...TRIGGER_OPTIONS, document: "tenants/{tenantId}/bookings/{bookingId}" },
  async (event) => {
    const booking = event.data?.data() as BookingDoc | undefined;
    if (!booking || booking.status !== "confirmed") return;
    const { tenantId, bookingId } = event.params as { tenantId: string; bookingId: string };
    await sendBookingConfirmedEmail(tenantId, bookingId, booking);
    await notifyStaffOfBooking(tenantId, bookingId, booking);
  },
);

/** "Un alumno reservó" for the front desk — only bookings the student made herself from the app. */
async function notifyStaffOfBooking(tenantId: string, bookingId: string, booking: BookingDoc) {
  if (booking.bookedBy) return; // staff booked it from the panel: they already know
  const [student, scheduleSnap] = await Promise.all([
    loadUser(booking.studentId),
    adminDb.collection("tenants").doc(tenantId).collection("schedules").doc(booking.scheduleId).get(),
  ]);
  if (!student || (student as { demo?: boolean }).demo || !scheduleSnap.exists) return;
  const schedule = scheduleSnap.data() as ScheduleDoc;
  const { className, dateLabel, timeLabel } = await describeClass(tenantId, schedule);
  const spot = booking.spotNumber ? ` · Cama ${booking.spotNumber}` : "";
  await notify({
    tenantId,
    kind: "new_booking",
    key: `new_booking:${bookingId}`,
    title: booking.promotedFromWaitlist ? "Entró desde la lista de espera" : "Nueva reserva",
    body: `${student.displayName || "Un alumno"} · ${className}, ${dateLabel} ${timeLabel}${spot}`,
    cta: { label: "Ver horario", path: "/admin/horarios" },
    refPath: `tenants/${tenantId}/bookings/${bookingId}`,
  });
}

/** "Reserva confirmada" (or "¡Se liberó tu lugar!") for one confirmed booking. Never throws on send failure. */
export async function sendBookingConfirmedEmail(
  tenantId: string,
  bookingId: string,
  booking: BookingDoc,
  options: { afterPayment?: boolean } = {},
) {
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  const [tenant, student, scheduleSnap] = await Promise.all([
    loadTenant(tenantId),
    loadUser(booking.studentId),
    tenantRef.collection("schedules").doc(booking.scheduleId).get(),
  ]);
  // Demo students (no account) have nobody to notify.
  if (!tenant || !student || (student as { demo?: boolean }).demo || !scheduleSnap.exists) return;
  const schedule = scheduleSnap.data() as ScheduleDoc;

  // Nothing to announce for a class that already started (e.g. staff back-filling).
  if (schedule.startAt.toMillis() < Date.now()) return;

  const { className, dateLabel, timeLabel, instructorName, branchLabel } = await describeClass(tenantId, schedule);
  const promoted = booking.promotedFromWaitlist === true;

  const details = detailRows([
    ["Clase", className],
    ["Día", dateLabel],
    ["Hora", timeLabel],
    ["Cama", booking.spotNumber ? `Cama ${booking.spotNumber}` : "Se asigna al llegar"],
    ["Instructor", instructorName],
    ["Sede", branchLabel],
  ]);

  const cancelNote =
    tenant.settings.cancelWindowHours > 0
      ? `Puedes cancelar sin costo hasta ${tenant.settings.cancelWindowHours} h antes desde la app.`
      : undefined;

  // The studio's own image already carries its rules, so it replaces the generic tip.
  const studioNote = tenant.bookingEmailImageUrl
    ? `<img src="${escapeHtml(tenant.bookingEmailImageUrl)}" alt="Reglas y recomendaciones de ${escapeHtml(tenant.name)}" width="472" style="display:block;width:100%;max-width:472px;height:auto;border:0;border-radius:14px">`
    : `<p style="margin:0;color:#5B5E67;font-size:13px">Llega 10 minutos antes para ajustar tu reformer.</p>`;

  const spot = booking.spotNumber ? ` · Cama ${booking.spotNumber}` : "";
  await notify({
    tenantId,
    kind: promoted ? "waitlist_promoted" : "booking_confirmed",
    userId: booking.studentId,
    key: `booking_confirmed:${bookingId}`,
    title: promoted
      ? "¡Se liberó tu lugar!"
      : options.afterPayment
        ? "Tu reserva quedó confirmada"
        : "Reserva confirmada",
    body: promoted
      ? `Entraste a ${className} de ${dateLabel.toLowerCase()} ${timeLabel} desde la lista de espera${spot}.`
      : `${className} · ${dateLabel.toLowerCase()} ${timeLabel}${spot}.`,
    cta: { label: "Ver mis clases", path: `/s/${tenant.slug}/mis-clases` },
    refPath: `tenants/${tenantId}/bookings/${bookingId}`,
    email: {
      replyTo: tenant.profile?.email,
      subject: promoted
        ? `¡Se liberó tu lugar! ${className} · ${timeLabel}`
        : `Reserva confirmada · ${className}, ${dateLabel.toLowerCase()} ${timeLabel}`,
      html: emailLayout({
        studioName: tenant.name,
        title: promoted
          ? "¡Se liberó tu lugar!"
          : options.afterPayment
            ? "Tu reserva quedó confirmada"
            : "Tu reserva está confirmada",
        body: `${greeting(student)}<p style="margin:0">${
          promoted
            ? "Alguien canceló y entraste a la clase desde la lista de espera. Ya usamos tu crédito, te esperamos:"
            : options.afterPayment
              ? "Confirmamos que recibimos tu pago y tu reserva quedó confirmada. Te esperamos:"
              : "Te esperamos en tu clase:"
        }</p>${details}${studioNote}`,
        cta: { label: "Ver mis clases", url: studentAppUrl(tenant, "/mis-clases") },
        footerNote: cancelNote,
      }),
    },
  });
}
