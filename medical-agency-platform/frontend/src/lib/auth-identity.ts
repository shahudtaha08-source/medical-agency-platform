/**
 * Portal identity — the single source of truth for "which portal does this
 * signed-in user belong to?".
 *
 * Why this module exists
 * ----------------------
 * Portal routing used to be decided from a second, independently-written
 * `auth_role` cookie. That meant the store, the `auth_role` cookie and the
 * JWT could disagree (e.g. a stale cookie left behind after a 401, or a role
 * changed server-side), and the user could be dropped into the wrong portal.
 *
 * The role now comes from the JWT itself — the same token the backend
 * verifies on every request — and `auth_role` is only a fallback for tokens
 * that predate the claim. One identity, derived from one signed artifact.
 *
 * This module is intentionally dependency-free (no React, no Next, no DOM)
 * so it can run in the Edge middleware AND be unit-tested directly.
 */

export type Role = "CUSTOMER" | "STAFF" | "ADMIN";

const ROLE_VALUES: readonly Role[] = ["CUSTOMER", "STAFF", "ADMIN"];

/**
 * Route-access matrix. Maps a path prefix to the roles allowed in it.
 * UX-level only — backend guards are the real security boundary. Middleware
 * exists to turn an accidental cross-role navigation into a clean redirect
 * instead of a confusing screen full of failed requests.
 */
export const ROLE_ROUTES: Record<string, Role[]> = {
  "/customer": ["CUSTOMER", "STAFF", "ADMIN"], // staff/admin may view the customer area
  "/staff": ["STAFF", "ADMIN"],
  "/admin": ["ADMIN"],
  // Legacy distribution dashboard — pre-role-split UI, any authenticated user
  // may use it. Listed so the matcher's "/dashboard/:path*" entry has a
  // matching zone (otherwise every /dashboard route silently bypasses
  // this middleware).
  "/dashboard": ["CUSTOMER", "STAFF", "ADMIN"],
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLE_VALUES as readonly string[]).includes(value);
}

/** Canonical landing path for each role — the only redirect target for a
 *  signed-in user who lands in a portal their token does not grant. */
export function dashboardPathForRole(role: Role): string {
  switch (role) {
    case "ADMIN":
      return "/admin/dashboard";
    case "STAFF":
      return "/staff/dashboard";
    case "CUSTOMER":
    default:
      return "/customer/dashboard";
  }
}

/**
 * Read the `role` claim out of a JWT payload.
 *
 * This decodes but does NOT verify the signature — verification is the
 * backend's job (see backend jwt.strategy.ts). A forged token here would only
 * earn the attacker a redirect to a portal whose every API call returns 401,
 * so this is safe for UX routing. Returns null for anything unreadable so the
 * caller falls back to the role cookie (or to "not signed in").
 */
export function decodeTokenRole(token: string | null | undefined): Role | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    // `atob` is available in the Edge runtime and in Node 16+.
    const json = atob(padded);
    const payload = JSON.parse(json) as { role?: unknown };
    return isRole(payload.role) ? payload.role : null;
  } catch {
    return null;
  }
}

/**
 * Resolve the identity role used for routing.
 *
 * The signed token wins; the plain `auth_role` cookie is only consulted when
 * the token is missing its role claim (e.g. a token minted before the claim
 * was added). This keeps token and cookie from ever disagreeing about who the
 * user is.
 */
export function resolveIdentityRole(token: string | null, roleCookie: string | null): Role | null {
  const fromToken = decodeTokenRole(token);
  if (fromToken) return fromToken;
  return isRole(roleCookie) ? roleCookie : null;
}

/** The protected zone a pathname belongs to, or null if it is public. */
export function matchProtectedZone(pathname: string): string | null {
  return Object.keys(ROLE_ROUTES).find((prefix) => pathname.startsWith(prefix)) ?? null;
}

export type AccessDecision =
  | { type: "next" }
  | { type: "redirect-login"; from: string }
  | { type: "redirect-dashboard"; to: string };

/**
 * Decide what middleware should do for a request. Pure function of the
 * pathname plus the two auth cookies, which makes the portal-identity rules
 * directly unit-testable.
 */
export function decidePortalAccess(
  pathname: string,
  token: string | null,
  roleCookie: string | null,
): AccessDecision {
  const zone = matchProtectedZone(pathname);
  if (!zone) return { type: "next" };

  const role = resolveIdentityRole(token, roleCookie);

  if (!token || !role) {
    return { type: "redirect-login", from: pathname };
  }

  if (!ROLE_ROUTES[zone].includes(role)) {
    return { type: "redirect-dashboard", to: dashboardPathForRole(role) };
  }

  return { type: "next" };
}
