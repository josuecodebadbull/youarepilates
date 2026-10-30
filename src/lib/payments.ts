import { Timestamp, doc, updateDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";

import { db, storage } from "@/lib/firebase/client";
import { optimizeImage } from "@/lib/optimizeImage";
import { normalizeWhatsapp } from "@/lib/tenantProfile";
import type { TenantDoc, TenantPaymentInfo } from "@/lib/types/firestore";

export const EMPTY_PAYMENT_INFO: TenantPaymentInfo = {
  bankName: "",
  accountHolder: "",
  clabe: "",
  cardNumber: "",
  whatsapp: "",
  notes: "",
};

/** Short, human-friendly reference for a purchase request ("YP-8F3K2A"). */
export function folioFor(purchaseIntentId: string): string {
  return `YP-${purchaseIntentId.slice(-6).toUpperCase()}`;
}

/** The studio's number for receipts: the payment one if set, otherwise the public profile one. */
export function studioWhatsapp(tenant: Pick<TenantDoc, "paymentInfo" | "profile">): string {
  return normalizeWhatsapp(tenant.paymentInfo?.whatsapp || tenant.profile?.whatsapp || "");
}

export function whatsappLink(number: string, text: string): string {
  const digits = normalizeWhatsapp(number);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function hasBankDetails(info?: TenantPaymentInfo): boolean {
  return !!info && !!(info.clabe || info.cardNumber);
}

/** "012180015012345678" → "012 180 01501234567 8" is hard to read; group in fours instead. */
export function groupDigits(value: string): string {
  return value.replace(/\D/g, "").replace(/(\d{4})(?=\d)/g, "$1 ");
}

/**
 * Uploads a transfer receipt (photo or PDF) to the student's private receipts folder
 * and attaches it to their pending purchase request. Photos are downscaled first so a
 * phone screenshot doesn't ship several MB.
 */
export async function uploadReceipt(params: {
  tenantId: string;
  studentId: string;
  purchaseIntentId: string;
  file: File;
}) {
  const { tenantId, studentId, purchaseIntentId, file } = params;
  const isPdf = file.type === "application/pdf";
  const { blob, contentType, extension } = isPdf
    ? { blob: file as Blob, contentType: "application/pdf", extension: "pdf" }
    : await optimizeImage(file);

  const path = `tenants/${tenantId}/receipts/${studentId}/${purchaseIntentId}-${Date.now()}.${extension}`;
  const fileRef = ref(storage, path);
  await uploadBytes(fileRef, blob, { contentType });
  const receiptUrl = await getDownloadURL(fileRef);

  await updateDoc(doc(db, "purchaseIntents", purchaseIntentId), {
    receiptPath: path,
    receiptUrl,
    receiptUploadedAt: Timestamp.now(),
  });
}
