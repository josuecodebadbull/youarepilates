import type { Timestamp } from "firebase/firestore";

export type UserRole =
  | "superadmin"
  | "tenant_owner"
  | "staff"
  | "instructor"
  | "student";

export type SubscriptionStatus = "active" | "past_due" | "canceled";
export type ScheduleStatus = "scheduled" | "in_progress" | "completed" | "canceled";
export type BookingStatus = "confirmed" | "attended" | "no_show" | "canceled" | "canceled_late" | "pending_payment";
export type PassStatus = "active" | "depleted" | "expired";
export type ClassLevel = "basico" | "intermedio" | "avanzado" | "embarazo_postparto";

/** Custom claims injected into the Firebase Auth JWT. Kept in sync by onUserCreate/setUserRole. */
export interface AuthClaims {
  tenantId: string | null;
  role: UserRole;
  branchIds: string[];
}

/** Booking cutoff when a studio hasn't chosen one (Admin → Configuración). */
export const DEFAULT_MIN_BOOKING_HOURS = 1;

/** tenants/{t}.branding.appIcon — PNGs in the sizes phones ask for (Admin → Perfil del estudio). */
export interface TenantAppIcon {
  url512: string;
  url192: string;
  url180: string;
  maskable512: string;
  /** Fill behind the image. */
  background: string;
  fit: "contain" | "cover";
  /** Date.now() when generated (cache-busting). */
  version: number;
}

export interface TenantDoc {
  name: string;
  slug: string;
  branding: {
    logoUrl: string | null;
    primaryHex: string;
    secondaryHex: string;
    /** Name under the icon on the student's phone. Missing = the studio name. */
    appName?: string | null;
    /** The student app's icon, rendered from the owner's image. Missing = the platform icon. */
    appIcon?: TenantAppIcon | null;
  };
  settings: {
    cancelWindowHours: number;
    lateCancelPenaltyCredits: number;
    minBasicClassesForAdvanced: number;
    /** Students can't book (or join the waitlist) closer than this many hours to the class.
     * Missing = DEFAULT_MIN_BOOKING_HOURS; 0 = no limit. Staff bookings are never limited. */
    minBookingHours?: number;
  };
  subscriptionStatus: SubscriptionStatus;
  /** Why the platform team set the current status (shown to the owner when suspended). */
  statusNote?: string | null;
  statusChangedAt?: Timestamp;
  /** Set only by the platform team (see platform/plans). Absent = predates plans, keeps everything. */
  platform?: { plan?: "founder" | "free" | "pro" | "premium"; planChangedAt?: Timestamp };
  createdAt: Timestamp;
  /**
   * Liability waiver text and its version. `version` increments every time the owner
   * edits the text from the admin — a signature only counts for the version it was
   * signed against, so a text change requires everyone to re-sign. Optional because
   * tenants created before this feature existed don't have it yet — always read
   * through `DEFAULT_TENANT_WAIVER` (src/lib/tenantWaiver.ts) rather than assuming it
   * exists. A missing/version-0 waiver means "no signature required yet".
   */
  waiver?: {
    text: string;
    version: number;
  };
  /**
   * The studio's own privacy notice / terms. Students only see them while `published`;
   * otherwise they get the platform default (`platformSettings/legalDocs`). Optional —
   * always resolve through `resolveLegalDoc` (src/lib/legal.ts).
   */
  legal?: {
    privacy?: TenantLegalDoc;
    terms?: TenantLegalDoc;
  };
  /**
   * Studio-wide info shown on the student PWA's "Estudio" page: description, hero
   * image, contact/social links, amenities and policies. Optional because tenants
   * created before this feature existed don't have it yet — always read through
   * `DEFAULT_TENANT_PROFILE` (src/lib/tenantProfile.ts) rather than assuming it exists.
   */
  profile?: TenantProfile;
  /**
   * Where students send money for a package (bank transfer) and the WhatsApp that
   * receives receipts. Shown on the student "Precios" checkout. Optional: tenants
   * that haven't filled it in only get "pay at the front desk".
   */
  paymentInfo?: TenantPaymentInfo;
  /**
   * The studio's own image (rules, what to bring…) shown in the "reserva confirmada"
   * email, uploaded from Admin → Correos. Lives under the public `branding/` folder.
   */
  bookingEmailImageUrl?: string | null;
}

export type LegalDocKind = "privacy" | "terms";

/** A studio's own legal document: pasted text or an uploaded PDF (`format` says which one shows). */
export interface TenantLegalDoc {
  format: "text" | "pdf";
  text: string;
  fileUrl: string | null;
  /** Storage path of the PDF, kept so a replaced file can be deleted. */
  filePath: string | null;
  fileName: string | null;
  /** Draft (false) or live in the student app (true). */
  published: boolean;
  /** Bumped when staff ask students to accept it again; acceptances are tied to it. */
  version: number;
  updatedAt: Timestamp;
}

/**
 * One immutable record per acceptance of the studio's privacy notice + terms — proof of
 * exactly which versions a student agreed to, and when. Never updated or deleted; the
 * newest record per student is the one that counts.
 */
export interface LegalAcceptanceDoc {
  studentId: string;
  /** Version keys as produced by `resolveLegalDoc` (e.g. "platform-2", "studio-1"). */
  privacy: string;
  terms: string;
  acceptedAt: Timestamp;
  /** Where it happened: at account creation or on the prompt shown when a version changed. */
  via: "signup" | "prompt";
  userAgent: string;
}

/** The platform-wide default for one legal document, managed from /superadmin/legal. */
export interface PlatformLegalDoc {
  text: string;
  version: number;
  updatedAt: Timestamp;
}

/** `platformSettings/legalDocs`: a doc missing here falls back to the built-in template. */
export type PlatformLegalDocs = Partial<Record<LegalDocKind, PlatformLegalDoc>>;

export interface TenantPaymentInfo {
  bankName: string;
  accountHolder: string;
  /** 18-digit CLABE (Mexico) — what most people use to transfer. */
  clabe: string;
  /** Debit card number, for OXXO / card-to-card deposits. Optional. */
  cardNumber: string;
  /** Digits only; receives receipts sent by WhatsApp. Falls back to profile.whatsapp. */
  whatsapp: string;
  /** Free text: "Pon tu folio en el concepto", "También aceptamos efectivo en recepción"… */
  notes: string;
}

export interface TenantProfile {
  /** Short line above the studio name on the public page, e.g. "Pilates Reformer · Roma Norte, CDMX". */
  tagline?: string;
  description: string;
  heroImageUrl: string | null;
  instagramUrl: string;
  whatsapp: string;
  email: string;
  policies: string;
  amenities: string[];
}

export interface BranchDoc {
  name: string;
  address: string;
  createdAt: Timestamp;
  /** All optional: branches created before this feature existed don't have them yet. */
  phone?: string;
  /** @deprecated superseded by `photoUrls` (a real gallery). Kept so branches created
   * before the gallery existed still show their one photo — read through `photoUrls`
   * for display and fall back to this only when that's empty. */
  photoUrl?: string | null;
  /** Gallery shown on the student "Estudio" page. Optimized client-side on upload
   * (see src/lib/optimizeImage.ts) so a phone photo doesn't ship multiple MB. */
  photoUrls?: string[];
  /** Free text: parking, qué llevar, instrucciones para llegar — shown on la página de Estudio. */
  arrivalNote?: string;
}

export interface RoomSpot {
  spotNumber: number;
  label: string;
  /** Which row of the room's layout this spot sits in (0-indexed) — lets the admin
   * arrange beds the way they're actually laid out on the floor, instead of a flat
   * numbered list. Optional: rooms created before this feature existed don't have it,
   * and render as a single row. */
  row?: number;
}

export interface RoomDoc {
  name: string;
  capacity: number;
  spots: RoomSpot[];
  /** Spot numbers blocked for maintenance; excluded from available capacity without touching `capacity`. */
  blockedSpots: number[];
}

export interface InstructorDoc {
  name: string;
  bio: string;
  photoUrl: string | null;
  active: boolean;
}

export interface ClassTypeDoc {
  name: string;
  durationMinutes: number;
  requiredCredits: number;
  description: string;
  level: ClassLevel;
  /** Whether students see the level badge on this class. Absent = shown. */
  showLevel?: boolean;
  /** Validated classes a student needs before booking this type; 0 = no requirement.
   * Absent = legacy rule (the tenant's `minBasicClassesForAdvanced` for advanced types, else none). */
  minValidatedClasses?: number;
  /** Optional cover photo shown in the catalog. Optimized client-side on upload
   * (see src/lib/optimizeImage.ts). */
  photoUrl?: string | null;
}

export interface ScheduleDoc {
  branchId: string;
  roomId: string;
  classTypeId: string;
  instructorId: string;
  startAt: Timestamp;
  endAt: Timestamp;
  capacity: number;
  bookedCount: number;
  waitlistCount: number;
  status: ScheduleStatus;
  /** Spot numbers already claimed by a confirmed booking — lets students pick a free one. */
  takenSpots: number[];
  /** Beds staff set aside without a student (see the setSpotReservation function). Each one
   * is also in `takenSpots` and counted in `bookedCount`, so students see it as taken. */
  reservedSpots?: number[];
  /** Set when staff canceled the class (see the cancelSchedule function). */
  canceledAt?: Timestamp | null;
  cancelReason?: string | null;
}

/** Staff-only note on a bed set aside without a student (see the setSpotReservation function): who it is for and
 * where they come from. Lives outside the schedule because schedules are publicly readable.
 * Doc id: `${scheduleId}_${spotNumber}`. */
export interface SpotNoteDoc {
  scheduleId: string;
  spotNumber: number;
  note: string;
  updatedBy: string;
  updatedAt: Timestamp;
}

export interface BookingDoc {
  scheduleId: string;
  studentId: string;
  spotNumber: number | null;
  status: BookingStatus;
  passUsedId: string;
  createdAt: Timestamp;
  canceledAt: Timestamp | null;
  /** Who canceled it (the student herself, or staff from the panel). */
  canceledBy?: string;
  /** Set when staff booked on the student's behalf. */
  bookedBy?: string;
  /** Restrictions the admin knowingly bypassed (e.g. "no_credits", "waiver", "advanced_level"). */
  overrides?: string[];
  /** Set when the booking came from the waitlist (a spot opened up), not a direct booking. */
  promotedFromWaitlist?: boolean;
  /** Set when staff canceled the whole class (credit refunded in full). */
  canceledByStudio?: boolean;
  /**
   * `pending_payment` bookings are a seat held for a student without credits while their
   * package purchase is reviewed. The seat counts toward capacity until it's confirmed
   * (charged from the new pass) or released (payment rejected/canceled, or it expired).
   */
  holdPurchaseIntentId?: string | null;
  holdExpiresAt?: Timestamp | null;
  /** Where the booking came from. Absent = the studio's own app or panel. */
  source?: BookingSource;
  /** Set when a partner app (Wellhub, TotalPass) made the booking: no credits are charged. */
  external?: ExternalBookingRef;
}

export interface WaitlistEntryDoc {
  scheduleId: string;
  studentId: string;
  passId: string;
  position: number;
  createdAt: Timestamp;
}

export interface PackageDoc {
  name: string;
  creditAmount: number;
  price: number;
  validityDays: number;
  active: boolean;
  /** false = clase suelta / de prueba: no cuenta para Ritmo, Flow ni Club. Undefined = true. */
  rewardsEligible?: boolean;
}

export interface StudentPassDoc {
  studentId: string;
  packageId: string;
  initialCredits: number;
  remainingCredits: number;
  expiresAt: Timestamp;
  status: PassStatus;
  /** Optional: passes created before the finance module don't have these. */
  createdAt?: Timestamp;
  /** What the student paid for this pass (0 = courtesy); used to value unused credits. */
  pricePaid?: number;
  saleId?: string | null;
  // ── Rewards (written by Cloud Functions; see functions/src/rewards). ──
  depletedAt?: Timestamp | null;
  lastClassAt?: Timestamp | null;
  ritmoEarned?: boolean;
  ritmoBonus?: number;
  ritmoAppliedPassId?: string | null;
  /** Bonus credits added on creation (already included in initialCredits). */
  bonusCredits?: number;
  /** MXN discounted by "Flow" when it was bought. */
  flowDiscount?: number;
  /** 1..cycles: position in the Club streak. */
  clubCycle?: number;
  /** Snapshot of the package's rewardsEligible at purchase time. Undefined = true. */
  rewardsEligible?: boolean;
}

/** tenants/{t}/settings/rewards — the studio's three reward campaigns. */
export interface RewardsSettingsDoc {
  ritmo: {
    enabled: boolean;
    name: string;
    bonusCredits: number;
    /** "expiry": finish before the package expires. "days" (default): finish by `goalDaysByPackage`. */
    goalMode?: "days" | "expiry";
    goalDaysByPackage: Record<string, number>;
    /** Packages that take part. Undefined = every package that counts for rewards. */
    packageIds?: string[];
  };
  flow: {
    enabled: boolean;
    name: string;
    /** "percent" (default): `discountPct` off any package. "amount": fixed MXN per package. */
    discountType?: "percent" | "amount";
    discountPct: number;
    amountByPackage?: Record<string, number>;
    noticeDays: number;
    packageIds?: string[];
  };
  club: { enabled: boolean; name: string; cycles: number; reward: string; unitCost: number; packageIds?: string[] };
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export type RewardEventKind =
  | "ritmo_earned"
  | "ritmo_applied"
  | "flow_discount"
  | "club_completed"
  | "club_reset"
  | "club_delivered";

/** tenants/{t}/rewardEvents/{id} — append-only rewards ledger (server-written). */
export interface RewardEventDoc {
  studentId: string;
  passId: string;
  kind: RewardEventKind;
  /** Credits (ritmo) or MXN (flow, club cost). */
  value: number;
  at: Timestamp;
  label: string;
  seenAt: Timestamp | null;
  deliveredAt?: Timestamp | null;
  deliveredBy?: string | null;
}

/**
 * Audit record of a manual change to a pass's remaining credits by staff — e.g. a class
 * the student took before being registered. Written once, never edited.
 */
export interface CreditAdjustmentDoc {
  studentId: string;
  passId: string;
  packageName: string;
  /** Signed: -1 means one credit was taken away. */
  delta: number;
  before: number;
  after: number;
  /** Set when the adjustment also moved the pass's expiry (vigencia). */
  expiresBefore?: Timestamp;
  expiresAfter?: Timestamp;
  reason: string;
  by: string;
  byName: string;
  at: Timestamp;
}

export type PaymentMethod = "cash" | "transfer" | "card" | "courtesy";

/**
 * One money-in event: a package sold at the counter or a confirmed app purchase.
 * The finance dashboard reads this ledger. Written once, never edited — owner-only reads.
 */
export interface SaleDoc {
  studentId: string;
  packageId: string;
  packageName: string;
  credits: number;
  /** MXN, as charged (0 for a courtesy). */
  amount: number;
  method: PaymentMethod;
  source: "counter" | "app";
  branchId: string | null;
  passId: string;
  purchaseIntentId: string | null;
  soldAt: Timestamp;
  soldBy: string;
  /** Package list price and the "Flow" renewal discount (amount = listPrice − flowDiscount). */
  listPrice?: number;
  flowDiscount?: number;
  /** Corrections of `method` after the sale (Pagos/Finanzas → editar forma de pago). */
  methodChanges?: { from: PaymentMethod | null; to: PaymentMethod; by: string; at: Timestamp }[];
}

export interface EmergencyContact {
  name: string;
  phone: string;
  medicalNotes: string;
}

export interface UserDoc {
  email: string;
  displayName: string;
  phone: string;
  role: UserRole;
  tenantId: string | null;
  emergencyContact: EmergencyContact | null;
  /** Count of attended basic-level classes, used by the advanced-class gating rule. */
  validatedBasicClasses: number;
  /** `false` for a profile the studio created by hand (no Firebase Auth user yet). Absent = real account. */
  hasAccount?: boolean;
  /** Set on profiles created for a partner app's member (their id in that app). */
  wellhubUserId?: string;
  totalpassUserId?: string;
  /** Chosen by the student in their Perfil. Absent/null = colored initials. */
  avatar?: UserAvatar | null;
}

export type UserAvatar =
  /** One of the built-in illustrations (see src/lib/avatars.ts). */
  | { kind: "preset"; id: string }
  /** Their own photo, always at tenants/{tenantId}/avatars/{uid} (enforced by the rules). */
  | { kind: "photo"; url: string; path: string };

/** One immutable record per signature — the audit trail proving a student accepted a
 * specific version of the tenant's liability waiver, and when. Never updated or deleted. */
export interface WaiverSignatureDoc {
  studentId: string;
  version: number;
  fullNameTyped: string;
  signedAt: Timestamp;
}

/** "canceled": the student withdrew the request before it was reviewed. */
export type PurchaseIntentStatus = "pending" | "paid" | "failed" | "canceled";

/**
 * A student's self-serve "quiero comprar este paquete" request. No real payment gateway
 * is wired up yet — status stays "pending" until staff confirms the payment received in
 * person (cash/transfer/terminal) from /admin, which is what actually creates the
 * StudentPassDoc and flips this to "paid".
 */
export interface PurchaseIntentDoc {
  tenantId: string;
  studentId: string;
  packageId: string;
  packageName: string;
  creditAmount: number;
  price: number;
  validityDays: number;
  status: PurchaseIntentStatus;
  createdAt: Timestamp;
  /** Storage path of the transfer receipt the student uploaded (tenants/{t}/receipts/{uid}/…). */
  receiptPath?: string | null;
  receiptUrl?: string | null;
  receiptUploadedAt?: Timestamp | null;
  /** When staff confirmed/rejected it, or the student canceled it. */
  resolvedAt?: Timestamp | null;
  /** Set on confirmation: the ledger entry and how it was paid. */
  saleId?: string | null;
  paymentMethod?: PaymentMethod | null;
  /** Set when this purchase pays for a class seat held while payment is reviewed. */
  holdBookingId?: string | null;
  holdScheduleId?: string | null;
  /** e.g. "Reformer Intermedio · jueves 25 sep, 08:00" — shown to student and admin. */
  holdLabel?: string | null;
  holdExpiresAt?: Timestamp | null;
  holdStatus?: "held" | "confirmed" | "released" | null;
  /** Package list price and the "Flow" discount the server applied (`price` = what to pay). */
  listPrice?: number;
  flowDiscount?: number;
  /** Set on confirmation. */
  passId?: string | null;
}

/** Each email the app sends, grouped the way the owner switches them on/off in Admin → Correos. */
export type EmailKind = "bookingConfirmed" | "paymentReceived" | "paymentResult" | "classCanceled" | "ownerAlerts";

/**
 * tenants/{t}/emailConfig/settings — the studio's email sender (its own Gmail). Written
 * only by Cloud Functions; the app password is never here (it's encrypted server-side).
 */
export interface EmailSettingsDoc {
  connected: boolean;
  gmailUser: string;
  fromName: string;
  replyTo: string;
  kinds: Partial<Record<EmailKind, boolean>>;
  connectedAt: Timestamp | null;
  connectedBy: string | null;
  lastSentAt: Timestamp | null;
  lastError: { message: string; at: Timestamp } | null;
}

// ── The studio's subscription to the platform (mirrors functions/src/lib/types.ts) ──

/** platformBilling/settings — where studios transfer their subscription. */
export type PlatformBillingSettingsDoc = TenantPaymentInfo;

/** tenantBilling/{tenantId} */
export interface TenantBillingDoc {
  /** Mirrors tenant.platform.plan. */
  plan?: "founder" | "free" | "pro" | "premium";
  planName?: string;
  /** MXN per month. */
  monthlyPrice?: number;
  /** Last paid day, YYYY-MM-DD (Mexico City). */
  paidUntil: string | null;
  updatedAt: Timestamp;
  updatedBy: string | null;
  /** Monthly card subscription in Mercado Pago. */
  mp?: {
    preapprovalId: string;
    /** pending | authorized | paused | cancelled */
    status: string;
    amount: number;
    payerEmail: string;
    updatedAt: Timestamp;
  } | null;
}

export type PlatformPaymentStatus = "pending" | "approved" | "rejected";
export type PlatformPaymentMethod = "transfer" | "cash" | "other" | "mercadopago";

/** platformPayments/{id} */
export interface PlatformPaymentDoc {
  tenantId: string;
  tenantName: string;
  amount: number;
  months: number;
  method: PlatformPaymentMethod;
  status: PlatformPaymentStatus;
  receiptPath: string | null;
  note: string;
  source: "studio" | "platform";
  createdAt: Timestamp;
  createdBy: string;
  createdByName: string;
  reviewedAt: Timestamp | null;
  reviewedBy: string | null;
  rejectReason: string | null;
  paidUntil: string | null;
}

/** A partner app whose members book the studio's classes (see functions/src/integrations). */
export type IntegrationProvider = "wellhub" | "totalpass";
export type BookingSource = "app" | IntegrationProvider;

export interface ExternalBookingRef {
  provider: IntegrationProvider;
  /** The partner's id for this booking (what we answer and cancel with). */
  bookingId: string;
  /** The partner's id for the member (Wellhub ID / TotalPass user). */
  userId: string;
  /** When the member checked in from the partner app and we validated it. */
  checkInValidatedAt?: Timestamp | null;
}

/**
 * tenants/{t}/integrations/{provider} — the studio's link to a partner app. Owner-readable,
 * written only by Cloud Functions. The API token is NOT here (it's a platform secret).
 */
export interface IntegrationDoc {
  provider: IntegrationProvider;
  connected: boolean;
  /** The partner's id for this studio (Wellhub gym_id). */
  externalGymId: string;
  /** "mock" simulates every call (no requests leave the platform) until real credentials exist. */
  env: "mock" | "sandbox" | "production";
  /** Most seats per class the partner may sell (null/absent = any free seat). */
  maxSpotsPerClass?: number | null;
  connectedAt: Timestamp | null;
  connectedBy: string | null;
  lastEventAt?: Timestamp | null;
  lastSyncAt?: Timestamp | null;
  lastError?: { message: string; at: Timestamp } | null;
}

/**
 * tenants/{t}/integrations/totalpass_{branchId} — one TotalPass link per sede (each sede has
 * its own place_api_key). Owner-readable, written only by Cloud Functions; the key itself
 * lives encrypted in integrationSecrets and never reaches the browser.
 */
export interface TotalpassLinkDoc {
  provider: "totalpass";
  branchId: string;
  connected: boolean;
  env: "mock" | "staging" | "production";
  /** The sede's name in TotalPass (from its auth response). */
  placeName: string | null;
  /** The sede's active TotalPass plans; classes are published under `planId`. */
  plans: { id: number; name: string; code: string }[];
  planId: number | null;
  /** Most seats per class TotalPass may sell (null = any free seat). */
  maxSpotsPerClass: number | null;
  connectedAt: Timestamp | null;
  connectedBy: string | null;
  lastEventAt?: Timestamp | null;
  lastSyncAt?: Timestamp | null;
  lastError?: { message: string; at: Timestamp } | null;
}
