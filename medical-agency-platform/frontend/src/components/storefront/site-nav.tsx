"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { STORE, STORE_PHONE_TEL, STORE_SECTIONS } from "@/lib/store-info";

/**
 * Port of `initNavigation` + `initMobileMenu` from the original Shree Mayur
 * Medical script.js: the bar turns solid once the page is scrolled, and the
 * hamburger drives a full-screen overlay menu.
 *
 * `/shop` (the live medicine catalogue) is part of the primary navigation —
 * that is the bridge from the brand site into the shopping experience.
 */
export function SiteNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    document.addEventListener("scroll", onScroll, { passive: true });
    return () => document.removeEventListener("scroll", onScroll);
  }, []);

  // Lock page scroll while the overlay menu is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <header className={`smr-nav${scrolled ? " is-scrolled" : ""}`}>
        <div className="smr-nav-inner">
          <Link href="/#home" className="smr-nav-brand">
            {STORE.name}
          </Link>

          <nav className="smr-nav-links" aria-label="Primary navigation">
            {STORE_SECTIONS.map((s) => (
              <Link key={s.id} href={s.href}>
                {s.label}
              </Link>
            ))}
            <Link href="/login" className="smr-nav-cta" data-cursor="SIGN IN">
              Sign in
            </Link>
          </nav>

          <button
            type="button"
            className="smr-nav-toggle"
            aria-label="Toggle menu"
            aria-expanded={open}
            aria-controls="smr-mobile-menu"
            onClick={() => setOpen((v) => !v)}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </header>

      <div
        id="smr-mobile-menu"
        className={`smr-mobile-menu${open ? " open" : ""}`}
        aria-hidden={!open}
      >
        {STORE_SECTIONS.map((s) => (
          <Link key={s.id} href={s.href} onClick={() => setOpen(false)}>
            {s.label}
          </Link>
        ))}
        <Link href="/login" onClick={() => setOpen(false)}>
          Sign in
        </Link>
        <div className="smr-mobile-menu-footer">
          <a
            href={`tel:${STORE_PHONE_TEL}`}
            className="smr-mm-call"
            onClick={() => setOpen(false)}
          >
            Call Store &rarr;
          </a>
        </div>
      </div>
    </>
  );
}
