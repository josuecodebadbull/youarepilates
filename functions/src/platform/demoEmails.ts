import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { logger } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import nodemailer, { type Transporter } from "nodemailer";

import { adminDb, Timestamp } from "../lib/admin";
import { detailRows, emailLayout, escapeHtml } from "../lib/email";
import type { DemoRequestDoc } from "./demos";

/**
 * LIBRE's own emails about demos, sent from the company mailbox (soporte@estudiolibre.com):
 *  - to the person who asked for a demo: "recibimos tu solicitud" + what happens next;
 *  - to the team: a heads-up with the request's details;
 *  - to the person, when the team approves: the one-time link to create their studio.
 *
 * The mailbox password lives in Secret Manager:
 *   firebase functions:secrets:set PLATFORM_SMTP_PASSWORD
 * While it's empty or `mock`, nothing is sent (logged only).
 * SMTP host is GoDaddy's (the domain's MX is secureserver.net); to switch to Titan's
 * own server, change PLATFORM_SMTP_HOST below.
 */

export const PLATFORM_SMTP_PASSWORD = defineSecret("PLATFORM_SMTP_PASSWORD");
// Fixed values (not deploy-time params, so non-interactive deploys don't ask for them).
const fixed = (value: string) => ({ value: () => value });
const PLATFORM_EMAIL = fixed("soporte@estudiolibre.com");
// GoDaddy Professional Email (Titan inside); plan B if it refuses: "smtp.titan.email".
const PLATFORM_SMTP_HOST = fixed("smtpout.secureserver.net");
const PLATFORM_SITE_URL = fixed("https://estudiolibre.com");

const OPTIONS = { region: "us-central1", secrets: [PLATFORM_SMTP_PASSWORD], retry: false };
const BRAND = "LIBRE";
const SIGNATURE = "LIBRE · Software para estudios de Pilates · estudiolibre.com";

let cached: Transporter | null = null;

function transport(): Transporter | null {
  const pass = PLATFORM_SMTP_PASSWORD.value();
  if (!pass || pass.trim().toLowerCase() === "mock") return null;
  cached ??= nodemailer.createTransport({
    host: PLATFORM_SMTP_HOST.value(),
    port: 465,
    secure: true,
    auth: { user: PLATFORM_EMAIL.value(), pass },
  });
  return cached;
}

/** One email, once (deduped through emailLog like the studios' emails). Never throws. */
async function sendPlatformEmail(params: { key: string; to: string; subject: string; html: string; replyTo?: string }) {
  const smtp = transport();
  if (!smtp) {
    logger.info("[platform-email] mailbox not configured, not sent", { subject: params.subject });
    return false;
  }
  const logRef = adminDb.collection("emailLog").doc(`platform_${params.key}`.replace(/\//g, "_"));
  try {
    await logRef.create({ tenantId: "platform", kind: "platform", subject: params.subject, to: [params.to], status: "sending", createdAt: Timestamp.now() });
  } catch {
    return false; // already sent
  }
  try {
    await smtp.sendMail({
      from: { name: BRAND, address: PLATFORM_EMAIL.value() },
      to: params.to,
      subject: params.subject,
      html: params.html,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    });
    await logRef.update({ status: "sent", sentAt: Timestamp.now() });
    return true;
  } catch (err) {
    logger.error("[platform-email] SMTP rejected email", { subject: params.subject, err: String(err) });
    await logRef.delete().catch(() => undefined);
    cached = null;
    return false;
  }
}

function inviteUrl(code: string) {
  return `${PLATFORM_SITE_URL.value()}/onboarding?invite=${encodeURIComponent(code)}`;
}

async function sendConfirmation(id: string, demo: DemoRequestDoc) {
  const first = demo.name.split(" ")[0] || demo.name;
  await sendPlatformEmail({
    key: `demo_received_${id}`,
    to: demo.email,
    subject: "Recibimos tu solicitud de demo · LIBRE",
    replyTo: PLATFORM_EMAIL.value(),
    html: emailLayout({
      studioName: BRAND,
      title: `¡Gracias, ${first}!`,
      body: `<p style="margin:0 0 12px">Recibimos tu solicitud de demo para <strong>${escapeHtml(demo.studioName)}</strong>. Así sigue:</p>
<ol style="margin:0 0 14px;padding-left:20px">
  <li style="margin-bottom:6px">Te escribimos por WhatsApp${demo.phone ? ` al <strong>${escapeHtml(demo.phone)}</strong>` : ""} en menos de un día hábil para agendar.</li>
  <li style="margin-bottom:6px">En una videollamada de 30 minutos te mostramos LIBRE con un estudio real.</li>
  <li>Configuramos contigo tus clases, camas y paquetes, y te enviamos tu acceso.</li>
</ol>
<p style="margin:0">¿Dudas antes de la llamada? Responde este correo y te contestamos.</p>`,
      cta: { label: "Conocer LIBRE", url: `${PLATFORM_SITE_URL.value()}/#como-funciona` },
      signature: SIGNATURE,
    }),
  });
}

async function notifyTeam(id: string, demo: DemoRequestDoc) {
  await sendPlatformEmail({
    key: `demo_team_${id}`,
    to: PLATFORM_EMAIL.value(),
    subject: `Nueva demo: ${demo.studioName}${demo.city ? ` (${demo.city})` : ""}`,
    replyTo: demo.email,
    html: emailLayout({
      studioName: BRAND,
      title: "Nueva solicitud de demo",
      body: `${detailRows([
        ["Estudio", demo.studioName],
        ["Nombre", demo.name],
        ["Correo", demo.email],
        ["WhatsApp", demo.phone],
        ["Ciudad", demo.city],
        ["Tamaño", demo.size],
      ])}${demo.message ? `<p style="margin:0 0 6px;color:#8A8D96;font-size:13px">Qué quiere resolver</p><p style="margin:0">${escapeHtml(demo.message)}</p>` : ""}`,
      cta: { label: "Ver en Demos", url: `${PLATFORM_SITE_URL.value()}/superadmin/demos` },
      footerNote: "Responde este correo para escribirle directo.",
      signature: SIGNATURE,
    }),
  });
}

async function sendInvite(id: string, demo: DemoRequestDoc) {
  if (!demo.inviteCode) return;
  const first = demo.name.split(" ")[0] || demo.name;
  const expires = demo.inviteExpiresAt
    ? demo.inviteExpiresAt.toDate().toLocaleDateString("es-MX", { day: "numeric", month: "long", timeZone: "America/Mexico_City" })
    : null;
  await sendPlatformEmail({
    key: `demo_invite_${id}_${demo.inviteCode}`,
    to: demo.email,
    subject: `Tu acceso a LIBRE para ${demo.studioName}`,
    replyTo: PLATFORM_EMAIL.value(),
    html: emailLayout({
      studioName: BRAND,
      title: `${first}, tu estudio está listo para crearse`,
      body: `<p style="margin:0 0 12px">Gracias por tu tiempo en la demo. Con este enlace creas la cuenta de <strong>${escapeHtml(demo.studioName)}</strong> y entras a tu panel.</p>
<p style="margin:0 0 14px">Usa este mismo correo (<strong>${escapeHtml(demo.email)}</strong>) al registrarte${expires ? `; el enlace vence el <strong>${escapeHtml(expires)}</strong>` : ""}.</p>`,
      cta: { label: "Crear mi estudio", url: inviteUrl(demo.inviteCode) },
      footerNote: "El enlace es personal y sirve una sola vez.",
      signature: SIGNATURE,
    }),
  });
}

/** A demo request arrived (from /demo), or the team invited a studio directly. */
export const onDemoRequestCreated = onDocumentCreated({ ...OPTIONS, document: "demoRequests/{requestId}" }, async (event) => {
  const demo = event.data?.data() as DemoRequestDoc | undefined;
  if (!demo) return;
  const id = event.params.requestId as string;
  if (demo.status === "new") {
    await Promise.all([sendConfirmation(id, demo), notifyTeam(id, demo)]);
  } else if (demo.status === "approved") {
    await sendInvite(id, demo); // "Invitar directo" from /superadmin/demos
  }
});

/** The team approved a request (or generated a new link): email the invite. */
export const onDemoRequestUpdated = onDocumentUpdated({ ...OPTIONS, document: "demoRequests/{requestId}" }, async (event) => {
  const before = event.data?.before.data() as DemoRequestDoc | undefined;
  const after = event.data?.after.data() as DemoRequestDoc | undefined;
  if (!before || !after || after.tenantId) return;
  if (after.status === "approved" && after.inviteCode && after.inviteCode !== before.inviteCode) {
    await sendInvite(event.params.requestId as string, after);
  }
});
