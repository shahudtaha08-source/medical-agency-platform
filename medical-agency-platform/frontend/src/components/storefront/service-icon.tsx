import type { StoreServiceIcon } from "@/lib/store-info";

/**
 * The five service-card glyphs, copied verbatim (same viewBox, same paths,
 * same stroke width) from the original Shree Mayur Medical markup so the
 * icon language is unchanged.
 */
const PATHS: Record<StoreServiceIcon, React.ReactNode> = {
  flask: (
    <>
      <path d="M9 3h6v4l4 10a2 2 0 0 1-2 3H7a2 2 0 0 1-2-3l4-10V3Z" />
      <path d="M9 3h6M8 14h8" />
    </>
  ),
  heart: <path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9Z" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </>
  ),
  sun: (
    <>
      <path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" />
      <circle cx="12" cy="12" r="3.5" />
    </>
  ),
  shield: (
    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
  ),
};

export function ServiceIcon({ name }: { name: StoreServiceIcon }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.4}>
      {PATHS[name]}
    </svg>
  );
}
