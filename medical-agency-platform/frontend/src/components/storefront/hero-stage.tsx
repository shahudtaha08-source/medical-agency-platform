"use client";

import { useEffect, useRef } from "react";

const OBJECTS = [
  { className: "smr-obj-capsule", depth: 40 },
  { className: "smr-obj-cross", depth: 70 },
  { className: "smr-obj-drop", depth: 55 },
  { className: "smr-obj-ring", depth: 25 },
  { className: "smr-obj-tablet", depth: 85 },
] as const;

/**
 * Port of `initParallax` from the original Shree Mayur Medical script.js —
 * the whole hero stage counter-rotates toward the pointer and each floating
 * pill/tablet/drop translates by its own `data-depth`.
 *
 * Purely decorative (`aria-hidden`), pointer-driven and therefore skipped on
 * touch devices and for reduced-motion users — the static composition is
 * still rendered, just without the 3D response.
 */
export function HeroStage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const objsRef = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (
      typeof window.matchMedia === "function" &&
      (window.matchMedia("(hover: none), (pointer: coarse)").matches ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return;
    }

    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let frame = 0;

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX / window.innerWidth - 0.5;
      targetY = e.clientY / window.innerHeight - 0.5;
    };

    const loop = () => {
      curX += (targetX - curX) * 0.06;
      curY += (targetY - curY) * 0.06;
      stage.style.transform = `rotateY(${curX * 6}deg) rotateX(${-curY * 6}deg)`;
      objsRef.current.forEach((el, i) => {
        if (!el) return;
        const depth = OBJECTS[i].depth;
        const tx = curX * depth * 0.6;
        const ty = curY * depth * 0.6;
        el.style.transform = `translate3d(${tx}px, ${ty}px, ${depth * 0.4}px)`;
      });
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousemove", onMove);
    };
  }, []);

  return (
    <div className="smr-hero-stage" ref={stageRef} aria-hidden="true">
      <div className="smr-shelf-layer smr-shelf-back" />
      <div className="smr-shelf-layer smr-shelf-mid" />
      {OBJECTS.map((obj, i) => (
        <div
          key={obj.className}
          className={`smr-float-obj ${obj.className}`}
          ref={(el) => {
            objsRef.current[i] = el;
          }}
        >
          {obj.className === "smr-obj-cross" ? (
            <>
              <span />
              <span />
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}
