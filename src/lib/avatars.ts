export interface PresetAvatar {
  id: string;
  label: string;
}

/**
 * Built-in avatars a student can pick instead of uploading a photo. Each id maps to
 * `public/avatars/{id}.svg` (square 100×100 artwork, cropped to a circle when shown).
 * Ids are stored in Firestore — never rename one.
 */
export const PRESET_AVATARS: PresetAvatar[] = [
  { id: "brazos-arriba", label: "Brazos arriba" },
  { id: "teaser", label: "Teaser" },
  { id: "plancha", label: "Plancha" },
  { id: "puente", label: "Puente" },
  { id: "columna", label: "Columna" },
  { id: "respira", label: "Respira" },
  { id: "resorte", label: "Resorte" },
  { id: "aro", label: "Aro" },
  { id: "pelota", label: "Pelota" },
  { id: "tapete", label: "Tapete" },
  { id: "eucalipto", label: "Eucalipto" },
  { id: "gota", label: "Gota" },
  { id: "piedras", label: "Piedras" },
  { id: "cumbre", label: "Cumbre" },
  { id: "cuarto-luna", label: "Cuarto de luna" },
  { id: "rayos", label: "Rayos" },
];

export function presetAvatar(id: string): PresetAvatar | undefined {
  return PRESET_AVATARS.find((a) => a.id === id);
}

export function presetAvatarSrc(id: string): string {
  return `/avatars/${id}.svg`;
}
