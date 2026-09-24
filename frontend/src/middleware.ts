import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

type Role = "CUSTOMER" | "STAFF" | "ADMIN";

/**
 * Route-access matrix.
 * Maps a path prefix to the roles allowed to access it.
 * This is UX-level protection only — the backend guards are the real
 * security boundary. Middleware prevents accidental cross-role navigation
 * and provides a clean redirect rather than a confusing white screen.
 */
const ROLE_ROUTES: Record<string, Role[]> = {
  "/customer": ["CUSTOMER", "STAFF", "ADMIN"], // staff/admin can view customer area if needed
  "/staff": ["STAFF", "ADMIN"],
  "/admin": ["ADMIN"],
  // Legacy distribution dashboard — pre-role-split UI, any authenticated
  // user may use it. Listed so the matcher's "/dashboard/:path*" entry has
  // a matching zone (otherwise every /dashboard route silently bypasses
  // this middleware).
  "/dashboard": ["CUSTOMER", "STAFF", "ADMIN"],
};

function getTokenAndRole(request: NextRequest): { token: string | null; role: Role | null } {
  // Auth store persists to localStorage under the key "auth" via zustand persist.
  // Middleware runs on the Edge — it cannot access localStorage, but if the
  // app writes a cookie we can read it here. We set a lightweight cookie
  // on login from the client side via the app-providers (see auth-cookie.ts).
  // Fall back to no-auth (redirect to login) if the cookie is absent.
  const authCookie = request.cookies.get("auth_role")?.value as Role | undefined;
  const tokenCookie = request.cookies.get("auth_token")?.value ?? null;
  return {
    token: tokenCookie,
    role: authCookie ?? null,
  };
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Determine which protected zone we're entering
  const zone = Object.keys(ROLE_ROUTES).find((prefix) => pathname.startsWith(prefix));

  // Not a protected route — let it through
  if (!zone) {
    return NextResponse.next();
  }

  const { token, role } = getTokenAndRole(request);

  // Not authenticated — redirect to login
  if (!token || !role) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("from", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Authenticated but wrong role — redirect to their own dashboard
  const allowedRoles = ROLE_ROUTES[zone];
  if (!allowedRoles.includes(role)) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.searchParams.delete("from");
    switch (role) {
      case "ADMIN":
        dashboardUrl.pathname = "/admin/dashboard";
        break;
      case "STAFF":
        dashboardUrl.pathname = "/staff/dashboard";
        break;
      default:
        dashboardUrl.pathname = "/customer/dashboard";
    }
    return NextResponse.redirect(dashboardUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/customer/:path*",
    "/staff/:path*",
    "/admin/:path*",
    // Keep legacy dashboard protected too
    "/dashboard/:path*",
  ],
};
