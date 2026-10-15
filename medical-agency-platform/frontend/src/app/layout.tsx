import type { Metadata } from "next";
import { JetBrains_Mono, Manrope, Plus_Jakarta_Sans } from "next/font/google";
import { AppProviders } from "@/providers/app-providers";
import "./globals.css";
import "./storefront.css";

/** Monospace is retained for payment ids, batch numbers and stock movements. */
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

/**
 * Shree Mayur Medical brand fonts — the single typographic identity for the
 * whole app: Manrope (display) + Plus Jakarta Sans (body). Consumed by
 * BOTH the storefront stylesheet (via its own `--smr-*` aliases) and the ERP
 * portals (via the `font-sans` / `font-display` Tailwind mappings).
 */
const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-smm-display",
  display: "swap",
});
const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-smm-body",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Shree Mayur Medical",
  description:
    "Shree Mayur Medical, Beed — medicines, everyday healthcare essentials and our live medicine catalogue.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${jetbrainsMono.variable} ${manrope.variable} ${plusJakarta.variable}`}
    >
      <body className="font-sans antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
