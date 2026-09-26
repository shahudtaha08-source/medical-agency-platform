import Link from "next/link";
import {
  STORE,
  STORE_ADDRESS_LINES,
  STORE_PHONE_DISPLAY,
  STORE_PHONE_TEL,
  STORE_SECTIONS,
} from "@/lib/store-info";

/**
 * Storefront footer — a direct port of the source `<footer class="footer">`,
 * with `/shop` added to the navigate column so the catalogue is reachable
 * from every page of the brand site.
 *
 * Server component: no behaviour of its own.
 */
export function SiteFooter() {
  return (
    <footer className="smr-footer">
      <div className="smr-section-inner">
        <div className="smr-footer-inner">
          <div className="smr-footer-col">
            <div className="smr-footer-brand">{STORE.name}</div>
            <address>
              {STORE_ADDRESS_LINES.map((line) => (
                <span key={line}>
                  {line}
                  <br />
                </span>
              ))}
            </address>
          </div>

          <div className="smr-footer-col">
            <span className="smr-footer-heading">Phone</span>
            <a href={`tel:${STORE_PHONE_TEL}`}>{STORE_PHONE_DISPLAY}</a>
          </div>

          <div className="smr-footer-col">
            <span className="smr-footer-heading">Navigate</span>
            <nav className="smr-footer-links" aria-label="Footer navigation">
              {STORE_SECTIONS.map((s) => (
                <Link key={s.id} href={s.href}>
                  {s.label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      </div>
      <div className="smr-footer-bottom">
        <p>
          &copy; {new Date().getFullYear()} {STORE.name}. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
