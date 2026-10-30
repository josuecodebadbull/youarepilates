import { HttpsError, onCall } from "firebase-functions/v2/https";
import type { DocumentReference } from "firebase-admin/firestore";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import { APP_BASE_URL } from "../lib/email";
import type {
  BookingDoc,
  BranchDoc,
  ClassTypeDoc,
  InstructorDoc,
  PackageDoc,
  PaymentMethod,
  PurchaseIntentDoc,
  RoomDoc,
  SaleDoc,
  ScheduleDoc,
  StudentPassDoc,
  TenantDoc,
  UserDoc,
  WaiverSignatureDoc,
  WaitlistEntryDoc,
} from "../lib/types";

/** Rows of `perRow` beds each, so the demo layout looks like a real room floor plan. */
function makeSpots(count: number, perRow = 4) {
  return Array.from({ length: count }, (_, i) => ({
    spotNumber: i + 1,
    label: `Cama ${i + 1}`,
    row: Math.floor(i / perRow),
  }));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Demo students. No email on purpose: the booking/payment triggers skip them, so no real inbox gets demo mail. */
const DEMO_STUDENTS = [
  { name: "Valeria Gómez", avatar: "brazos-arriba" },
  { name: "Daniela Torres", avatar: "teaser" },
  { name: "Fernanda Ríos", avatar: "eucalipto" },
  { name: "Lucía Mendoza", avatar: "plancha" },
  { name: "Andrea Castillo", avatar: "gota" },
  { name: "Paola Jiménez", avatar: "respira" },
  { name: "Regina Navarro", avatar: "puente" },
  { name: "Camila Ortega", avatar: "cumbre" },
  { name: "Mónica Salas", avatar: "aro" },
  { name: "Sofía Aguilar", avatar: "cuarto-luna" },
  { name: "Renata Vega", avatar: "pelota" },
  { name: "Ximena Cruz", avatar: "piedras" },
];

/**
 * Fills the tenant with a complete, realistic studio so an owner can explore every
 * screen and flow without typing test data first: studio profile and payment details
 * (only where still empty), branches with photos, rooms, class types for every level,
 * instructors, packages, ~2 weeks of schedules starting today, and demo students with
 * credits, bookings (one class full with a waitlist), waiver signatures and purchase
 * requests in every state.
 *
 * Additive: running it again adds another set. Demo students are flagged `demo: true`
 * so resetTenantData removes them too.
 */
export const generateDemoData = onCall(async (request) => {
  const claims = requireRole(request, "tenant_owner", "staff");
  if (!claims.tenantId) {
    throw new HttpsError("failed-precondition", "Tu cuenta no está asignada a ningún estudio.");
  }
  const tenantId = claims.tenantId;
  const tenantRef = adminDb.collection("tenants").doc(tenantId);
  const tenantSnap = await tenantRef.get();
  if (!tenantSnap.exists) {
    throw new HttpsError("not-found", "El estudio no existe.");
  }
  const tenant = tenantSnap.data() as TenantDoc & {
    profile?: Record<string, unknown>;
    paymentInfo?: Record<string, unknown>;
  };

  const now = Date.now();
  const nowTs = Timestamp.now();
  const baseUrl = APP_BASE_URL.value().replace(/\/$/, "");
  const photoUrl = `${baseUrl}/landing/sala.png`;
  const batch = adminDb.batch();

  // ── Studio profile & payment details: fill only what the owner hasn't set ──
  const profile = tenant.profile ?? {};
  const isEmpty = (value: unknown) =>
    value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
  const profileDefaults: Record<string, unknown> = {
    tagline: "Pilates Reformer · Roma Norte, CDMX",
    description:
      "Clases de Pilates Reformer en grupos reducidos para todos los niveles. Trabaja fuerza, postura y movilidad con instructores certificados, en un espacio pensado para que disfrutes cada sesión.",
    heroImageUrl: photoUrl,
    whatsapp: "525500000000",
    instagramUrl: "https://instagram.com/youarepilates",
    email: "hola@example.com",
    policies:
      "Cancela sin costo hasta 12 h antes de tu clase.\nLlega 10 minutos antes para ajustar tu reformer.\nUsa calcetas antiderrapantes.\nLos paquetes son personales e intransferibles.",
    amenities: ["Regaderas", "Lockers", "Agua purificada", "Grupos reducidos", "Calcetas a la venta", "Wi-Fi"],
  };
  const nextProfile = { ...profile };
  for (const [key, value] of Object.entries(profileDefaults)) {
    if (isEmpty(profile[key])) nextProfile[key] = value;
  }
  const tenantUpdate: Record<string, unknown> = { profile: nextProfile };
  if (!tenant.paymentInfo || isEmpty(tenant.paymentInfo.clabe)) {
    tenantUpdate.paymentInfo = {
      bankName: "Banco de ejemplo",
      accountHolder: "Estudio de ejemplo S.A. de C.V.",
      clabe: "000000000000000000",
      cardNumber: "",
      whatsapp: "",
      notes: "DATOS DE EJEMPLO — reemplázalos en Pagos antes de recibir alumnos reales.",
    };
  }
  batch.update(tenantRef, tenantUpdate);

  // ── Branches & rooms ──
  const branch1Ref = tenantRef.collection("branches").doc();
  const branch2Ref = tenantRef.collection("branches").doc();
  batch.set(branch1Ref, {
    name: "Sucursal Roma",
    address: "Av. Álvaro Obregón 120, Roma Norte, Cuauhtémoc, CDMX",
    createdAt: nowTs,
    phone: "55 0000 0001",
    photoUrls: [photoUrl],
    arrivalNote: "Estacionamiento en la calle de al lado. Toca el timbre del 2º piso y llega 10 minutos antes.",
  } satisfies BranchDoc);
  batch.set(branch2Ref, {
    name: "Sucursal Del Valle",
    address: "Av. Coyoacán 1450, Del Valle Centro, Benito Juárez, CDMX",
    createdAt: nowTs,
    phone: "55 0000 0002",
    photoUrls: [photoUrl],
    arrivalNote: "Hay estacionamiento gratuito en el sótano del edificio. Trae tus calcetas antiderrapantes.",
  } satisfies BranchDoc);

  const roomARef = branch1Ref.collection("rooms").doc();
  const roomBRef = branch1Ref.collection("rooms").doc();
  const roomCRef = branch2Ref.collection("rooms").doc();
  batch.set(roomARef, { name: "Sala Reformer", capacity: 8, spots: makeSpots(8), blockedSpots: [] } satisfies RoomDoc);
  batch.set(roomBRef, { name: "Sala Mat", capacity: 12, spots: makeSpots(12, 6), blockedSpots: [] } satisfies RoomDoc);
  batch.set(roomCRef, {
    name: "Sala Reformer Del Valle",
    capacity: 10,
    spots: makeSpots(10, 5),
    blockedSpots: [10],
  } satisfies RoomDoc);

  // ── Class types: one per level ──
  const types = {
    mat: { ref: tenantRef.collection("classTypes").doc(), duration: 50 },
    flow: { ref: tenantRef.collection("classTypes").doc(), duration: 50 },
    adv: { ref: tenantRef.collection("classTypes").doc(), duration: 55 },
    prenatal: { ref: tenantRef.collection("classTypes").doc(), duration: 45 },
  };
  batch.set(types.mat.ref, {
    name: "Mat Fundamentals",
    durationMinutes: 50,
    requiredCredits: 1,
    description: "Fundamentos de Pilates en colchoneta: respiración, centro y control. Ideal para empezar.",
    level: "basico",
  } satisfies ClassTypeDoc);
  batch.set(types.flow.ref, {
    name: "Reformer Intermedio",
    durationMinutes: 50,
    requiredCredits: 1,
    description: "Secuencias fluidas en reformer para fortalecer y alargar. Necesitas conocer lo básico.",
    level: "intermedio",
  } satisfies ClassTypeDoc);
  batch.set(types.adv.ref, {
    name: "Reformer Avanzado",
    durationMinutes: 55,
    requiredCredits: 1,
    description: "Fuerza, control y equilibrio con resortes más ligeros y transiciones exigentes.",
    level: "avanzado",
  } satisfies ClassTypeDoc);
  batch.set(types.prenatal.ref, {
    name: "Embarazo y Postparto",
    durationMinutes: 45,
    requiredCredits: 1,
    description: "Clase adaptada y segura para el embarazo y la recuperación postparto.",
    level: "embarazo_postparto",
  } satisfies ClassTypeDoc);

  // ── Instructors ──
  const instructorRefs = [0, 1, 2, 3].map(() => tenantRef.collection("instructors").doc());
  const instructors: InstructorDoc[] = [
    {
      name: "Ana Torres",
      bio: "Instructora certificada en Reformer con 6 años de experiencia. Le encanta trabajar postura y fuerza de centro.",
      photoUrl: null,
      active: true,
    },
    {
      name: "Mariana López",
      bio: "Especialista en Pilates terapéutico y rehabilitación de espalda baja. Clases cuidadosas y muy técnicas.",
      photoUrl: null,
      active: true,
    },
    {
      name: "Sofía Hernández",
      bio: "Instructora de Mat y de clases para embarazo y postparto. Certificada en Pilates prenatal.",
      photoUrl: null,
      active: true,
    },
    {
      name: "Marco Díaz",
      bio: "Dio clases hasta el mes pasado. Se conserva su historial.",
      photoUrl: null,
      active: false,
    },
  ];
  instructorRefs.forEach((ref, i) => batch.set(ref, instructors[i]!));

  // ── Packages ──
  const packageDefs: (PackageDoc & { ref: DocumentReference })[] = [
    { ref: tenantRef.collection("packages").doc(), name: "Clase suelta", creditAmount: 1, price: 280, validityDays: 15, active: true, rewardsEligible: false },
    { ref: tenantRef.collection("packages").doc(), name: "Pack 5 clases", creditAmount: 5, price: 1250, validityDays: 30, active: true },
    { ref: tenantRef.collection("packages").doc(), name: "Pack 10 clases", creditAmount: 10, price: 2200, validityDays: 45, active: true },
    { ref: tenantRef.collection("packages").doc(), name: "Pack 20 clases", creditAmount: 20, price: 4000, validityDays: 90, active: true },
    { ref: tenantRef.collection("packages").doc(), name: "Promo verano (oculta)", creditAmount: 8, price: 1500, validityDays: 30, active: false },
  ];
  for (const { ref, ...pkg } of packageDefs) batch.set(ref, pkg satisfies PackageDoc);

  // ── Schedules: today (remaining slots) + next ~2 weeks, never on Sunday ──
  const dayPlan = [
    { room: roomARef, branch: branch1Ref, type: types.flow, instructor: instructorRefs[0]!, hour: 7, capacity: 8 },
    { room: roomBRef, branch: branch1Ref, type: types.mat, instructor: instructorRefs[2]!, hour: 9, capacity: 12 },
    { room: roomCRef, branch: branch2Ref, type: types.prenatal, instructor: instructorRefs[2]!, hour: 11, capacity: 9 },
    { room: roomARef, branch: branch1Ref, type: types.adv, instructor: instructorRefs[1]!, hour: 18, capacity: 8 },
    { room: roomCRef, branch: branch2Ref, type: types.flow, instructor: instructorRefs[1]!, hour: 19, capacity: 9 },
  ];
  interface PlannedSchedule {
    ref: DocumentReference;
    doc: ScheduleDoc;
  }
  const schedules: PlannedSchedule[] = [];
  // Class hours are Mexico City wall-clock time (fixed UTC−6, no DST since 2022). Cloud
  // Functions run in UTC, so plain setHours(7) would put a "7:00" class at 1:00 a.m. local.
  const CDMX_OFFSET_MS = 6 * 60 * 60 * 1000;
  const local = new Date(now - CDMX_OFFSET_MS); // UTC fields of this = Mexico City clock
  const todayUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let offset = 0, days = 0; days < 13; offset++) {
    const day = new Date(todayUtc + offset * DAY_MS);
    if (day.getUTCDay() === 0) continue;
    days++;
    for (const slot of dayPlan) {
      const startAt = new Date(day.getTime() + slot.hour * 60 * 60 * 1000 + CDMX_OFFSET_MS);
      if (startAt.getTime() < now + 30 * 60_000) continue; // skip slots already past today
      const endAt = new Date(startAt.getTime() + slot.type.duration * 60_000);
      schedules.push({
        ref: tenantRef.collection("schedules").doc(),
        doc: {
          branchId: slot.branch.id,
          roomId: slot.room.id,
          classTypeId: slot.type.ref.id,
          instructorId: slot.instructor.id,
          startAt: Timestamp.fromDate(startAt),
          endAt: Timestamp.fromDate(endAt),
          capacity: slot.capacity,
          bookedCount: 0,
          waitlistCount: 0,
          status: "scheduled",
          takenSpots: [],
        },
      });
    }
  }

  // ── Demo students, their passes and bookings (all computed in memory, written once) ──
  const students = DEMO_STUDENTS.map((s, i) => ({
    ref: adminDb.collection("users").doc(),
    doc: {
      email: "",
      displayName: s.name,
      phone: `55 0000 ${String(1000 + i).slice(-4)}`,
      role: "student",
      tenantId,
      validatedBasicClasses: i < 4 ? 10 : i % 3,
      hasAccount: false,
      demo: true,
      avatar: { kind: "preset", id: s.avatar },
    } as UserDoc & { demo: true; avatar: { kind: "preset"; id: string } },
  }));
  students.forEach((s) => batch.set(s.ref, s.doc));

  // The first 9 have an active pass; the last 3 have no credits. #5 expires in 4 days.
  const METHODS: PaymentMethod[] = ["cash", "transfer", "card", "transfer", "cash"];
  const sales: { ref: DocumentReference; doc: SaleDoc }[] = [];
  const soldBy = request.auth!.uid;
  /** Records the sale behind a pass, `daysAgo` days back, at the counter of branch 1 or 2. */
  function saleFor(passRef: DocumentReference, studentId: string, pkg: PackageDoc & { ref: DocumentReference }, daysAgo: number, n: number) {
    const ref = tenantRef.collection("sales").doc();
    sales.push({
      ref,
      doc: {
        studentId,
        packageId: pkg.ref.id,
        packageName: pkg.name,
        credits: pkg.creditAmount,
        amount: pkg.price,
        method: METHODS[n % METHODS.length]!,
        source: "counter",
        branchId: n % 3 === 0 ? branch2Ref.id : branch1Ref.id,
        passId: passRef.id,
        purchaseIntentId: null,
        soldAt: Timestamp.fromMillis(now - daysAgo * DAY_MS - (n % 7) * 60 * 60 * 1000),
        soldBy,
      },
    });
    return ref.id;
  }

  const passes = students.slice(0, 9).map((student, i) => {
    const pkg = packageDefs[i % 3 === 0 ? 3 : i % 3 === 1 ? 2 : 1]!;
    const validity = i === 5 ? 4 : pkg.validityDays;
    const daysAgo = 2 + i * 3;
    const ref = tenantRef.collection("studentPasses").doc();
    return {
      ref,
      studentIndex: i,
      doc: {
        studentId: student.ref.id,
        packageId: pkg.ref.id,
        initialCredits: pkg.creditAmount,
        remainingCredits: pkg.creditAmount,
        expiresAt: Timestamp.fromMillis(now + validity * DAY_MS),
        status: "active",
        createdAt: Timestamp.fromMillis(now - daysAgo * DAY_MS),
        pricePaid: pkg.price,
        saleId: saleFor(ref, student.ref.id, pkg, daysAgo, i),
      } as StudentPassDoc,
      pkg,
    };
  });

  // Older, already used-up packages: sales history for the last ~2 months.
  for (let n = 0; n < 22; n++) {
    const student = students[n % students.length]!;
    const pkg = packageDefs[[0, 1, 2, 1, 0, 3, 2][n % 7]!]!;
    const daysAgo = 5 + Math.round((n * 55) / 22);
    const ref = tenantRef.collection("studentPasses").doc();
    batch.set(ref, {
      studentId: student.ref.id,
      packageId: pkg.ref.id,
      initialCredits: pkg.creditAmount,
      remainingCredits: 0,
      expiresAt: Timestamp.fromMillis(now - daysAgo * DAY_MS + pkg.validityDays * DAY_MS),
      status: "depleted",
      createdAt: Timestamp.fromMillis(now - daysAgo * DAY_MS),
      pricePaid: pkg.price,
      saleId: saleFor(ref, student.ref.id, pkg, daysAgo, n + 9),
    } satisfies StudentPassDoc);
  }

  const bookings: { ref: DocumentReference; doc: BookingDoc }[] = [];
  const waitlist: { ref: DocumentReference; doc: WaitlistEntryDoc }[] = [];
  function book(schedule: PlannedSchedule, passIndex: number) {
    const pass = passes[passIndex]!;
    if (pass.doc.remainingCredits < 1 || schedule.doc.bookedCount >= schedule.doc.capacity) return;
    const spot = schedule.doc.bookedCount + 1;
    pass.doc.remainingCredits -= 1;
    schedule.doc.bookedCount += 1;
    schedule.doc.takenSpots = [...schedule.doc.takenSpots, spot];
    bookings.push({
      ref: tenantRef.collection("bookings").doc(),
      doc: {
        scheduleId: schedule.ref.id,
        studentId: pass.doc.studentId,
        spotNumber: spot,
        status: "confirmed",
        passUsedId: pass.ref.id,
        createdAt: nowTs,
        canceledAt: null,
      },
    });
  }

  // First advanced class: full (8/8) with one person waiting.
  const fullClass = schedules.find((s) => s.doc.classTypeId === types.adv.ref.id);
  if (fullClass) {
    for (let p = 0; p < 8; p++) book(fullClass, p);
    waitlist.push({
      ref: tenantRef.collection("waitlist").doc(),
      doc: { scheduleId: fullClass.ref.id, studentId: passes[8]!.doc.studentId, position: 1, createdAt: nowTs },
    });
    fullClass.doc.waitlistCount = 1;
  }
  // The next dozen classes get a varied number of students.
  schedules
    .filter((s) => s !== fullClass)
    .slice(0, 12)
    .forEach((schedule, i) => {
      const count = [3, 5, 2, 6, 4, 1, 5, 3, 7, 2, 4, 6][i]!;
      for (let k = 0; k < count; k++) book(schedule, (i + k * 2) % passes.length);
    });

  for (const pass of passes) {
    if (pass.doc.remainingCredits === 0) pass.doc.status = "depleted";
    batch.set(pass.ref, pass.doc);
  }
  schedules.forEach((s) => batch.set(s.ref, s.doc));
  sales.forEach((s) => batch.set(s.ref, s.doc));
  bookings.forEach((b) => batch.set(b.ref, b.doc));
  waitlist.forEach((w) => batch.set(w.ref, w.doc));

  // ── Waiver signatures for half of them (current version) ──
  const waiverVersion = tenant.waiver?.version ?? 0;
  if (waiverVersion > 0) {
    students.slice(0, 6).forEach((student) => {
      batch.set(tenantRef.collection("waiverSignatures").doc(), {
        studentId: student.ref.id,
        version: waiverVersion,
        fullNameTyped: student.doc.displayName,
        signedAt: nowTs,
        method: "paper",
      } satisfies WaiverSignatureDoc);
    });
  }

  // ── Purchase requests in every state ──
  function intent(studentIndex: number, pkgIndex: number, status: PurchaseIntentDoc["status"], hoursAgo: number) {
    const pkg = packageDefs[pkgIndex]!;
    const createdAt = Timestamp.fromMillis(now - hoursAgo * 60 * 60 * 1000);
    batch.set(adminDb.collection("purchaseIntents").doc(), {
      tenantId,
      studentId: students[studentIndex]!.ref.id,
      packageId: pkg.ref.id,
      packageName: pkg.name,
      creditAmount: pkg.creditAmount,
      price: pkg.price,
      validityDays: pkg.validityDays,
      status,
      createdAt,
      ...(status === "pending" ? {} : { resolvedAt: Timestamp.fromMillis(createdAt.toMillis() + 60 * 60 * 1000) }),
      demo: true,
    } as PurchaseIntentDoc & { demo: true });
  }
  intent(9, 2, "pending", 2);
  intent(10, 0, "pending", 20);
  intent(11, 1, "pending", 30);
  intent(0, 3, "paid", 72);
  intent(1, 2, "paid", 50);
  intent(2, 1, "paid", 26);
  intent(3, 2, "failed", 40);

  await batch.commit();

  return {
    created: true,
    students: students.length,
    schedules: schedules.length,
    bookings: bookings.length,
  };
});
