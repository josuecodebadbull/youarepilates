import type { Timestamp } from "firebase-admin/firestore";

export type UserRole = "superadmin" | "tenant_owner" | "staff" | "instructor" | "student";
export type ScheduleStatus = "scheduled" | "in_progress" | "completed" | "canceled";
export type BookingStatus = "confirmed" | "attended" | "no_show" | "canceled" | "canceled_late";
export type PassStatus = "active" | "depleted" | "expired";
export type ClassLevel = "basico" | "intermedio" | "avanzado" | "embarazo_postparto";

export interface AuthClaims {
  tenantId: string | null;
  role: UserRole;
  branchIds: string[];
}

export type SubscriptionStatus = "active" | "past_due" | "canceled";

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
  /** Optional: tenants created before this feature existed don't have it yet. */
  waiver?: {
    text: string;
    version: number;
  };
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
  /** Set when staff booked on the student's behalf. */
  bookedBy?: string;
  /** Restrictions the admin knowingly bypassed (e.g. "no_credits", "waiver", "advanced_level"). */
  overrides?: string[];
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
}
