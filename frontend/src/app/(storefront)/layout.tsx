import type { Metadata, Viewport } from "next";
import { SiteNav } from "@/components/storefront/site-nav";
import { SiteFooter } from "@/components/storefront/site-footer";
import { STORE } from "@/lib/store-info";

/**
 * Storefront shell for the public Shree Mayur Medical site (`/` and `/shop`).
 *
 * This is a route group, not a path segment — it adds no URL prefix. It only
 * supplies the public chrome (nav + footer), the `.smr` design-system scope,
 * and the brand metadata.
 *
 * Deliberately absent: any reference to /admin, /staff, /customer, the ERP
 * navigation, or the seller business profile. The public brand site never
 * exposes staff/admin surfaces.
 */
export const metadata: Metadata = {
  title: {
    default: STORE.title,
    template: `%s | ${STORE.name}`,
  },
  description: STORE.description,
  applicationName: STORE.name,
  keywords: [
    "Shree Mayur Medical",
    "medical store Beed",
    "pharmacy Beed",
    "medicines Beed",
    "Shahu Nagar Beed",
  ],
  robots: { index: true, follow: true },
  openGraph: {
    title: STORE.title,
    description: STORE.ogDescription,
    type: "website",
    siteName: STORE.name,
  },
  twitter: {
    card: "summary",
    title: STORE.title,
    description: STORE.description,
  },
};

export const viewport: Viewport = {
  themeColor: STORE.themeColor,
  width: "device-width",
  initialScale: 1,
};

export default function StorefrontLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="smr">
      <a href="#main" className="smr-skip-link">
        Skip to content
      </a>
      <SiteNav />
      {children}
      <SiteFooter />
    </div>
  );
}
