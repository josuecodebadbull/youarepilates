/**
 * The public site's identity for search engines and link previews (WhatsApp, Facebook,
 * Google). One place, so titles, the sitemap, JSON-LD and the share image agree.
 */

/** Canonical origin. NEXT_PUBLIC_APP_URL overrides it (e.g. for a staging copy). */
export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://estudiolibre.com").replace(/\/$/, "");

export const SITE_NAME = "LIBRE";

/** ~60 chars: what Google shows as the blue link. */
export const SITE_TITLE = "LIBRE · Software para estudios de Pilates en México";

/** ~155 chars: Google's snippet and the WhatsApp preview text. */
export const SITE_DESCRIPTION =
  "Reservas por cama, lista de espera, paquetes de clases y una app con tu marca para tu estudio de Pilates reformer. Deja el WhatsApp y las hojas de cálculo.";

/** The share card's lines (kept short: WhatsApp crops long titles). */
export const SHARE_TITLE = "LIBRE · Llena tus reformers, no tu WhatsApp";
export const SHARE_DESCRIPTION =
  "El software para estudios de Pilates: tus alumnas reservan su cama en un link, tú cobras paquetes y ves tus finanzas. Pide tu demo.";

export const SITE_KEYWORDS = [
  "software para estudios de pilates",
  "sistema de reservas pilates",
  "app para estudio de pilates",
  "reservas pilates reformer",
  "agenda para estudio de pilates",
  "software pilates méxico",
  "control de paquetes de clases",
  "app de reservas con mi marca",
  "lista de espera clases pilates",
  "software para estudios boutique",
];
