/**
 * Regression tests for portal identity routing.
 *
 * Runs on Node's built-in test runner (no extra dependencies):
 *   npm test   (dispatches to: node --test tests/**\/*.test.ts)
 *
 * These lock in the fix for the "wrong portal" bug: the role used for routing
 * must come from the signed token, never from a possibly-stale `auth_role`
 * cookie. The production logic lives in src/lib/auth-identity.ts, which is
 * intentionally free of React/Next/DOM imports so it can be tested directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeTokenRole,
  resolveIdentityRole,
  decidePortalAccess,
  dashboardPathForRole,
  matchProtectedZone,
} from "../src/lib/auth-identity.ts";

function makeToken(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

const CUSTOMER_TOKEN = makeToken({ sub: 1, email: "c@example.com", role: "CUSTOMER" });
const STAFF_TOKEN = makeToken({ sub: 2, email: "s@example.com", role: "STAFF" });
const ADMIN_TOKEN = makeToken({ sub: 3, email: "a@example.com", role: "ADMIN" });
const ROLELESS_TOKEN = makeToken({ sub: 4, email: "x@example.com" });

test("decodeTokenRole reads the signed role claim", () => {
  assert.equal(decodeTokenRole(ADMIN_TOKEN), "ADMIN");
  assert.equal(decodeTokenRole(STAFF_TOKEN), "STAFF");
  assert.equal(decodeTokenRole(CUSTOMER_TOKEN), "CUSTOMER");
});

test("decodeTokenRole returns null for missing, malformed, or role-less tokens", () => {
  assert.equal(decodeTokenRole(null), null);
  assert.equal(decodeTokenRole(""), null);
  assert.equal(decodeTokenRole("not-a-jwt"), null);
  assert.equal(decodeTokenRole("a.b.c"), null);
  assert.equal(decodeTokenRole(ROLELESS_TOKEN), null);
});

test("decodeTokenRole rejects an unknown role value", () => {
  const forged = makeToken({ sub: 9, role: "SUPERUSER" });
  assert.equal(decodeTokenRole(forged), null);
});

test("resolveIdentityRole trusts the token over a conflicting cookie", () => {
  // The whole point: a stale/mismatched role cookie cannot override the token.
  assert.equal(resolveIdentityRole(CUSTOMER_TOKEN, "ADMIN"), "CUSTOMER");
  assert.equal(resolveIdentityRole(STAFF_TOKEN, "CUSTOMER"), "STAFF");
});

test("resolveIdentityRole falls back to the cookie only when the token has no role", () => {
  assert.equal(resolveIdentityRole(ROLELESS_TOKEN, "ADMIN"), "ADMIN");
  assert.equal(resolveIdentityRole(null, "STAFF"), "STAFF");
  assert.equal(resolveIdentityRole(ROLELESS_TOKEN, "NONSENSE"), null);
});

test("dashboardPathForRole maps each role to its portal", () => {
  assert.equal(dashboardPathForRole("ADMIN"), "/admin/dashboard");
  assert.equal(dashboardPathForRole("STAFF"), "/staff/dashboard");
  assert.equal(dashboardPathForRole("CUSTOMER"), "/customer/dashboard");
});

test("matchProtectedZone only matches protected prefixes", () => {
  assert.equal(matchProtectedZone("/admin/orders"), "/admin");
  assert.equal(matchProtectedZone("/staff/invoices"), "/staff");
  assert.equal(matchProtectedZone("/customer/cart"), "/customer");
  assert.equal(matchProtectedZone("/login"), null);
  assert.equal(matchProtectedZone("/shop"), null);
});

test("public routes are always allowed through", () => {
  assert.deepEqual(decidePortalAccess("/login", null, null), { type: "next" });
  assert.deepEqual(decidePortalAccess("/shop", null, null), { type: "next" });
});

test("unauthenticated access to a portal redirects to login with a return path", () => {
  assert.deepEqual(decidePortalAccess("/admin/dashboard", null, null), {
    type: "redirect-login",
    from: "/admin/dashboard",
  });
  assert.deepEqual(decidePortalAccess("/staff/orders", "garbage", null), {
    type: "redirect-login",
    from: "/staff/orders",
  });
});

test("each role may enter its own portal", () => {
  assert.deepEqual(decidePortalAccess("/admin/dashboard", ADMIN_TOKEN, "ADMIN"), { type: "next" });
  assert.deepEqual(decidePortalAccess("/staff/orders", STAFF_TOKEN, "STAFF"), { type: "next" });
  assert.deepEqual(decidePortalAccess("/customer/cart", CUSTOMER_TOKEN, "CUSTOMER"), { type: "next" });
});

test("cross-role navigation redirects to the user's own dashboard", () => {
  assert.deepEqual(decidePortalAccess("/admin/dashboard", STAFF_TOKEN, "STAFF"), {
    type: "redirect-dashboard",
    to: "/staff/dashboard",
  });
  assert.deepEqual(decidePortalAccess("/admin/dashboard", CUSTOMER_TOKEN, "CUSTOMER"), {
    type: "redirect-dashboard",
    to: "/customer/dashboard",
  });
  assert.deepEqual(decidePortalAccess("/staff/orders", CUSTOMER_TOKEN, "CUSTOMER"), {
    type: "redirect-dashboard",
    to: "/customer/dashboard",
  });
});

test("staff and admin may view the customer area; staff may not enter admin", () => {
  assert.deepEqual(decidePortalAccess("/customer/medicines", STAFF_TOKEN, "STAFF"), { type: "next" });
  assert.deepEqual(decidePortalAccess("/customer/medicines", ADMIN_TOKEN, "ADMIN"), { type: "next" });
  assert.deepEqual(decidePortalAccess("/staff/invoices", ADMIN_TOKEN, "ADMIN"), { type: "next" });
  assert.deepEqual(decidePortalAccess("/customer/cart", CUSTOMER_TOKEN, "CUSTOMER"), { type: "next" });
});

// ── The regression this whole change exists for ────────────────────────────
test("REGRESSION: a stale auth_role cookie cannot smuggle a customer into /admin", () => {
  // Cookies left behind by a previous admin session (or set by hand) while the
  // real token belongs to a customer. Middleware must route by the token.
  assert.deepEqual(decidePortalAccess("/admin/dashboard", CUSTOMER_TOKEN, "ADMIN"), {
    type: "redirect-dashboard",
    to: "/customer/dashboard",
  });
  // And the inverse: an admin token with a stale customer cookie still gets in.
  assert.deepEqual(decidePortalAccess("/admin/dashboard", ADMIN_TOKEN, "CUSTOMER"), { type: "next" });
});

test("old tokens without a role claim fall back to the cookie", () => {
  assert.deepEqual(decidePortalAccess("/admin/dashboard", ROLELESS_TOKEN, "ADMIN"), { type: "next" });
});
