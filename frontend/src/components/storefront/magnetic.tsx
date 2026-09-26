"use client";

import { useEffect, useRef } from "react";

interface MagneticProps {
  children: React.ReactNode;
  className?: string;
  /** Cursor-ring label, e.g. "MAP" / "CALL" / "SHOP". */
  cursorLabel?: string;
}

/**
 * Port of `initMagneticButtons` from the original Shree Mayur Medical
 * script.js: the element drifts toward the pointer while hovered.
 *
 * Uses direct transform writes (not React state) so the rAF-free mousemove
 * path stays as cheap as it was in the source script. Disabled on touch and
 * for reduced-motion users.
 */
export function Magnetic({ children, className, cursorLabel }: MagneticProps) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (
      typeof window.matchMedia === "function" &&
      (window.matchMedia("(hover: none), (pointer: coarse)").matches ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return;
    }

    const onMove = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2;
      const y = e.clientY - r.top - r.height / 2;
      el.style.transform = `translate(${x * 0.22}px, ${y * 0.32}px)`;
    };
    const onLeave = () => {
      el.style.transform = "translate(0, 0)";
    };

    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseleave", onLeave);
    return () => {
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <span
      ref={ref}
      className={className}
      data-cursor={cursorLabel}
      /* transforms do not apply to inline boxes */
      style={{ display: "inline-block" }}
    >
      {children}
    </span>
  );
}
