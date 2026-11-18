import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { logger } from "firebase-functions/v2";
import { defineSecret, defineString } from "firebase-functions/params";
import nodemailer, { type Transporter } from "nodemailer";

import { adminDb, Timestamp } from "./admin";
import type { EmailKind, EmailSettingsDoc, TenantDoc } from "./types";
import { planAllows } from "../platform/plans";

/**
 * Transactional email, sent from EACH STUDIO'S OWN Gmail / Google Workspace account.
 *
 * The owner connects it in Admin → Correos with a Google *app password* (16 characters,
 * needs 2-Step Verification). Where things live:
 *   - tenants/{t}/emailConfig/settings  → sender, reply-to, which emails are on, status.
 *                                          Readable by the owner; written only here.
 *   - emailCredentials/{t}               → Gmail address + app password, AES-256-GCM
 *                                          encrypted. No client can read it (no rule).
 * The encryption key is the EMAIL_ENCRYPTION_KEY secret (set once per project with
 * `firebase functions:secrets:set EMAIL_ENCRYPTION_KEY`). Changing or losing it makes
 * the stored passwords unreadable: studios would have to reconnect.
 *
 * A studio that hasn't connected Gmail sends nothing. Gmail allows ~500 messages/day on
 * a free account and ~2,000 on Workspace.
 */
export const EMAIL_ENCRYPTION_KEY = defineSecret("EMAIL_ENCRYPTION_KEY");
export const APP_BASE_URL = defineString("APP_BASE_URL", {
  default: "https://youarepilates-e202c.web.app",
  description: "URL pública de la app, para los links dentro de los correos",
});

/** Secrets every function that sends email (or touches credentials) must declare. */
export const EMAIL_SECRETS = [EMAIL_ENCRYPTION_KEY];

/** Studios are in Mexico; dates in emails are shown in local time, not UTC. */
export const EMAIL_TIME_ZONE = "America/Mexico_City";

/** Every email the app can send; the owner can switch each one off. */
export const EMAIL_KINDS: EmailKind[] = [
  "bookingConfirmed",
  "paymentReceived",
  "paymentResult",
  "classCanceled",
  "ownerAlerts",
];

export function emailSettingsRef(tenantId: string) {
  return adminDb.collection("tenants").doc(tenantId).collection("emailConfig").doc("settings");
}

export function emailCredentialsRef(tenantId: string) {
  return adminDb.collection("emailCredentials").doc(tenantId);
}

// ── Encryption (AES-256-GCM; the key is derived from the secret, so any string works) ──

function key(): Buffer {
  const secret = EMAIL_ENCRYPTION_KEY.value();
  if (!secret) throw new Error("EMAIL_ENCRYPTION_KEY is not set");
  return createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decryptSecret(payload: string): string {
  const [version, iv, tag, data] = payload.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unknown encrypted format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

// ── Gmail SMTP ──

export function gmailTransport(user: string, appPassword: string): Transporter {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: appPassword.replace(/\s/g, "") },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/** Turns an SMTP failure into something the studio owner can act on. */
export function explainSmtpError(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
  const text = `${e.response ?? ""} ${e.message ?? ""}`;
  if (e.responseCode === 534 || /Application-specific password required/i.test(text)) {
    return "Google pide una contraseña de aplicación: activa la verificación en 2 pasos y genera una en myaccount.google.com/apppasswords.";
  }
  if (e.code === "EAUTH" || e.responseCode === 535) {
    return "Google rechazó el correo o la contraseña de aplicación. Revisa que el correo sea el de la cuenta donde generaste la contraseña, o genera una nueva.";
  }
  if (e.responseCode === 550 || e.responseCode === 552 || /daily (user )?sending limit/i.test(text)) {
    return "Gmail bloqueó el envío (posible límite diario alcanzado). Se reanuda solo en unas horas.";
  }
  if (e.code === "ECONNECTION" || e.code === "ETIMEDOUT" || e.code === "ESOCKET" || e.code === "EDNS") {
    return "No pudimos conectar con Gmail. Intenta de nuevo en unos minutos.";
  }
  return "Gmail no aceptó el envío. Intenta de nuevo o vuelve a conectar tu cuenta.";
}

interface StudioSender {
  settings: EmailSettingsDoc;
  user: string;
  transport: Transporter;
}

/** Per-instance cache so a burst of emails doesn't re-read and re-decrypt every time. */
const senderCache = new Map<string, { sender: StudioSender | null; at: number }>();
const SENDER_CACHE_MS = 60_000;

/** Call after the credentials change so the next send picks them up. */
export function forgetStudioSender(tenantId: string) {
  senderCache.delete(tenantId);
}

export async function studioSender(tenantId: string): Promise<StudioSender | null> {
  const cached = senderCache.get(tenantId);
  if (cached && Date.now() - cached.at < SENDER_CACHE_MS) return cached.sender;

  const [settingsSnap, credentialsSnap] = await Promise.all([
    emailSettingsRef(tenantId).get(),
    emailCredentialsRef(tenantId).get(),
  ]);
  const settings = settingsSnap.data() as EmailSettingsDoc | undefined;
  const credentials = credentialsSnap.data() as { user?: string; passwordEnc?: string } | undefined;
  let sender: StudioSender | null = null;
  if (settings?.connected && credentials?.user && credentials.passwordEnc) {
    try {
      sender = {
        settings,
        user: credentials.user,
        transport: gmailTransport(credentials.user, decryptSecret(credentials.passwordEnc)),
      };
    } catch (err) {
      logger.error("Could not decrypt studio Gmail credentials", { tenantId, err: String(err) });
    }
  }
  senderCache.set(tenantId, { sender, at: Date.now() });
  return sender;
}

interface SendEmailParams {
  /** The studio whose Gmail sends it. */
  tenantId: string;
  /** Which switch in Admin → Correos controls it. */
  kind: EmailKind;
  to: string | string[];
  subject: string;
  html: string;
  /** Unique per logical email: a repeated send with the same key is skipped (trigger retries, double events). */
  idempotencyKey: string;
  /** Replies go here instead of the sending account (defaults to the studio's reply-to setting). */
  replyTo?: string;
  /** Sent through notify(), which already applied the studio's per-notification switches. */
  skipKindSwitch?: boolean;
}

/**
 * Sends one email from the studio's Gmail. Never throws: a failed notification must not
 * break the business flow. Dedupes through `emailLog/{idempotencyKey}` — SMTP has no
 * idempotency of its own. Failures are recorded on the studio's settings so the owner
 * sees them in Admin → Correos.
 */
export async function sendEmail({
  tenantId,
  kind,
  to,
  subject,
  html,
  idempotencyKey,
  replyTo,
  skipKindSwitch,
}: SendEmailParams): Promise<boolean> {
  const recipients = (Array.isArray(to) ? to : [to]).filter((address) => address && address.includes("@"));
  if (recipients.length === 0) return false;

  const tenant = (await adminDb.collection("tenants").doc(tenantId).get()).data() as TenantDoc | undefined;
  if (!planAllows(tenant, "studioEmail")) {
    logger.info("Plan without studio emails, email not sent", { tenantId, subject });
    return false;
  }
  const sender = await studioSender(tenantId);
  if (!sender) {
    logger.info("Studio has no Gmail connected, email not sent", { tenantId, subject });
    return false;
  }
  if (!skipKindSwitch && sender.settings.kinds?.[kind] === false) {
    logger.info("Email type switched off by the studio", { tenantId, kind });
    return false;
  }

  const logRef = adminDb.collection("emailLog").doc(idempotencyKey.replace(/\//g, "_"));
  try {
    // create() fails if the doc exists → this email already went out (or is going out).
    await logRef.create({ tenantId, kind, subject, to: recipients, status: "sending", createdAt: Timestamp.now() });
  } catch {
    logger.info("Email already sent, skipping", { idempotencyKey });
    return false;
  }

  // The studio's own reply-to setting wins over the per-email default (its contact email).
  const reply = sender.settings.replyTo || replyTo;
  try {
    await sender.transport.sendMail({
      from: { name: sender.settings.fromName || "YouArePilates", address: sender.user },
      to: recipients,
      subject,
      html,
      ...(reply && reply.includes("@") ? { replyTo: reply } : {}),
    });
    await logRef.update({ status: "sent", sentAt: Timestamp.now() });
    await emailSettingsRef(tenantId)
      .update({ lastSentAt: Timestamp.now(), lastError: null })
      .catch(() => undefined);
    return true;
  } catch (err) {
    logger.error("Gmail SMTP rejected email", { tenantId, err: String(err), subject });
    // Free the key so a retry (or a later event) can try again.
    await logRef.delete().catch(() => undefined);
    await emailSettingsRef(tenantId)
      .update({ lastError: { message: explainSmtpError(err), at: Timestamp.now() } })
      .catch(() => undefined);
    forgetStudioSender(tenantId);
    return false;
  }
}

/** Owner-facing default sender name: the studio's name. */
export function defaultFromName(tenant: TenantDoc | null) {
  return tenant?.name || "YouArePilates";
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface EmailLayoutParams {
  studioName: string;
  title: string;
  /** Already-escaped HTML paragraphs/rows. */
  body: string;
  cta?: { label: string; url: string };
  footerNote?: string;
  /** Last footer line; defaults to "Enviado por <studio> con YouArePilates." */
  signature?: string;
}

/** Minimal, inline-styled layout that renders in Gmail, Outlook and Apple Mail. */
export function emailLayout({ studioName, title, body, cta, footerNote, signature }: EmailLayoutParams): string {
  const button = cta
    ? `<tr><td style="padding:8px 0 4px"><a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#1A594E;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 22px;border-radius:12px">${escapeHtml(cta.label)}</a></td></tr>`
    : "";
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#FAF9F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#16181D">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF9F6;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
        <tr><td style="padding:0 4px 14px;font-size:13px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#5B5E67">${escapeHtml(studioName)}</td></tr>
        <tr><td style="background:#ffffff;border:1px solid rgba(22,24,29,.08);border-radius:20px;padding:26px 24px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.15;font-weight:600;padding-bottom:12px">${escapeHtml(title)}</td></tr>
            <tr><td style="font-size:15px;line-height:1.6;color:#3B3E46">${body}</td></tr>
            ${button}
          </table>
        </td></tr>
        <tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.5;color:#8A8D96">${
          footerNote ? `${escapeHtml(footerNote)}<br>` : ""
        }${escapeHtml(signature ?? `Enviado por ${studioName} con YouArePilates.`)}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/** A label/value block used for purchase and class details. */
export function detailRows(rows: [string, string][]): string {
  const cells = rows
    .filter(([, value]) => value)
    .map(
      ([label, value]) =>
        `<tr><td style="padding:7px 0;color:#8A8D96;font-size:13px;width:38%;vertical-align:top">${escapeHtml(label)}</td><td style="padding:7px 0;font-size:14px;font-weight:600;color:#16181D">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 18px;border-top:1px solid #F0EEE9;border-bottom:1px solid #F0EEE9">${cells}</table>`;
}

export function formatMoney(amount: number): string {
  return `$${amount.toLocaleString("es-MX")} MXN`;
}

export function folioFor(purchaseIntentId: string): string {
  return `YP-${purchaseIntentId.slice(-6).toUpperCase()}`;
}
