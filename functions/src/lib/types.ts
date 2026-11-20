import type { Timestamp } from "firebase-admin/firestore";

export type UserRole = "superadmin" | "tenant_owner" | "staff" | "instructor" | "student";
export type ScheduleStatus = "scheduled" | "in_progress" | "completed" | "canceled";
export type BookingStatus = "confirmed" | "attended" | "no_show" | "canceled" | "canceled_late" | "pending_payment";
export type PassStatus = "active" | "depleted" | "expired";
export type ClassLevel = "basico" | "intermedio" | "avanzado" | "embarazo_postparto";

export interface AuthClaims {
  tenantId: string | null;
  role: UserRole;
  branchIds: string[];
}

export type SubscriptionStatus = "active" | "past_due" | "canceled";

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
  /** Optional: tenants created before this feature existed don't have it yet. */
  waiver?: {
    text: string;
    version: number;
  };
  /** Only the bits the backend reads (for reply-to in emails). */
  profile?: { email?: string };
  /** The studio's own image (rules, what to bring…) shown in the "reserva confirmada" email. */
  bookingEmailImageUrl?: string | null;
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
  photoUrl?: string | null;
}

export interface BranchDoc {
  name: string;
  address: string;
  createdAt: Timestamp;
  phone?: string;
  /** @deprecated superseded by `photoUrls`. */
  photoUrl?: string | null;
  photoUrls?: string[];
  arrivalNote?: string;
}

export interface RoomDoc {
  name: string;
  capacity: number;
  spots: { spotNumber: number; label: string; row?: number }[];
  blockedSpots: number[];
}

export interface InstructorDoc {
  name: string;
  bio: string;
  photoUrl: string | null;
  active: boolean;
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
  takenSpots: number[];
  /** Beds staff set aside without a student (see setSpotReservation). Each one is also in
   * `takenSpots` and counted in `bookedCount`. */
  reservedSpots?: number[];
  /** Set when staff canceled the class (see cancelSchedule). */
  canceledAt?: Timestamp | null;
  cancelReason?: string | null;
}

/** Staff-only note on a bed set aside without a student (see setSpotReservation): who it is for and
 * where they come from. Lives outside the schedule because schedules are publicly readable.
 * Doc id: `${scheduleId}_${spotNumber}`. */
export interface SpotNoteDoc {
  scheduleId: string;
  spotNumber: number;
  note: string;
  updatedBy: string;
  updatedAt: Timestamp;
}

export interface WaiverSignatureDoc {
  studentId: string;
  version: number;
  fullNameTyped: string;
  signedAt: Timestamp;
  /** Set when staff recorded a paper signature on the student's behalf. */
  method?: "paper";
  recordedBy?: string;
}

export interface BookingDoc {
  scheduleId: string;
  studentId: string;
  spotNumber: number | null;
  status: BookingStatus;
  passUsedId: string | null;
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

export type PaymentMethod = "cash" | "transfer" | "card" | "courtesy";

/** Finance ledger entry (tenants/{t}/sales) — mirrors the web app's SaleDoc. */
export interface SaleDoc {
  studentId: string;
  packageId: string;
  packageName: string;
  credits: number;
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

export interface PurchaseIntentDoc {
  tenantId: string;
  studentId: string;
  packageId: string;
  packageName: string;
  creditAmount: number;
  price: number;
  validityDays: number;
  status: "pending" | "paid" | "failed" | "canceled";
  createdAt: Timestamp;
  receiptPath?: string | null;
  saleId?: string | null;
  /** Set when this purchase pays for a held seat (see bookClassSession's `payWithPackageId`). */
  holdBookingId?: string | null;
  holdScheduleId?: string | null;
  holdLabel?: string | null;
  holdExpiresAt?: Timestamp | null;
  holdStatus?: "held" | "confirmed" | "released" | null;
  /** Package list price, and the "Flow" discount the server applied (`price` = what to pay). */
  listPrice?: number;
  flowDiscount?: number;
  /** Set on confirmation. */
  passId?: string | null;
}

export interface WaitlistEntryDoc {
  scheduleId: string;
  studentId: string;
  position: number;
  createdAt: Timestamp;
}

export interface StudentPassDoc {
  studentId: string;
  packageId: string;
  initialCredits: number;
  remainingCredits: number;
  expiresAt: Timestamp;
  status: PassStatus;
  createdAt?: Timestamp;
  pricePaid?: number;
  saleId?: string | null;
  // ── Rewards (see rewards/rewards.ts). Absent on passes created before the feature. ──
  /** When remainingCredits reached 0 (cleared again if a refund brings credits back). */
  depletedAt?: Timestamp | null;
  /** Start of the last class charged to this pass — what "Ritmo" measures. */
  lastClassAt?: Timestamp | null;
  /** Reto Ritmo met with this pass; `ritmoBonus` credits go to the next pass. */
  ritmoEarned?: boolean;
  ritmoBonus?: number;
  /** The pass that received this pass's Ritmo bonus (so it's applied once). */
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

/** tenants/{t}/rewardEvents/{id} — append-only ledger (metrics, cost, and the student's celebrations). */
export interface RewardEventDoc {
  studentId: string;
  passId: string;
  kind: RewardEventKind;
  /** Credits (ritmo) or MXN (flow, club cost). */
  value: number;
  at: Timestamp;
  /** Campaign name / prize at the time, so old events read right after a rename. */
  label: string;
  /** The student saw the celebration (set by the student app). */
  seenAt: Timestamp | null;
  /** club_completed only: when reception handed over the prize. */
  deliveredAt?: Timestamp | null;
  deliveredBy?: string | null;
}

export interface UserDoc {
  email: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  tenantId: string | null;
  validatedBasicClasses: number;
  /** `false` for a profile the studio created by hand (no Firebase Auth user yet). Absent = real account. */
  hasAccount?: boolean;
  /** Set on profiles created for a partner app's member (their id in that app). */
  wellhubUserId?: string;
  totalpassUserId?: string;
}

/** Each email the app sends, grouped the way the owner switches them on/off in Admin → Correos. */
export type EmailKind = "bookingConfirmed" | "paymentReceived" | "paymentResult" | "classCanceled" | "ownerAlerts";

/**
 * tenants/{t}/emailConfig/settings — the studio's email sender (its own Gmail).
 * Owner-readable; written only by Cloud Functions. The app password is NOT here: it's
 * encrypted in emailCredentials/{t}, which no client can read.
 */
export interface EmailSettingsDoc {
  connected: boolean;
  /** The Gmail/Workspace address that sends (and authenticates). */
  gmailUser: string;
  fromName: string;
  /** Where students' replies go (defaults to the studio's contact email). */
  replyTo: string;
  kinds: Partial<Record<EmailKind, boolean>>;
  connectedAt: Timestamp | null;
  connectedBy: string | null;
  lastSentAt: Timestamp | null;
  lastError: { message: string; at: Timestamp } | null;
}

// ── The studio's subscription to the platform (see platform/billing.ts) ──

/** platformBilling/settings — where studios transfer their subscription, set in /superadmin/pagos. */
export interface PlatformBillingSettingsDoc {
  bankName: string;
  accountHolder: string;
  clabe: string;
  cardNumber: string;
  whatsapp: string;
  notes: string;
}

/** tenantBilling/{tenantId} — what the studio pays and until when it's covered. */
export interface TenantBillingDoc {
  /** Mirrors tenant.platform.plan. */
  plan?: "founder" | "free" | "pro" | "premium";
  planName: string;
  /** MXN per month. */
  monthlyPrice: number;
  /** Last paid day, YYYY-MM-DD (Mexico City). Null until the first payment or a date is set. */
  paidUntil: string | null;
  updatedAt: Timestamp;
  updatedBy: string | null;
  /** Monthly card subscription in Mercado Pago (see platform/mpSubscriptions.ts). */
  mp?: MpSubscriptionInfo | null;
}

export interface MpSubscriptionInfo {
  preapprovalId: string;
  /** Mercado Pago's preapproval status: pending | authorized | paused | cancelled. */
  status: string;
  amount: number;
  payerEmail: string;
  updatedAt: Timestamp;
}

export type PlatformPaymentStatus = "pending" | "approved" | "rejected";
export type PlatformPaymentMethod = "transfer" | "cash" | "other" | "mercadopago";

/** platformPayments/{id} — a subscription payment: reported by the studio or recorded by the platform team. */
export interface PlatformPaymentDoc {
  tenantId: string;
  tenantName: string;
  amount: number;
  months: number;
  method: PlatformPaymentMethod;
  status: PlatformPaymentStatus;
  /** Storage path of the transfer receipt (tenants/{t}/platformReceipts/…), when there is one. */
  receiptPath: string | null;
  note: string;
  /** "studio": the owner uploaded a receipt. "platform": recorded by the platform team. */
  source: "studio" | "platform";
  createdAt: Timestamp;
  createdBy: string;
  createdByName: string;
  reviewedAt: Timestamp | null;
  reviewedBy: string | null;
  rejectReason: string | null;
  /** The `paidUntil` this payment left the studio with (set on approval). */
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
