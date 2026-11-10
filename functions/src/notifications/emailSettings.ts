import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { planAllows } from "../platform/plans";

import { adminAuth, adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import {
  EMAIL_KINDS,
  EMAIL_SECRETS,
  defaultFromName,
  emailCredentialsRef,
  emailLayout,
  emailSettingsRef,
  encryptSecret,
  escapeHtml,
  explainSmtpError,
  forgetStudioSender,
  gmailTransport,
  studioSender,
} from "../lib/email";
import type { EmailKind, EmailSettingsDoc, TenantDoc } from "../lib/types";

/**
 * Admin → Correos. The studio owner connects their own Gmail (address + Google app
 * password); the password is checked against Gmail before anything is saved, stored
 * encrypted, and never sent back to the browser.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ownerTenant(request: CallableRequest<unknown>): string {
  const claims = requireRole(request, "tenant_owner");
  if (!claims.tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");
  }
  return claims.tenantId;
}

function cleanKinds(input: unknown): Record<EmailKind, boolean> {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(EMAIL_KINDS.map((k) => [k, source[k] !== false])) as Record<EmailKind, boolean>;
}

interface SaveEmailSettingsInput {
  /** Required to connect or to change the connected account (with `appPassword`). */
  gmailUser?: string;
  /** Only when connecting / replacing; omitted when just editing name, reply-to or switches. */
  appPassword?: string;
  fromName?: string;
  replyTo?: string;
  kinds?: Partial<Record<EmailKind, boolean>>;
}

export const saveEmailSettings = onCall<SaveEmailSettingsInput>(
  { secrets: EMAIL_SECRETS, timeoutSeconds: 60 },
  async (request) => {
    const tenantId = ownerTenant(request);
    const data = request.data ?? {};
    const tenant = (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc | undefined;
    if (!tenant) throw new HttpsError("not-found", "El estudio no existe.");
    if (!planAllows(tenant, "studioEmail")) {
      throw new HttpsError("failed-precondition", "Los correos desde tu Gmail están disponibles en el plan Pro.");
    }

    const fromName = (data.fromName ?? "").trim().slice(0, 80) || defaultFromName(tenant);
    const replyTo = (data.replyTo ?? "").trim().toLowerCase();
    if (replyTo && !EMAIL_RE.test(replyTo)) {
      throw new HttpsError("invalid-argument", "El correo para respuestas no es válido.");
    }
    const kinds = cleanKinds(data.kinds);
    const settingsRef = emailSettingsRef(tenantId);
    const current = (await settingsRef.get()).data() as EmailSettingsDoc | undefined;

    const appPassword = (data.appPassword ?? "").replace(/\s/g, "");
    if (!appPassword) {
      // Preferences only (name, reply-to, switches); the connection stays as it is.
      await settingsRef.set({
        connected: current?.connected ?? false,
        gmailUser: current?.gmailUser ?? "",
        fromName,
        replyTo,
        kinds,
        connectedAt: current?.connectedAt ?? null,
        connectedBy: current?.connectedBy ?? null,
        lastSentAt: current?.lastSentAt ?? null,
        lastError: current?.lastError ?? null,
      } satisfies EmailSettingsDoc);
      forgetStudioSender(tenantId);
      return { connected: current?.connected ?? false, tested: false };
    }

    const gmailUser = (data.gmailUser ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(gmailUser)) {
      throw new HttpsError("invalid-argument", "Escribe el correo de Gmail que va a enviar los correos.");
    }
    if (appPassword.length !== 16) {
      throw new HttpsError(
        "invalid-argument",
        "La contraseña de aplicación de Google tiene 16 letras. No es la contraseña normal de tu correo.",
      );
    }

    // Prove it works before saving anything: log in and send a real test email.
    const transport = gmailTransport(gmailUser, appPassword);
    try {
      await transport.verify();
      await transport.sendMail({
        from: { name: fromName, address: gmailUser },
        to: gmailUser,
        subject: "Tu correo quedó conectado a YouArePilates",
        html: emailLayout({
          studioName: tenant.name,
          title: "¡Listo! Tu correo está conectado",
          body: `<p style="margin:0 0 10px">Desde ahora las confirmaciones de reserva, pagos y avisos a tus alumnos saldrán de <strong>${escapeHtml(gmailUser)}</strong> con el nombre <strong>${escapeHtml(fromName)}</strong>.</p><p style="margin:0">Puedes elegir qué correos se envían en <em>Admin → Correos</em>.</p>`,
        }),
      });
    } catch (err) {
      logger.warn("Gmail connection test failed", { tenantId, err: String(err) });
      throw new HttpsError("failed-precondition", explainSmtpError(err));
    } finally {
      transport.close();
    }

    const now = Timestamp.now();
    await emailCredentialsRef(tenantId).set({
      user: gmailUser,
      passwordEnc: encryptSecret(appPassword),
      updatedAt: now,
      updatedBy: request.auth!.uid,
    });
    await settingsRef.set({
      connected: true,
      gmailUser,
      fromName,
      replyTo,
      kinds,
      connectedAt: now,
      connectedBy: request.auth!.uid,
      lastSentAt: now,
      lastError: null,
    } satisfies EmailSettingsDoc);
    forgetStudioSender(tenantId);
    return { connected: true, tested: true };
  },
);

/** Sends a sample email with the saved settings (to the caller, or an address they type). */
export const sendTestEmail = onCall<{ to?: string }>(
  { secrets: EMAIL_SECRETS, timeoutSeconds: 60 },
  async (request) => {
    const tenantId = ownerTenant(request);
    const typed = (request.data?.to ?? "").trim().toLowerCase();
    const to = typed || (await adminAuth.getUser(request.auth!.uid)).email || "";
    if (!EMAIL_RE.test(to)) {
      throw new HttpsError("invalid-argument", "Escribe un correo válido para la prueba.");
    }

    forgetStudioSender(tenantId);
    const sender = await studioSender(tenantId);
    if (!sender) {
      throw new HttpsError("failed-precondition", "Primero conecta tu cuenta de Gmail.");
    }
    const tenant = (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc;
    try {
      await sender.transport.sendMail({
        from: { name: sender.settings.fromName || defaultFromName(tenant), address: sender.user },
        to,
        subject: `Correo de prueba · ${tenant.name}`,
        html: emailLayout({
          studioName: tenant.name,
          title: "Así se ven tus correos",
          body: `<p style="margin:0">Este es un correo de prueba. Tus alumnos recibirán sus confirmaciones con este diseño, enviadas desde <strong>${escapeHtml(sender.user)}</strong>.</p>`,
        }),
        ...(sender.settings.replyTo ? { replyTo: sender.settings.replyTo } : {}),
      });
    } catch (err) {
      const message = explainSmtpError(err);
      await emailSettingsRef(tenantId).update({ lastError: { message, at: Timestamp.now() } });
      throw new HttpsError("failed-precondition", message);
    }
    await emailSettingsRef(tenantId).update({ lastSentAt: Timestamp.now(), lastError: null });
    return { to };
  },
);

/** Removes the stored credentials; the studio stops sending email. Preferences are kept. */
export const disconnectEmail = onCall(async (request) => {
  const tenantId = ownerTenant(request);
  await emailCredentialsRef(tenantId).delete();
  const settingsRef = emailSettingsRef(tenantId);
  if ((await settingsRef.get()).exists) {
    await settingsRef.update({
      connected: false,
      gmailUser: "",
      connectedAt: null,
      connectedBy: null,
      lastError: null,
    });
  }
  forgetStudioSender(tenantId);
  return { ok: true };
});
