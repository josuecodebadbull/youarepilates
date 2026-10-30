import Image from "next/image";

import { presetAvatar, presetAvatarSrc } from "@/lib/avatars";
import type { UserAvatar } from "@/lib/types/firestore";

const PALETTE = [
  "bg-rose-500",
  "bg-orange-500",
  "bg-amber-500",
  "bg-lime-600",
  "bg-emerald-500",
  "bg-teal-500",
  "bg-cyan-600",
  "bg-blue-500",
  "bg-indigo-500",
  "bg-violet-500",
  "bg-fuchsia-500",
  "bg-pink-500",
];

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = value.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash);
}

function initialsFor(name: string): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : "";
  return (first + last).toUpperCase();
}

interface AvatarProps {
  name: string;
  photoUrl?: string | null;
  /** A student's chosen avatar; takes precedence over `photoUrl`. */
  avatar?: UserAvatar | null;
  size?: number;
  /** Extra classes for the built-in avatar image (e.g. the animations in globals.css). */
  className?: string;
}

/**
 * Shows the real photo when there is one; otherwise a deterministic colored circle
 * with initials (same name always gets the same color) instead of a broken image or
 * a generic silhouette — no external avatar service, no extra network dependency.
 */
export function Avatar({ name, photoUrl, avatar, size = 40, className = "" }: AvatarProps) {
  if (avatar?.kind === "preset" && presetAvatar(avatar.id)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny static SVG, no optimization needed
      <img
        src={presetAvatarSrc(avatar.id)}
        alt=""
        aria-hidden
        width={size}
        height={size}
        className={`shrink-0 rounded-full ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  if (avatar?.kind === "photo") photoUrl = avatar.url;

  if (photoUrl) {
    return (
      <Image
        src={photoUrl}
        alt={name}
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  const color = PALETTE[hashString(name) % PALETTE.length] ?? "bg-gray-500";

  return (
    <div
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${color}`}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {initialsFor(name)}
    </div>
  );
}
