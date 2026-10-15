import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decidePortalAccess } from "@/lib/auth-identity";

/**
 * Portal routing middleware.
 *
 * The identity role is read from the signed `auth_token` JWT (falling back to
 * the `auth_role` cookie for older tokens) via `decidePortalAccess`, so the
 * portal a user lands in always matches the token the backend will enforce.
 * This is UX-level protection only — the backend guards remain the real
 * security boundary. Middleware just turns cross-role navigation into a clean
 * redirect instead of a confusing white screen.
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const token = request.cookies.get("auth_token")?.value ?? null;
  const roleCookie = request.cookies.get("auth_role")?.value ?? null;

  const decision = decidePortalAccess(pathname, token, roleCookie);

  if (decision.type === "redirect-login") {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("from", decision.from);
    return NextResponse.redirect(loginUrl);
  }

  if (decision.type === "redirect-dashboard") {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.searchParams.delete("from");
    dashboardUrl.pathname = decision.to;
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
