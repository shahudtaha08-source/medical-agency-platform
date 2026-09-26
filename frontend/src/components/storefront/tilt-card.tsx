"use client";

import { useEffect, useRef } from "react";

/**
 * Port of `initCardTilt` from the original Shree Mayur Medical script.js:
 * service cards lean toward the pointer with a subtle 3D rotation.
 *
 * Disabled on touch and for reduced-motion users, as in the source. Direct
 * transform writes keep this off the React render path.
 */
export function TiltCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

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

    const reset = () => {
      el.style.transform = "perspective(800px) rotateX(0deg) rotateY(0deg) translateY(0)";
    };

    const onMove = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(800px) rotateX(${py * -6}deg) rotateY(${
        px * 6
      }deg) translateY(-4px)`;
    };

    el.style.transition = "transform 0.15s ease-out, box-shadow 0.4s ease";
    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseleave", reset);
    return () => {
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseleave", reset);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
