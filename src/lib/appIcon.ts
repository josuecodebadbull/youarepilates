"use client";

import { doc, updateDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";

import { db, storage } from "@/lib/firebase/client";
import type { TenantAppIcon } from "@/lib/types/firestore";

/**
 * The studio's own logo and app icon (Admin → Perfil del estudio → Marca y app).
 * Icons are rendered in the browser from one uploaded image into the sizes phones ask for,
 * then stored under the public tenants/{t}/branding/ folder.
 */

export type IconFit = "contain" | "cover";

async function renderIcon(
  bitmap: ImageBitmap,
  size: number,
  { fit, background, padding }: { fit: IconFit; background: string; padding: number },
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen en este navegador.");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = "high";

  const box = size * (1 - padding * 2);
  const scale =
    fit === "cover"
      ? Math.max(box / bitmap.width, box / bitmap.height)
      : Math.min(box / bitmap.width, box / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.save();
  // "cover" fills the whole square: clip what spills out of it.
  ctx.beginPath();
  ctx.rect((size - box) / 2, (size - box) / 2, box, box);
  ctx.clip();
  ctx.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h);
  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No se pudo procesar la imagen en este navegador.");
  return blob;
}

/** A data URL of the 192px icon, for the live preview before saving. */
export async function previewIcon(file: File, fit: IconFit, background: string) {
  const bitmap = await createImageBitmap(file);
  const blob = await renderIcon(bitmap, 192, { fit, background, padding: fit === "cover" ? 0 : 0.12 });
  bitmap.close();
  return URL.createObjectURL(blob);
}

/** Renders every size, uploads them and saves them on the studio. */
export async function saveAppIcon(tenantId: string, file: File, fit: IconFit, background: string) {
  const bitmap = await createImageBitmap(file);
  const version = Date.now();
  const sizes: [keyof Omit<TenantAppIcon, "version" | "background" | "fit">, number, number][] = [
    // [field, pixels, padding]. Maskable keeps everything inside the 80% safe area.
    ["url512", 512, fit === "cover" ? 0 : 0.12],
    ["url192", 192, fit === "cover" ? 0 : 0.12],
    ["url180", 180, fit === "cover" ? 0 : 0.12],
    ["maskable512", 512, fit === "cover" ? 0.1 : 0.2],
  ];
  const urls = await Promise.all(
    sizes.map(async ([field, size, padding]) => {
      const blob = await renderIcon(bitmap, size, { fit, background, padding });
      const fileRef = ref(
        storage,
        `tenants/${tenantId}/branding/app-icon-${size}${field === "maskable512" ? "-maskable" : ""}-${version}.png`,
      );
      await uploadBytes(fileRef, blob, { contentType: "image/png" });
      return [field, await getDownloadURL(fileRef)] as const;
    }),
  );
  bitmap.close();
  const appIcon: TenantAppIcon = {
    ...(Object.fromEntries(urls) as Pick<TenantAppIcon, "url512" | "url192" | "url180" | "maskable512">),
    background,
    fit,
    version,
  };
  await updateDoc(doc(db, "tenants", tenantId), { "branding.appIcon": appIcon });
}

export async function removeAppIcon(tenantId: string) {
  await updateDoc(doc(db, "tenants", tenantId), { "branding.appIcon": null });
}

/** The logo shown in the panel and at the top of the student app (keeps transparency). */
export async function saveLogo(tenantId: string, file: File) {
  // PNG, not JPEG: logos usually have a transparent background (Safari can't encode WebP).
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No se pudo procesar la imagen en este navegador.");
  const fileRef = ref(storage, `tenants/${tenantId}/branding/logo-${Date.now()}.png`);
  await uploadBytes(fileRef, blob, { contentType: "image/png" });
  await updateDoc(doc(db, "tenants", tenantId), { "branding.logoUrl": await getDownloadURL(fileRef) });
}

export async function removeLogo(tenantId: string) {
  await updateDoc(doc(db, "tenants", tenantId), { "branding.logoUrl": null });
}

export async function saveAppName(tenantId: string, appName: string) {
  await updateDoc(doc(db, "tenants", tenantId), { "branding.appName": appName.trim().slice(0, 30) || null });
}
