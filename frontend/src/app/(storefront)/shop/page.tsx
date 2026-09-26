"use client";

import Link from "next/link";
import { useAuthStore } from "@/store/auth-store";
import { CatalogueBrowser, ShopHero } from "@/components/storefront/catalogue-browser";
import { Magnetic } from "@/components/storefront/magnetic";
import { ShopState } from "@/components/storefront/medicine-card";
import { STORE } from "@/lib/store-info";

/**
 * Shree Mayur Medical — public medicine catalogue.
 *
 * DATA SOURCE: GET /api/catalog via the existing `useCustomerCatalog` hook
 * (→ `fetchCustomerCatalog` → the existing axios `apiClient` on
 * NEXT_PUBLIC_API_URL). Every row is production shop-catalog data; the
 * 253k-row master catalog endpoint (/api/medicines) is never called and no
 * medicine is hardcoded.
 *
 * AUTH: /api/catalog is a guarded backend endpoint, so `CatalogueBrowser`
 * mounts only once a session exists. Anonymous visitors get an honest
 * "sign in to browse" panel — never a spinner, an error, or a fake
 * catalogue.
 *
 * ORDERING: /api/cart is CUSTOMER-only, so add-to-cart renders only for a
 * signed-in customer. This page never links to /admin, /staff or /customer
 * ERP surfaces.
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
          {isAuthenticated ? (
            <CatalogueBrowser canOrder={canOrder} />
          ) : (
            <ShopState
              variant="gate"
              title="Sign in to browse the catalogue"
              body={`Live medicine availability and pricing from ${STORE.name} are shown to signed-in customers. Sign in or create an account to start shopping.`}
              action={
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <Magnetic cursorLabel="SIGN IN">
                    <Link href="/login" className="smr-btn smr-btn-forest">
                      Sign in
                    </Link>
                  </Magnetic>
                  <Magnetic cursorLabel="JOIN">
                    <Link href="/register" className="smr-btn smr-btn-ghost">
                      Create an account
                    </Link>
                  </Magnetic>
                </div>
              }
            />
          )}
        </div>
      </section>
    </main>
  );
}
