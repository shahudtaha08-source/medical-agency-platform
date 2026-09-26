/**
 * Shree Mayur Medical — store identity.
 *
 * SINGLE SOURCE OF TRUTH for the public storefront (homepage + /shop +
 * footer + contact). Every value here is copied VERBATIM from the original
 * Shree Mayur Medical website source (index.html): the JSON-LD Pharmacy
 * block, the visible address markup, the phone links, and both Google Maps
 * URLs. Nothing here is invented.
 *
 * This module intentionally contains NO staff/admin concerns and no
 * business data — the seller configuration lives in the existing
 * business-profile API (STAFF/ADMIN only) and is never surfaced publicly.
 */

export const STORE = {
  /** Display name used in the nav, hero, footer and metadata. */
  name: "Shree Mayur Medical",

  /** Page title / document title. */
  title: "Shree Mayur Medical | Pharmacy in Beed, Maharashtra",

  /** Meta description, verbatim from the source <meta name="description">. */
  description:
    "Shree Mayur Medical in Shahu Nagar, Beed, Maharashtra. Visit our store for medicines and everyday healthcare essentials.",

  /** Open Graph description, verbatim from the source OG block. */
  ogDescription: "Trusted medicines and everyday healthcare, right in the heart of Beed.",

  /** Hero eyebrow, verbatim from the source hero label. */
  heroLabel: "Your Local Healthcare Partner",

  /** Hero sub-line, verbatim from the source hero sub. */
  heroSubtitle: "Trusted medicines and everyday healthcare, right in the heart of Beed.",

  /** Browsers / mobile browser-chrome colour, verbatim: #0F4C3A. */
  themeColor: "#0F4C3A",
} as const;

/** Verbatim phone number as written on the source site. */
export const STORE_PHONE_DISPLAY = "+91 75881 79961";

/** E.164 form used for every tel: link (as in the source markup). */
export const STORE_PHONE_TEL = "+917588179961";

/**
 * Street address, line for line, exactly as rendered in the source
 * location section and footer.
 */
export const STORE_ADDRESS_LINES = [
  "Santoshimata Complex",
  "Near Santoshimata Talkies Corner",
  "Shahu Nagar, Pangri Road",
  "Beed, Maharashtra 431122",
] as const;

/** One-line address string — the source JSON-LD streetAddress + locality. */
export const STORE_ADDRESS_ONE_LINE =
  "Santoshimata Complex, Near Santoshimata Talkies Corner, Shahu Nagar, Pangri Road, Beed, Maharashtra 431122, India";

/** Locality / region used in the "About" section marks. */
export const STORE_LOCALITY = "Beed, Maharashtra";
export const STORE_TYPE = "Local Medical Store";

/** Structured pieces, matching the source JSON-LD PostalAddress. */
export const STORE_POSTAL = {
  streetAddress:
    "Santoshimata Complex, Near Santoshimata Talkies Corner, Shahu Nagar, Pangri Road",
  addressLocality: "Beed",
  addressRegion: "Maharashtra",
  postalCode: "431122",
  addressCountry: "IN",
} as const;

const MAPS_QUERY = encodeURIComponent(STORE_ADDRESS_ONE_LINE);

/** "Open in Google Maps" / "Get Directions" target — verbatim from source. */
export const STORE_MAPS_URL =
  `https://www.google.com/maps/search/?api=1&query=${MAPS_QUERY}`;

/** The embedded map iframe src — verbatim from source. */
export const STORE_MAPS_EMBED_URL = `https://maps.google.com/maps?q=${MAPS_QUERY}&output=embed`;

/** Copy used in the "Why Shree Mayur Medical" section — verbatim from source. */
export const STORE_WHY = [
  {
    title: "Trusted Local Presence",
    body: "A medical store rooted in the Beed community.",
  },
  {
    title: "Easy Access",
    body: "Located in Shahu Nagar, on Pangri Road, near Santoshimata Talkies Corner.",
  },
  {
    title: "Healthcare Essentials",
    body: "Everyday medicines and healthcare products kept close to hand.",
  },
  {
    title: "Personal Attention",
    body: "A local store where you're served by people who know the neighborhood.",
  },
] as const;

/** "What We Offer" service cards — verbatim copy + icon keys from source. */
export const STORE_SERVICES = [
  {
    title: "Medicines & Healthcare Products",
    body: "Everyday medicines and healthcare products for the local community.",
    icon: "flask",
  },
  {
    title: "Everyday Health Essentials",
    body: "Day-to-day health essentials for you and your family.",
    icon: "heart",
  },
  {
    title: "Personal Care",
    body: "Personal care products for everyday routines.",
    icon: "user",
  },
  {
    title: "Wellness Products",
    body: "Products that support everyday wellness and wellbeing.",
    icon: "sun",
  },
  {
    title: "Pharmacy Assistance",
    body: "In-store assistance from our pharmacy staff.",
    icon: "shield",
  },
] as const;

export type StoreServiceIcon = (typeof STORE_SERVICES)[number]["icon"];

/** Homepage section anchors, kept in one place so nav + footer agree. */
export const STORE_SECTIONS = [
  { id: "home", label: "Home", href: "/#home" },
  { id: "about", label: "About", href: "/#about" },
  { id: "services", label: "Services", href: "/#services" },
  { id: "shop", label: "Shop", href: "/shop" },
  { id: "visit", label: "Visit Us", href: "/#visit" },
  { id: "contact", label: "Contact", href: "/#contact" },
] as const;

/** schema.org JSON-LD, derived from the source document's ld+json block. */
export function storeJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Pharmacy",
    name: STORE.name,
    telephone: STORE_PHONE_DISPLAY,
    address: {
      "@type": "PostalAddress",
      streetAddress: STORE_POSTAL.streetAddress,
      addressLocality: STORE_POSTAL.addressLocality,
      addressRegion: STORE_POSTAL.addressRegion,
      postalCode: STORE_POSTAL.postalCode,
      addressCountry: STORE_POSTAL.addressCountry,
    },
    url: siteUrl,
  };
}
