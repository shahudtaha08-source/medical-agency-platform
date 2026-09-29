"use client";

import { useAuthStore } from "@/store/auth-store";
import { CatalogueBrowser, ShopHero } from "@/components/storefront/catalogue-browser";

/**
 * Shree Mayur Medical — public medicine catalogue.
 *
 * DATA SOURCE: GET /api/catalog via the existing `useCustomerCatalog` hook
 * (→ `fetchCustomerCatalog` → the existing axios `apiClient` on
 * NEXT_PUBLIC_API_URL). Every row is production shop-catalog data; the
 * 253k-row master catalog endpoint (/api/medicines) is never called and no
 * medicine is hardcoded.
 *
 * AUTH: GET /api/catalog is a PUBLIC, read-only endpoint, so the catalogue
 * loads for an anonymous visitor — browsing medicines, live availability and
 * pricing never require an account.
 *
 * ORDERING: /api/cart is CUSTOMER-only, so `canOrder` (and therefore the
 * add-to-cart control) renders only for a signed-in CUSTOMER; everyone else
 * sees the browse-only card. This page never links to /admin, /staff or
 * /customer ERP surfaces.
 */
export default function ShopPage() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);

  const isAuthenticated = Boolean(token && user);
  const canOrder = isAuthenticated && user?.role === "CUSTOMER";

  return (
    <main id="main">
      <ShopHero />

      <section className="smr-shop-body">
        <div className="smr-section-inner">
          <CatalogueBrowser canOrder={canOrder} />
        </div>
      </section>
    </main>
  );
}
