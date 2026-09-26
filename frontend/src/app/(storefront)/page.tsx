import Link from "next/link";
import { HomeHero } from "@/components/storefront/home-hero";
import { CapsuleVisual } from "@/components/storefront/capsule-visual";
import { Magnetic } from "@/components/storefront/magnetic";
import { Reveal } from "@/components/storefront/reveal";
import { ServiceIcon } from "@/components/storefront/service-icon";
import { SiteLoader } from "@/components/storefront/site-loader";
import { TiltCard } from "@/components/storefront/tilt-card";
import {
  STORE,
  STORE_ADDRESS_LINES,
  STORE_LOCALITY,
  STORE_MAPS_EMBED_URL,
  STORE_MAPS_URL,
  STORE_PHONE_DISPLAY,
  STORE_PHONE_TEL,
  STORE_SERVICES,
  STORE_TYPE,
  STORE_WHY,
} from "@/lib/store-info";

/**
 * Shree Mayur Medical — public home / store experience.
 *
 * A direct conversion of the original static homepage into Next.js App
 * Router server components:
 *   section order, copy, address, phone, map and visual language are all
 *   preserved; only the behaviour is React.
 *
 * Every piece of store data comes from `@/lib/store-info`, which mirrors the
 * source site verbatim. No staff/admin surface is referenced anywhere here.
 */
export default function StorefrontHomePage() {
  return (
    <>
      <SiteLoader label={STORE.name} />

      <main id="main">
        <HomeHero />

        {/* ---------- ABOUT ---------- */}
        <section className="smr-about" id="about">
          <div className="smr-section-inner">
            <div className="smr-about-grid">
              <div>
                <Reveal className="smr-eyebrow">About Us</Reveal>
                <Reveal className="smr-section-title">
                  Healthcare, closer to home.
                </Reveal>
              </div>
              <div className="smr-about-copy">
                <Reveal>
                  <p>
                    Shree Mayur Medical is a local medical store serving customers
                    in Beed, Maharashtra. Located in Shahu Nagar on Pangri Road, the
                    store provides medicines and everyday healthcare essentials to
                    the surrounding community.
                  </p>
                </Reveal>
                <Reveal>
                  <p>
                    Our focus stays simple &mdash; making sure the essentials are on
                    the shelf and the people who walk through our door are looked
                    after.
                  </p>
                </Reveal>
                <Reveal className="smr-about-marks">
                  <div className="smr-mark">
                    <span className="smr-mark-label">Location</span>
                    <span className="smr-mark-value">{STORE_LOCALITY}</span>
                  </div>
                  <div className="smr-mark">
                    <span className="smr-mark-label">Store Type</span>
                    <span className="smr-mark-value">{STORE_TYPE}</span>
                  </div>
                  <div className="smr-mark">
                    <span className="smr-mark-label">Medicines</span>
                    <span className="smr-mark-value">
                      <Link href="/shop" data-cursor="BROWSE">
                        Browse the catalogue
                      </Link>
                    </span>
                  </div>
                </Reveal>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- SERVICES ---------- */}
        <section className="smr-services" id="services">
          <div className="smr-section-inner">
            <Reveal className="smr-eyebrow">What We Offer</Reveal>
            <Reveal className="smr-section-title">
              Everyday healthcare essentials.
            </Reveal>

            <div className="smr-service-grid">
              {STORE_SERVICES.map((service, i) => (
                <Reveal key={service.title}>
                  <TiltCard className="smr-service-card">
                    <div className="smr-service-index">
                      {String(i + 1).padStart(2, "0")}
                    </div>
                    <div className="smr-service-icon" aria-hidden="true">
                      <ServiceIcon name={service.icon} />
                    </div>
                    <h3>{service.title}</h3>
                    <p>{service.body}</p>
                  </TiltCard>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- WHY CHOOSE US ---------- */}
        <section className="smr-why" id="why">
          <div className="smr-section-inner">
            <Reveal className="smr-eyebrow">Why {STORE.name}</Reveal>
            <Reveal className="smr-section-title">
              Built around the neighborhood.
            </Reveal>

            <div className="smr-why-grid">
              {STORE_WHY.map((item, i) => (
                <Reveal key={item.title} className="smr-why-item">
                  <span className="smr-why-num">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- STORE EXPERIENCE ---------- */}
        <section className="smr-store-exp" id="store">
          <div className="smr-store-exp-bg" aria-hidden="true">
            <div className="smr-store-exp-glow" />
          </div>
          <div className="smr-section-inner">
            <div className="smr-store-exp-inner">
              <div>
                <Reveal className="smr-eyebrow smr-eyebrow-light">
                  Store Experience
                </Reveal>
                <Reveal className="smr-section-title smr-title-light">
                  Precision on every shelf.
                </Reveal>
                <Reveal className="smr-store-exp-text">
                  <p>
                    Every visit to {STORE.name} is built around care and attention
                    &mdash; a store where the essentials are always within reach.
                  </p>
                </Reveal>
                <Reveal>
                  <div style={{ marginTop: 28 }}>
                    <Magnetic cursorLabel="SHOP">
                      <Link href="/shop" className="smr-btn smr-btn-primary">
                        Shop Medicines
                      </Link>
                    </Magnetic>
                  </div>
                </Reveal>
              </div>
              <Reveal>
                <CapsuleVisual />
              </Reveal>
            </div>
          </div>
        </section>

        {/* ---------- LOCATION ---------- */}
        <section className="smr-location" id="visit">
          <div className="smr-section-inner">
            <Reveal className="smr-eyebrow">Store Location</Reveal>
            <Reveal className="smr-section-title">
              Find {STORE.name}
            </Reveal>

            <div className="smr-location-grid">
              <Reveal className="smr-location-details">
                <address>
                  <strong>{STORE.name}</strong>
                  {STORE_ADDRESS_LINES.map((line) => (
                    <span key={line}>
                      {line}
                      <br />
                    </span>
                  ))}
                </address>
                <div>
                  <Magnetic cursorLabel="MAP">
                    <a
                      href={STORE_MAPS_URL}
                      target="_blank"
                      rel="noopener"
                      className="smr-btn smr-btn-primary"
                    >
                      Open in Google Maps
                    </a>
                  </Magnetic>
                </div>
              </Reveal>

              <Reveal className="smr-map-frame">
                <iframe
                  title={`${STORE.name} location map`}
                  src={STORE_MAPS_EMBED_URL}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </Reveal>
            </div>
          </div>
        </section>

        {/* ---------- CONTACT ---------- */}
        <section className="smr-contact" id="contact">
          <div className="smr-contact-bg" aria-hidden="true" />
          <div className="smr-section-inner">
            <Reveal className="smr-eyebrow smr-eyebrow-light">
              Get In Touch
            </Reveal>
            <Reveal className="smr-section-title smr-title-light">
              Need to find us?
            </Reveal>
            <Reveal className="smr-contact-phone">
              <a href={`tel:${STORE_PHONE_TEL}`}>{STORE_PHONE_DISPLAY}</a>
            </Reveal>
            <Reveal className="smr-contact-ctas">
              <Magnetic cursorLabel="CALL">
                <a href={`tel:${STORE_PHONE_TEL}`} className="smr-btn smr-btn-primary">
                  Call Store
                </a>
              </Magnetic>
              <Magnetic cursorLabel="MAP">
                <a
                  href={STORE_MAPS_URL}
                  target="_blank"
                  rel="noopener"
                  className="smr-btn smr-btn-ghost-light"
                >
                  Get Directions
                </a>
              </Magnetic>
            </Reveal>
          </div>
        </section>
      </main>
    </>
  );
}
