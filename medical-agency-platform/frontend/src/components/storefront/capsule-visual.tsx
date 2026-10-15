"use client";

import { useEffect, useRef } from "react";

const REST_TRANSFORM = "rotateY(-14deg) rotateX(8deg)";

/**
 * Port of `initCapsuleTilt` from the original Shree Mayur Medical script.js —
 * the capsule in the "Store Experience" band rotates with the pointer and
 * settles at a fixed 3D rest angle. On touch it is simply placed at the rest
 * angle, as in the source.
 */
export function CapsuleVisual() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const capsule = capsuleRef.current;
    if (!stage || !capsule) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    const touch =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: none), (pointer: coarse)").matches;
    if (touch) {
      capsule.style.transform = REST_TRANSFORM;
      return;
    }

    capsule.style.transform = REST_TRANSFORM;

    const onMove = (e: MouseEvent) => {
      const r = stage.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      capsule.style.transform = `rotateY(${px * 46}deg) rotateX(${-py * 46}deg)`;
    };
    const onLeave = () => {
      capsule.style.transform = REST_TRANSFORM;
    };

    stage.addEventListener("mousemove", onMove);
    stage.addEventListener("mouseleave", onLeave);
    return () => {
      stage.removeEventListener("mousemove", onMove);
      stage.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <div className="smr-store-exp-visual" ref={stageRef} aria-hidden="true">
      <div className="smr-capsule-3d" ref={capsuleRef}>
        <div className="smr-capsule-half smr-capsule-top" />
        <div className="smr-capsule-half smr-capsule-bottom" />
        <div className="smr-capsule-shine" />
      </div>
      <div className="smr-capsule-ring smr-ring-a" />
      <div className="smr-capsule-ring smr-ring-b" />
    </div>
  );
}
