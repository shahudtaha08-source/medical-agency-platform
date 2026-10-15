/**
 * Middleware on the Edge cannot access localStorage (where Zustand persist
 * writes the auth store). We bridge the gap by writing two lightweight
 * httpOnly=false cookies that the middleware can read:
 *
 *   auth_token — the JWT
 *   auth_role  — the user's role string
 *
 * These are NOT the security boundary (backend JWT validation is). They are
 * solely for middleware redirect logic so protected routes redirect correctly
 * without a round trip to the server.
 */

export function writeAuthCookies(token: string, role: string): void {
  if (typeof document === "undefined") return;
  // 7-day expiry to match typical JWT lifetime — adjust as needed
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `auth_token=${token}; path=/; expires=${expires}; SameSite=Lax`;
  document.cookie = `auth_role=${role}; path=/; expires=${expires}; SameSite=Lax`;
}

export function clearAuthCookies(): void {
  if (typeof document === "undefined") return;
  document.cookie = "auth_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
  document.cookie = "auth_role=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
}
