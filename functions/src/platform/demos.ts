import { randomBytes } from "node:crypto";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { adminDb, Timestamp } from "../lib/admin";
import { requireSuperAdmin } from "../lib/authz";

/**
 * Studios get in by demo only. A visitor asks for a demo (demoRequests/{id}); after the
 * call the platform team approves it, which creates a one-time invite
 * (studioInvites/{code}) tied to the owner's email. onboardTenant refuses to create a
 * studio without a valid, unused invite for the signed-in email.
 *
 * Neither collection is readable from the browser except demoRequests by superadmins.
 */

export type DemoRequestStatus = "new" | "contacted" | "approved" | "rejected";

export interface DemoRequestDoc {
  name: string;
  email: string;
  phone: string;
  studioName: string;
  city: string;
  /** Rough size, as the visitor picked it ("1 sede, < 50 alumnas"…). */
  size: string;
  message: string;
  status: DemoRequestStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  updatedBy: string | null;
  /** Internal note from the platform team (what was agreed in the call). */
  note?: string;
  inviteCode?: string | null;
  inviteExpiresAt?: Timestamp | null;
  /** Set once the invite was used to create the studio. */
  tenantId?: string | null;
}

export interface StudioInviteDoc {
  email: string;
  studioName: string;
  demoRequestId: string | null;
  createdBy: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  usedAt: Timestamp | null;
  tenantId: string | null;
}

const INVITE_DAYS = 14;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

export function inviteRef(code: string) {
  return adminDb.collection("studioInvites").doc(code);
}

/** The invite is usable by this email right now (shared by checkStudioInvite and onboardTenant). */
export function inviteProblem(invite: StudioInviteDoc | undefined, email: string | null): string | null {
  if (!invite) return "Esta invitación no existe. Revisa el enlace que te enviamos.";
  if (invite.usedAt) return "Esta invitación ya se usó. Inicia sesión con la cuenta del estudio.";
  if (invite.expiresAt.toMillis() < Date.now()) return "Esta invitación ya venció. Escríbenos y te mandamos una nueva.";
  if (email !== null && invite.email !== email.trim().toLowerCase()) {
    return `Esta invitación es para ${invite.email}. Usa ese correo para crear tu cuenta.`;
  }
  return null;
}

interface RequestDemoInput {
  name?: string;
  email?: string;
  phone?: string;
  studioName?: string;
  city?: string;
  size?: string;
  message?: string;
  /** Honeypot: real visitors never fill it (hidden field). */
  website?: string;
}

/** Public (no sign-in): the landing's "Pedir una demo" form. */
export const requestDemo = onCall<RequestDemoInput>(async (request) => {
  const data = request.data ?? {};
  if (clean(data.website, 200)) return { ok: true }; // bot: pretend it worked

  const name = clean(data.name, 80);
  const email = clean(data.email, 120).toLowerCase();
  const phone = clean(data.phone, 30);
  const studioName = clean(data.studioName, 80);
  if (!name || !studioName) throw new HttpsError("invalid-argument", "Escribe tu nombre y el de tu estudio.");
  if (!EMAIL_RE.test(email)) throw new HttpsError("invalid-argument", "Ese correo no parece válido.");
  if (phone.replace(/\D/g, "").length < 10) throw new HttpsError("invalid-argument", "Escribe un WhatsApp de 10 dígitos.");

  // One open request per email: a second submit updates it instead of piling up.
  const open = await adminDb
    .collection("demoRequests")
    .where("email", "==", email)
    .where("status", "in", ["new", "contacted"])
    .limit(1)
    .get();
  const now = Timestamp.now();
  const fields = {
    name,
    email,
    phone,
    studioName,
    city: clean(data.city, 80),
    size: clean(data.size, 60),
    message: clean(data.message, 1000),
    updatedAt: now,
  };
  if (!open.empty) {
    await open.docs[0]!.ref.set(fields, { merge: true });
    return { ok: true };
  }
  await adminDb.collection("demoRequests").add({
    ...fields,
    status: "new",
    createdAt: now,
    updatedBy: null,
  } satisfies DemoRequestDoc);
  return { ok: true };
});

/** Public: the onboarding page checks the link before asking for a password. */
export const checkStudioInvite = onCall<{ code?: string }>(async (request) => {
  const code = clean(request.data?.code, 64);
  if (!code) throw new HttpsError("invalid-argument", "Falta el código de invitación.");
  const invite = (await inviteRef(code).get()).data() as StudioInviteDoc | undefined;
  const problem = inviteProblem(invite, null);
  if (problem) throw new HttpsError("failed-precondition", problem);
  return { email: invite!.email, studioName: invite!.studioName };
});

interface UpdateDemoInput {
  requestId: string;
  action: "contacted" | "approve" | "reject" | "reopen";
  note?: string;
}

/**
 * Platform team: move a request along. "approve" creates (or renews) the invite and
 * returns its code; the panel builds the link to send by WhatsApp or email.
 */
export const updateDemoRequest = onCall<UpdateDemoInput>(async (request) => {
  const uid = requireSuperAdmin(request);
  const { requestId, action } = request.data ?? ({} as UpdateDemoInput);
  if (!requestId) throw new HttpsError("invalid-argument", "Falta la solicitud.");
  const ref = adminDb.collection("demoRequests").doc(requestId);
  const note = request.data?.note === undefined ? undefined : clean(request.data.note, 1000);

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "La solicitud no existe.");
    const demo = snap.data() as DemoRequestDoc;
    if (demo.tenantId) throw new HttpsError("failed-precondition", "Este estudio ya se creó.");
    const now = Timestamp.now();
    const base = { updatedAt: now, updatedBy: uid, ...(note !== undefined ? { note } : {}) };

    if (action === "approve") {
      // A new code each time: a re-sent link also invalidates the old one.
      if (demo.inviteCode) tx.delete(inviteRef(demo.inviteCode));
      const code = randomBytes(16).toString("base64url");
      const expiresAt = Timestamp.fromMillis(now.toMillis() + INVITE_DAYS * 86_400_000);
      tx.set(inviteRef(code), {
        email: demo.email,
        studioName: demo.studioName,
        demoRequestId: requestId,
        createdBy: uid,
        createdAt: now,
        expiresAt,
        usedAt: null,
        tenantId: null,
      } satisfies StudioInviteDoc);
      tx.update(ref, { ...base, status: "approved", inviteCode: code, inviteExpiresAt: expiresAt });
      return { status: "approved" as const, inviteCode: code };
    }
    if (action === "reject" || action === "contacted" || action === "reopen") {
      if (demo.inviteCode) tx.delete(inviteRef(demo.inviteCode));
      const status: DemoRequestStatus = action === "reject" ? "rejected" : action === "contacted" ? "contacted" : "new";
      tx.update(ref, { ...base, status, inviteCode: null, inviteExpiresAt: null });
      return { status };
    }
    throw new HttpsError("invalid-argument", "Acción no válida.");
  });
});

/** Platform team: invite someone directly (a referral, a studio met in person). */
export const createStudioInvite = onCall<{ email?: string; studioName?: string; name?: string; phone?: string }>(
  async (request) => {
    const uid = requireSuperAdmin(request);
    const email = clean(request.data?.email, 120).toLowerCase();
    const studioName = clean(request.data?.studioName, 80);
    if (!EMAIL_RE.test(email)) throw new HttpsError("invalid-argument", "Ese correo no parece válido.");
    if (!studioName) throw new HttpsError("invalid-argument", "Escribe el nombre del estudio.");
    const now = Timestamp.now();
    const demoRef = adminDb.collection("demoRequests").doc();
    const code = randomBytes(16).toString("base64url");
    const expiresAt = Timestamp.fromMillis(now.toMillis() + INVITE_DAYS * 86_400_000);
    const batch = adminDb.batch();
    batch.set(demoRef, {
      name: clean(request.data?.name, 80) || studioName,
      email,
      phone: clean(request.data?.phone, 30),
      studioName,
      city: "",
      size: "",
      message: "",
      status: "approved",
      createdAt: now,
      updatedAt: now,
      updatedBy: uid,
      note: "Invitación directa del equipo",
      inviteCode: code,
      inviteExpiresAt: expiresAt,
    } satisfies DemoRequestDoc);
    batch.set(inviteRef(code), {
      email,
      studioName,
      demoRequestId: demoRef.id,
      createdBy: uid,
      createdAt: now,
      expiresAt,
      usedAt: null,
      tenantId: null,
    } satisfies StudioInviteDoc);
    await batch.commit();
    return { requestId: demoRef.id, inviteCode: code };
  },
);
