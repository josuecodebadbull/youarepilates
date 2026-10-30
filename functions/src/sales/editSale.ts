import { HttpsError, onCall } from "firebase-functions/v2/https";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb, Timestamp } from "../lib/admin";
import { requireRole } from "../lib/authz";
import type {
  PackageDoc,
  PaymentMethod,
  PurchaseIntentDoc,
  RewardEventDoc,
  RewardEventKind,
  SaleDoc,
  StudentPassDoc,
} from "../lib/types";
import { methodEarnsRewards, packageRewardsEligible, planRetroactiveRewards } from "../rewards/rewards";

/**
 * Corrects how a sale was paid (efectivo / transferencia / tarjeta) after the fact — e.g.
 * reception picked "tarjeta" but it was cash. Courtesies can't be switched to a paid method
 * (or back); those are sold again instead.
 *
 * Rewards only count for cash/transfer, so switching to or from card also updates the pass:
 *   - card → cash/transfer: the package gets, retroactively, what it would have received
 *     when it was bought (Flow discount, Club position, a pending Ritmo bonus) and counts
 *     for Ritmo from now on. With a Flow discount the amount charged may change, so the
 *     staff confirms it (`amount`); `dryRun` returns that preview without writing.
 *   - cash/transfer → card: it stops counting — refused if it already received a reward
 *     (Flow discount, Ritmo bonus, completed club), since that can't be undone here.
 *
 * The sale keeps a history of every change (`methodChanges`), and the matching purchase
 * request is updated too so Pagos → Historial shows the same.
 */

const PAID_METHODS: PaymentMethod[] = ["cash", "transfer", "card"];

interface Input {
  /** The ledger entry (tenants/{t}/sales/{id}). */
  saleId?: string;
  /** For app purchases confirmed before the ledger existed (no sale). */
  purchaseIntentId?: string;
  method: PaymentMethod;
  /** What was really charged, when the correction brings a Flow discount. */
  amount?: number;
  /** Only compute what the change would give; write nothing. */
  dryRun?: boolean;
}

export interface MethodChangePreview {
  listPrice: number;
  /** Amount recorded today. */
  currentAmount: number;
  flowDiscount: number;
  /** listPrice − flowDiscount. */
  suggestedAmount: number;
  clubCycle: number | null;
  clubCycles: number;
  bonusCredits: number;
}

export const updatePaymentMethod = onCall<Input>(async (request) => {
  const claims = requireRole(request, "staff", "tenant_owner");
  const tenantId = claims.tenantId;
  if (!tenantId) throw new HttpsError("failed-precondition", "Tu cuenta no está ligada a un estudio.");

  const { saleId, purchaseIntentId, method, dryRun = false } = request.data ?? ({} as Input);
  if (!PAID_METHODS.includes(method)) {
    throw new HttpsError("invalid-argument", "Elige efectivo, transferencia o tarjeta.");
  }
  if (!saleId && !purchaseIntentId) throw new HttpsError("invalid-argument", "Falta el pago a editar.");
  const amountInput = request.data.amount;
  if (amountInput !== undefined && (!Number.isFinite(Number(amountInput)) || Number(amountInput) < 0)) {
    throw new HttpsError("invalid-argument", "El monto no es válido.");
  }

  const uid = request.auth!.uid;
  const now = Timestamp.now();
  const tenantRef = adminDb.collection("tenants").doc(tenantId);

  return adminDb.runTransaction(async (tx) => {
    // ── Reads ──
    const saleRef = saleId ? tenantRef.collection("sales").doc(saleId) : null;
    const saleSnap = saleRef ? await tx.get(saleRef) : null;
    if (saleRef && !saleSnap?.exists) throw new HttpsError("not-found", "La venta no existe.");
    const sale = saleSnap?.data() as SaleDoc | undefined;

    const intentId = sale?.purchaseIntentId ?? purchaseIntentId ?? null;
    const intentRef = intentId ? adminDb.collection("purchaseIntents").doc(intentId) : null;
    const intentSnap = intentRef ? await tx.get(intentRef) : null;
    const intent = intentSnap?.exists
      ? (intentSnap.data() as PurchaseIntentDoc & { paymentMethod?: PaymentMethod })
      : null;
    if (intent && intent.tenantId !== tenantId) throw new HttpsError("permission-denied", "Ese pago es de otro estudio.");
    if (!sale && (!intent || intent.status !== "paid")) throw new HttpsError("not-found", "El pago no existe.");

    const current = sale?.method ?? intent?.paymentMethod ?? null;
    if (current === "courtesy") {
      throw new HttpsError("failed-precondition", "Una cortesía no se puede cambiar a pago. Registra la venta de nuevo.");
    }
    if (current === method) return { changed: false, preview: null };

    // Does the change move the pass in or out of the reward campaigns?
    const joins = !methodEarnsRewards(current) && methodEarnsRewards(method);
    const leaves = methodEarnsRewards(current) && !methodEarnsRewards(method);
    const passRef = (joins || leaves) && sale?.passId ? tenantRef.collection("studentPasses").doc(sale.passId) : null;
    const [passSnap, pkgSnap, clubSnap] = passRef
      ? await Promise.all([
          tx.get(passRef),
          tx.get(tenantRef.collection("packages").doc(sale!.packageId)),
          tx.get(
            tenantRef
              .collection("rewardEvents")
              .where("passId", "==", sale!.passId)
              .where("kind", "==", "club_completed")
              .limit(1),
          ),
        ])
      : [null, null, null];
    const pass = passSnap?.exists ? (passSnap.data() as StudentPassDoc) : null;
    const pkg = pkgSnap?.data() as PackageDoc | undefined;

    // card → cash/transfer: what the package should have received when it was bought.
    const listPrice = sale?.listPrice ?? pkg?.price ?? sale?.amount ?? 0;
    const retro =
      joins && pass && passRef && sale && packageRewardsEligible(pkg) && sale.amount > 0
        ? await planRetroactiveRewards(tx, tenantRef, passRef.id, pass, listPrice)
        : null;
    // A Flow discount it already got (sold before the cash/transfer rule) is kept, never given twice.
    const flowKept = pass?.flowDiscount ?? 0;
    if (retro && flowKept > 0) retro.flowDiscount = 0;

    if (dryRun) {
      const preview: MethodChangePreview | null = retro
        ? {
            listPrice,
            currentAmount: sale!.amount,
            flowDiscount: retro.flowDiscount,
            suggestedAmount: Math.max(0, listPrice - retro.flowDiscount),
            clubCycle: retro.clubCycle,
            clubCycles: retro.settings.club.cycles,
            bonusCredits: retro.bonusCredits,
          }
        : null;
      return { changed: false, preview };
    }

    if (leaves && pass) {
      const received = [
        (pass.flowDiscount ?? 0) > 0 && "descuento Flow",
        (pass.bonusCredits ?? 0) > 0 && "clases bonus de Ritmo",
        pass.ritmoEarned && "Reto Ritmo ganado",
        !clubSnap?.empty && "premio del Club",
      ].filter(Boolean);
      if (received.length) {
        throw new HttpsError(
          "failed-precondition",
          `Este paquete ya recibió recompensas (${received.join(", ")}), que solo aplican con efectivo o transferencia. No se puede cambiar a tarjeta.`,
        );
      }
    }

    // ── Writes ──
    const amount = retro && amountInput !== undefined ? Math.round(Number(amountInput)) : sale?.amount;
    if (saleRef && sale) {
      tx.update(saleRef, {
        method,
        methodChanges: FieldValue.arrayUnion({ from: current, to: method, by: uid, at: now }),
        ...(retro
          ? {
              amount,
              listPrice,
              flowDiscount: retro.flowDiscount || flowKept,
              credits: sale.credits + retro.bonusCredits,
            }
          : {}),
      });
    }
    if (intentRef && intent) {
      tx.update(intentRef, {
        paymentMethod: method,
        ...(retro ? { price: amount, listPrice, flowDiscount: retro.flowDiscount || flowKept } : {}),
      });
    }

    if (passRef && pass && leaves) {
      tx.update(passRef, { rewardsEligible: false, clubCycle: FieldValue.delete() });
    }

    if (passRef && pass && retro) {
      const bonus = retro.bonusCredits;
      const remaining = pass.remainingCredits + bonus;
      tx.update(passRef, {
        rewardsEligible: true,
        pricePaid: amount,
        ...(retro.flowDiscount ? { flowDiscount: retro.flowDiscount } : {}),
        ...(retro.clubCycle !== null ? { clubCycle: retro.clubCycle } : {}),
        ...(bonus
          ? {
              bonusCredits: (pass.bonusCredits ?? 0) + bonus,
              initialCredits: pass.initialCredits + bonus,
              remainingCredits: remaining,
              ...(remaining > 0 && pass.expiresAt.toMillis() > now.toMillis()
                ? { status: "active", depletedAt: null }
                : {}),
            }
          : {}),
      });

      const event = (kind: RewardEventKind, value: number, label: string) =>
        tx.set(tenantRef.collection("rewardEvents").doc(), {
          studentId: pass.studentId,
          passId: passRef.id,
          kind,
          value,
          at: now,
          label,
          seenAt: null,
          ...(kind === "club_completed" ? { deliveredAt: null, deliveredBy: null } : {}),
        } satisfies RewardEventDoc);
      const { settings } = retro;
      if (retro.flowDiscount) event("flow_discount", retro.flowDiscount, settings.flow.name);
      if (retro.earned && bonus) {
        tx.update(retro.earned.ref, { ritmoAppliedPassId: passRef.id });
        event("ritmo_applied", bonus, settings.ritmo.name);
      }
      if (retro.clubCycle !== null && retro.clubCycle === settings.club.cycles) {
        event("club_completed", settings.club.unitCost, `${settings.club.name} · ${settings.club.reward}`);
      }
    } else if (passRef && pass && joins && packageRewardsEligible(pkg) && (pass.pricePaid ?? 1) > 0) {
      // Legacy pass without a list price to judge: it simply counts from now on.
      tx.update(passRef, { rewardsEligible: true });
    }

    return { changed: true, preview: null };
  });
});
