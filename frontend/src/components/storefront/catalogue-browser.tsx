"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useCustomerCatalog } from "@/hooks/use-shop-catalog";
import { useDebounce } from "@/hooks/use-debounce";
import { useCartStore } from "@/store/cart-store";
import {
  MedicineCard,
  ShopSkeletonGrid,
  ShopState,
} from "@/components/storefront/medicine-card";
import { STORE } from "@/lib/store-info";
import type { CustomerCatalogItem } from "@/types/shop-catalog";

const PAGE_SIZE = 24;

/**
 * The interactive half of /shop.
 *
 * Mounted ONLY once a session token exists (GET /api/catalog is a guarded
 * backend endpoint), which is why the hook is called unconditionally here:
 * the component itself is the auth gate, so no request is ever issued for an
 * anonymous visitor and no `enabled` flag has to be threaded through the
 * existing hook.
 *
 * All data comes from the live `useCustomerCatalog` hook
 * (GET /api/catalog → production shop catalog). No medicine is hardcoded.
 */
export function CatalogueBrowser({ canOrder }: { canOrder: boolean }) {
  const fetchCart = useCartStore((s) => s.fetchCart);

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [page, setPage] = useState(1);

  // Signed-in customers get their server cart loaded so the add-to-cart flow
  // matches the customer portal.
  useEffect(() => {
    if (canOrder) fetchCart();
  }, [canOrder, fetchCart]);

  const params = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      search: debouncedSearch || undefined,
    }),
    [page, debouncedSearch],
  );

  const { data, isLoading, isFetching, isError } = useCustomerCatalog(params);

  const rows: CustomerCatalogItem[] = data?.data ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = data?.meta.totalPages ?? 0;
  const showSkeleton = isLoading || (isFetching && rows.length === 0);

  return (
    <>
      <div className="smr-shop-toolbar">
        <label className="smr-search">
          <Search size={16} aria-hidden="true" style={{ color: "var(--smr-ink-400)" }} />
          <span className="sr-only">Search medicines</span>
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by medicine name…"
            type="search"
            autoComplete="off"
          />
        </label>

        <span className="smr-count" aria-live="polite">
          {showSkeleton
            ? "Loading catalogue…"
            : `${total.toLocaleString("en-IN")} ${
                total === 1 ? "medicine" : "medicines"
              }`}
        </span>
      </div>

      {isError ? (
        <ShopState
          variant="error"
          title="We couldn't load the catalogue"
          body="Something went wrong on our side. Please try again in a few moments."
          action={
            <button
              type="button"
              className="smr-btn smr-btn-forest"
              onClick={() => window.location.reload()}
            >
              Try again
            </button>
          }
        />
      ) : showSkeleton ? (
        <ShopSkeletonGrid count={12} />
      ) : rows.length === 0 ? (
        debouncedSearch ? (
          <ShopState
            variant="empty"
            title={`No matches for “${debouncedSearch}”`}
            body="Try a shorter name or a different spelling."
            action={
              <button
                type="button"
                className="smr-btn smr-btn-forest"
                onClick={() => setSearch("")}
              >
                Clear search
              </button>
            }
          />
        ) : (
          <ShopState
            variant="empty"
            title="No medicines available yet"
            body="Our shop catalog is being set up. Please check back soon."
          />
        )
      ) : (
        <>
          <div
            className="smr-medicine-grid"
            style={{ opacity: isFetching ? 0.6 : 1 }}
          >
            {rows.map((item) => (
              <MedicineCard key={item.id} item={item} canOrder={canOrder} />
            ))}
          </div>

          {totalPages > 1 && (
            <nav className="smr-pagination" aria-label="Catalogue pages">
              <button
                type="button"
                className="smr-page-btn"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || isFetching}
                aria-label="Previous page"
              >
                <ChevronLeft size={15} />
              </button>

              <span className="smr-page-btn is-current" aria-current="page">
                {page}
              </span>
              <span className="smr-page-status">
                of {totalPages.toLocaleString("en-IN")} pages
              </span>

              <button
                type="button"
                className="smr-page-btn"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages || isFetching}
                aria-label="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

/** Band header for /shop — server-renderable, no state. */
export function ShopHero() {
  return (
    <section className="smr-shop-hero">
      <div className="smr-hero-bg" aria-hidden="true">
        <div className="smr-hero-grid" />
        <div className="smr-hero-glow" />
      </div>
      <div
        className="smr-section-inner"
        style={{ position: "relative", zIndex: 2 }}
      >
        <p className="smr-eyebrow smr-eyebrow-light">Medicine Catalogue</p>
        <h1 className="smr-shop-hero-title">Shop medicines from our shelves.</h1>
        <p className="smr-shop-hero-sub">
          Live availability and pricing from {STORE.name}, Beed. Prices shown
          are the store&apos;s own prices.
        </p>
      </div>
    </section>
  );
}
