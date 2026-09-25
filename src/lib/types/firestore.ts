import type { Timestamp } from "firebase/firestore";

export type UserRole =
  | "superadmin"
  | "tenant_owner"
  | "staff"
  | "instructor"
  | "student";

export type SubscriptionStatus = "active" | "past_due" | "canceled";
export type ScheduleStatus = "scheduled" | "in_progress" | "completed" | "canceled";
export type BookingStatus = "confirmed" | "attended" | "no_show" | "canceled" | "canceled_late";
export type PassStatus = "active" | "depleted" | "expired";
export type ClassLevel = "basico" | "intermedio" | "avanzado" | "embarazo_postparto";

/** Custom claims injected into the Firebase Auth JWT. Kept in sync by onUserCreate/setUserRole. */
export interface AuthClaims {
  tenantId: string | null;
  role: UserRole;
  branchIds: string[];
}

export interface TenantDoc {
  name: string;
  slug: string;
  branding: {
    logoUrl: string | null;
    primaryHex: string;
    secondaryHex: string;
  };
  settings: {
    cancelWindowHours: number;
    lateCancelPenaltyCredits: number;
    minBasicClassesForAdvanced: number;
  };
  subscriptionStatus: SubscriptionStatus;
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
   * Studio-wide info shown on the student PWA's "Estudio" page: description, hero
   * image, contact/social links, amenities and policies. Optional because tenants
   * created before this feature existed don't have it yet — always read through
   * `DEFAULT_TENANT_PROFILE` (src/lib/tenantProfile.ts) rather than assuming it exists.
   */
  profile?: TenantProfile;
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
}

export interface BookingDoc {
  scheduleId: string;
  studentId: string;
  spotNumber: number | null;
  status: BookingStatus;
  passUsedId: string;
  createdAt: Timestamp;
  canceledAt: Timestamp | null;
  /** Set when staff booked on the student's behalf. */
  bookedBy?: string;
  /** Restrictions the admin knowingly bypassed (e.g. "no_credits", "waiver", "advanced_level"). */
  overrides?: string[];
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
}

export interface StudentPassDoc {
  studentId: string;
  packageId: string;
  initialCredits: number;
  remainingCredits: number;
  expiresAt: Timestamp;
  status: PassStatus;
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
}

/** One immutable record per signature — the audit trail proving a student accepted a
 * specific version of the tenant's liability waiver, and when. Never updated or deleted. */
export interface WaiverSignatureDoc {
  studentId: string;
  version: number;
  fullNameTyped: string;
  signedAt: Timestamp;
}

export type PurchaseIntentStatus = "pending" | "paid" | "failed";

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
}
