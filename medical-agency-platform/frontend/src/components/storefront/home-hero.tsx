"use client";

import Link from "next/link";
import { HeroStage } from "@/components/storefront/hero-stage";
import { Magnetic } from "@/components/storefront/magnetic";
import { useHeroReveal } from "@/components/storefront/reveal";
import { STORE, STORE_PHONE_TEL, STORE_SECTIONS } from "@/lib/store-info";

/**
 * Hero — a faithful port of the source `#home` section, with the staggered
 * entrance driven by `useHeroReveal` instead of the original script's inline
 * style writes.
 *
 * "Shop Medicines" is the primary bridge into the live catalogue at /shop.
 */
export function HomeHero() {
  const labelIn = useHeroReveal(1);
  const line1In = useHeroReveal(2);
  const line2In = useHeroReveal(3);
  const subIn = useHeroReveal(4);
  const ctasIn = useHeroReveal(5);
  const scrollIn = useHeroReveal(6);

  return (
    <section className="smr-hero" id="home">
      <div className="smr-hero-bg" aria-hidden="true">
        <div className="smr-hero-grid" />
        <div className="smr-hero-glow" />
        <div className="smr-hero-noise" />
      </div>

      <HeroStage />

      <div className="smr-hero-content">
        <p className={`smr-hero-label${labelIn ? " is-in" : ""}`}>
          {STORE.heroLabel}
        </p>

        <h1 className="smr-hero-title">
          <span className="smr-line-mask">
            <span className={`smr-line-inner${line1In ? " is-in" : ""}`}>
              Shree Mayur
            </span>
          </span>
          <span className="smr-line-mask">
            <span className={`smr-line-inner${line2In ? " is-in" : ""}`}>
              Medical
            </span>
          </span>
        </h1>

        <p className={`smr-hero-sub${subIn ? " is-in" : ""}`}>
          {STORE.heroSubtitle}
        </p>

        <div className={`smr-hero-ctas${ctasIn ? " is-in" : ""}`}>
          <Magnetic cursorLabel="SHOP">
            <Link href="/shop" className="smr-btn smr-btn-primary">
              Shop Medicines
            </Link>
          </Magnetic>
          <Magnetic cursorLabel="MAP">
            <a
              href={STORE_SECTIONS.find((s) => s.id === "visit")?.href ?? "/#visit"}
              className="smr-btn smr-btn-ghost"
            >
              Get Directions
            </a>
          </Magnetic>
          <Magnetic cursorLabel="CALL">
            <a href={`tel:${STORE_PHONE_TEL}`} className="smr-btn smr-btn-ghost">
              Call Store
            </a>
          </Magnetic>
        </div>
      </div>

      <div
        className={`smr-scroll-indicator${scrollIn ? " is-in" : ""}`}
        aria-hidden="true"
      >
        <span>Scroll</span>
        <div className="smr-scroll-line" />
      </div>
    </section>
  );
}
