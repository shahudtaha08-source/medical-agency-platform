"use client";

import { useEffect, useState } from "react";

/**
 * Port of `initLoader` from the original Shree Mayur Medical script.js.
 *
 * The original hid the intro overlay on `window.load` (+350ms) with a hard
 * 900ms cap so it could never block the page. The same two guards are used
 * here, with a slightly shorter cap (700ms) because in a Next.js app the
 * overlay sits on top of server-rendered markup rather than a blank page.
 *
 * It is skipped entirely for users who prefer reduced motion.
 */
export function SiteLoader({ label }: { label: string }) {
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let done = false;
    const hide = () => {
      if (done) return;
      done = true;
      setHidden(true);
    };

    // Show only after paint so React hydration never flashes the overlay.
    setHidden(false);

    if (document.readyState === "complete") {
      const t = setTimeout(hide, 250);
      return () => clearTimeout(t);
    }

    const onLoad = () => setTimeout(hide, 250);
    window.addEventListener("load", onLoad);
    const cap = setTimeout(hide, 700);
    return () => {
      window.removeEventListener("load", onLoad);
      clearTimeout(cap);
    };
  }, []);

  if (hidden) return null;

  return (
    <div className="smr-loader" aria-hidden="true">
      <div className="smr-loader-mark">{label}</div>
      <div className="smr-loader-line">
        <span />
      </div>
    </div>
  );
}
