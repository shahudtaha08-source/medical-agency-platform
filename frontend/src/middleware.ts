import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Placeholder middleware. Once the Auth module exists, this reads the
 * session/JWT cookie, redirects unauthenticated users away from
 * `/dashboard/*` to `/login`, and redirects authenticated users away
 * from `/login` back to `/dashboard`. Currently a pass-through.
 */
export function middleware(_request: NextRequest) {
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/login"],
};
