"use client";

import { useEffect, useRef, useState } from "react";

interface RevealOptions {
  threshold?: number;
  rootMargin?: string;
}

/**
 * Port of `initScrollReveal` from the original Shree Mayur Medical
 * script.js — an IntersectionObserver marks an element visible the first
 * time it enters the viewport, then unobserves it.
 *
 * Falls back to immediately-visible when IntersectionObserver is missing or
 * the user prefers reduced motion, so content is never left invisible.
 */
export function useRevealOnScroll<T extends HTMLElement = HTMLDivElement>(
  options: RevealOptions = {},
) {
  const ref = useRef<T | null>(null);
  const [isVisible, setIsVisible] = useState(false);

  // Keep the observer config in a ref so the effect runs exactly once, the
  // same way the original page script did on DOMContentLoaded.
  const configRef = useRef(options);
  configRef.current = options;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }

    const { threshold = 0.15, rootMargin = "0px 0px -60px 0px" } = configRef.current;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
            io.unobserve(entry.target);
          }
        }
      },
      { threshold, rootMargin },
    );

    io.observe(el);
    return () => io.disconnect();
  }, []);

  return { ref, isVisible };
}

interface RevealProps extends RevealOptions {
  children: React.ReactNode;
  className?: string;
  /** Extra transition delay in ms, for hand-staggered lists. */
  delayMs?: number;
}

/**
 * `<Reveal>` — the React equivalent of the source markup's
 * `class="reveal-on-scroll"`. Adds the shared `smr-reveal` class and
 * `is-visible` once the element scrolls into view.
 *
 * Renders a plain `div`: every usage in the storefront is a block-level
 * section element, and the reveal transform needs a block box.
 */
export function Reveal({ children, className, delayMs, ...options }: RevealProps) {
  const { ref, isVisible } = useRevealOnScroll<HTMLDivElement>(options);
  return (
    <div
      ref={ref}
      className={["smr-reveal", isVisible ? "is-visible" : "", className]
        .filter(Boolean)
        .join(" ")}
      style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}
    >
      {children}
    </div>
  );
}

/**
 * `useHeroReveal` — the staggered hero entrance. The original site drove
 * `opacity`/`transform` from JS with a `step * 150ms` delay; this reproduces
 * the same timing and returns a flag that CSS turns into the transition.
 */
export function useHeroReveal(step = 1) {
  const [isIn, setIsIn] = useState(false);

  useEffect(() => {
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setIsIn(true);
      return;
    }
    const t = setTimeout(() => setIsIn(true), step * 150);
    return () => clearTimeout(t);
  }, [step]);

  return isIn;
}
