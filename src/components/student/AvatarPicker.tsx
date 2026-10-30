"use client";

import { useRef, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { Camera, Check } from "lucide-react";

import { db, storage } from "@/lib/firebase/client";
import { optimizeImage } from "@/lib/optimizeImage";
import { PRESET_AVATARS } from "@/lib/avatars";
import type { UserAvatar } from "@/lib/types/firestore";
import { Avatar } from "@/components/ui/Avatar";
import { Modal } from "@/components/ui/Modal";

/** Avatars are shown small (≤ 96px), so a 512px photo is plenty. */
const PHOTO_MAX_DIMENSION = 512;

/**
 * The student's avatar at the top of their Perfil, with a picker to choose one of the
 * built-in avatars, upload their own photo, or go back to their initials. Each choice
 * saves immediately.
 */
export function AvatarPicker({
  tenantId,
  userId,
  name,
  avatar,
}: {
  tenantId: string;
  userId: string;
  name: string;
  avatar: UserAvatar | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // One fixed path per student, so a new photo overwrites the previous one.
  const photoPath = `tenants/${tenantId}/avatars/${userId}`;

  async function save(next: UserAvatar | null, busyKey: string) {
    setBusy(busyKey);
    setError(null);
    try {
      await updateDoc(doc(db, "users", userId), { avatar: next });
      // Switching away from a photo: remove it (best effort — nothing points at it anymore).
      if (avatar?.kind === "photo" && next?.kind !== "photo") {
        await deleteObject(ref(storage, photoPath)).catch(() => undefined);
      }
      setOpen(false);
    } catch {
      setError("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePhoto(file: File | null) {
    if (!file) return;
    setBusy("photo");
    setError(null);
    try {
      const { blob, contentType } = await optimizeImage(file, PHOTO_MAX_DIMENSION);
      const photoRef = ref(storage, photoPath);
      await uploadBytes(photoRef, blob, { contentType });
      // Same path every time: bust caches so the new photo shows right away.
      const url = `${await getDownloadURL(photoRef)}&v=${Date.now()}`;
      await updateDoc(doc(db, "users", userId), { avatar: { kind: "photo", url, path: photoPath } });
      setOpen(false);
    } catch {
      setError("No se pudo subir la foto. Intenta con otra imagen.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group relative shrink-0 rounded-full"
        aria-label="Cambiar avatar"
      >
        <Avatar name={name || "?"} avatar={avatar} size={72} className="avatar-idle" />
        <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-ink text-white group-hover:bg-black">
          <Camera className="h-3.5 w-3.5" strokeWidth={2} />
        </span>
      </button>

      {open && (
        <Modal title="Elige tu avatar" subtitle="Así te verán en el estudio" onClose={() => setOpen(false)}>
          <div className="space-y-5">
            <div className="flex justify-center">
              {/* Keyed by the choice so the "pop" replays every time it changes. */}
              <Avatar
                key={avatar?.kind === "preset" ? avatar.id : (avatar?.kind ?? "initials")}
                name={name || "?"}
                avatar={avatar}
                size={96}
                className="avatar-selected"
              />
            </div>

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white p-3 text-sm font-semibold text-ink hover:bg-gray-50 disabled:opacity-60"
            >
              <Camera className="h-4 w-4" strokeWidth={2} />
              {busy === "photo" ? "Subiendo..." : "Subir mi foto"}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => handlePhoto(e.target.files?.[0] ?? null)}
            />

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">O elige uno</p>
              <div className="grid grid-cols-4 gap-3">
                {PRESET_AVATARS.map((preset) => {
                  const selected = avatar?.kind === "preset" && avatar.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => save({ kind: "preset", id: preset.id }, preset.id)}
                      disabled={busy !== null}
                      aria-label={preset.label}
                      aria-pressed={selected}
                      className={`relative flex justify-center rounded-full p-0.5 transition-transform hover:scale-105 disabled:opacity-60 ${
                        selected ? "ring-2 ring-ink ring-offset-2" : ""
                      }`}
                    >
                      <Avatar
                        name={preset.label}
                        avatar={{ kind: "preset", id: preset.id }}
                        size={60}
                        className={selected ? "avatar-selected" : ""}
                      />
                      {selected && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-ink text-white">
                          <Check className="h-3 w-3" strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {avatar && (
              <button
                type="button"
                onClick={() => save(null, "initials")}
                disabled={busy !== null}
                className="w-full text-center text-sm font-semibold text-ink-soft hover:text-ink disabled:opacity-60"
              >
                {busy === "initials" ? "Guardando..." : "Usar mis iniciales"}
              </button>
            )}

            {error && <p className="text-center text-sm text-red-600">{error}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}
