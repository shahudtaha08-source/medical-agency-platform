import { BadRequestException } from "@nestjs/common";
import { CustomerBillingProfile } from "@prisma/client";
import { CustomerBillingProfileService } from "./customer-billing-profile.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * In-memory unit tests for CustomerBillingProfileService (Phase 5.3 — billing
 * foundation).
 *
 * The mock reproduces the exact Prisma shapes the service uses: a users read
 * (identity for the composed GET) and a 1:1 customerBillingProfile upsert
 * keyed by the JWT-derived userId.
 *
 * Safety rules exercised explicitly:
 *   - OWNERSHIP: the service never accepts a userId from the request payload;
 *     the caller (userId) is always passed in as the JWT-derived argument and
 *     is the ONLY key used for find/upsert — no other customer is addressable.
 *   - NO FAKE VALUES: first save creates a row containing nothing beyond the
 *     supplied fields + userId. GSTIN/businessName are optional — a B2C
 *     customer can save without them.
 *   - PATCH semantics: only supplied fields are written; null clears; empty
 *     payload is rejected 400.
 *   - the service never touches orders/payments/inventory/carts/refunds —
 *     verified with an access-tracking Prisma proxy.
 */

const USER_ID = 99;

const BASE_ACCOUNT = {
  fullName: "Rahul Sharma",
  email: "rahul@example.com",
  phone: "+919876543210",
};

const BASE = {
  id: 7,
  userId: USER_ID,
  fullName: null,
  businessName: null,
  gstin: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
  createdAt: new Date("2026-09-23T00:00:00Z"),
  updatedAt: new Date("2026-09-23T00:00:00Z"),
} as unknown as CustomerBillingProfile;

function buildEnv(
  userSeed?: Partial<typeof BASE_ACCOUNT>,
  profileSeed?: Partial<CustomerBillingProfile>,
) {
  const account = { ...BASE_ACCOUNT, ...userSeed };
  let row: CustomerBillingProfile | null = profileSeed
    ? { ...BASE, ...profileSeed }
    : null;
  let nextId = 1;
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) =>
        where.id === USER_ID ? account : null,
      ),
    },
    customerBillingProfile: {
      findUnique: jest.fn(async ({ where }: { where: { userId: number } }) =>
        row && row.userId === where.userId ? row : null,
      ),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { userId: number };
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          if (!row) {
            row = {
              ...BASE,
              id: nextId++,
              userId: where.userId,
              ...create,
              createdAt: new Date(),
              updatedAt: new Date(),
            } as CustomerBillingProfile;
          } else {
            row = { ...row, ...update, updatedAt: new Date() } as CustomerBillingProfile;
          }
          return row;
        },
      ),
    },
  };
  const service = new CustomerBillingProfileService(prisma as unknown as PrismaService);
  return { service, prisma, getRow: () => row };
}

/** A Prisma proxy that records every property the service touches — proves
 *  commerce modules stay untouched. */
function trackingEnv(profileSeed?: Partial<CustomerBillingProfile>) {
  const accessed = new Set<string>();
  let row: CustomerBillingProfile | null = profileSeed
    ? { ...BASE, ...profileSeed }
    : null;
  const targets: Record<string, unknown> = {
    user: {
      findUnique: jest.fn(async () => BASE_ACCOUNT),
    },
    customerBillingProfile: {
      findUnique: jest.fn(async () => row),
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => {
        row = { ...BASE, ...create } as CustomerBillingProfile;
        return row;
      }),
    },
  };
  const prisma = new Proxy(targets, {
    get(target, prop) {
      if (typeof prop === "string") accessed.add(prop);
      return (target as Record<string, unknown>)[prop as string];
    },
  });
  const service = new CustomerBillingProfileService(prisma as unknown as PrismaService);
  return { service, accessed };
}

describe("CustomerBillingProfileService — find (GET /api/customer/billing-profile)", () => {
  it("returns the caller's account identity and a null profile when nothing was saved yet", async () => {
    const env = buildEnv();

    const result = await env.service.findForUser(USER_ID);

    expect(result.account).toEqual(BASE_ACCOUNT);
    expect(result.profile).toBeNull();
    expect(env.prisma.customerBillingProfile.findUnique).toHaveBeenCalledWith({
      where: { userId: USER_ID },
    });
  });

  it("returns the persisted billing profile once the customer has saved one", async () => {
    const env = buildEnv({}, {
      businessName: "Rahul Traders",
      gstin: "27ABCDE1234F1Z5",
      pincode: "411001",
    });

    const result = await env.service.findForUser(USER_ID);

    expect(result.profile?.businessName).toBe("Rahul Traders");
    expect(result.profile?.gstin).toBe("27ABCDE1234F1Z5");
    expect(result.account.email).toBe(BASE_ACCOUNT.email);
  });

  it("a read NEVER materializes or seeds a row — the table stays empty until the customer saves", async () => {
    const env = buildEnv();

    await env.service.findForUser(USER_ID);

    expect(env.getRow()).toBeNull();
    expect(env.prisma.customerBillingProfile.upsert).not.toHaveBeenCalled();
  });
});

describe("CustomerBillingProfileService — update (PATCH /api/customer/billing-profile)", () => {
  it("the customer's first save creates a row containing EXACTLY the supplied fields + JWT-derived userId — no fake/invented values", async () => {
    const env = buildEnv();

    const profile = await env.service.updateForUser(USER_ID, {
      fullName: "Rahul Sharma",
      addressLine1: "Flat 12, Sunrise Apartments",
      city: "Pune",
      pincode: "411001",
    });

    expect(env.getRow()?.id).toBe(1);
    expect(profile.userId).toBe(USER_ID);
    expect(profile.fullName).toBe("Rahul Sharma");
    expect(profile.pincode).toBe("411001");
    // Optional fields were NOT invented — a B2C customer is never assumed to
    // have a GSTIN or business name.
    expect(profile.businessName).toBeNull();
    expect(profile.gstin).toBeNull();
    expect(profile.phone).toBeNull();
    expect(profile.email).toBeNull();
  });

  it("later saves update only the supplied fields and leave the rest untouched", async () => {
    const env = buildEnv({}, {
      businessName: "Rahul Traders",
      gstin: "27ABCDE1234F1Z5",
      city: "Mumbai",
    });

    const profile = await env.service.updateForUser(USER_ID, {
      gstin: "29ABCDE1234F1Z7",
    });

    expect(profile.gstin).toBe("29ABCDE1234F1Z7");
    expect(profile.businessName).toBe("Rahul Traders"); // untouched
    expect(profile.city).toBe("Mumbai"); // untouched
  });

  it("null clears a field back to UNKNOWN", async () => {
    const env = buildEnv({}, {
      businessName: "Rahul Traders",
      gstin: "27ABCDE1234F1Z5",
    });

    const profile = await env.service.updateForUser(USER_ID, { gstin: null });

    expect(profile.gstin).toBeNull();
    expect(profile.businessName).toBe("Rahul Traders"); // untouched
  });

  it("an empty payload is rejected 400 — never a silent no-op", async () => {
    const env = buildEnv();

    await expect(env.service.updateForUser(USER_ID, {} as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(env.prisma.customerBillingProfile.upsert).not.toHaveBeenCalled();
  });

  it("userId is NEVER taken from the payload — the JWT-derived argument is the only key used", async () => {
    const env = buildEnv();

    await env.service.updateForUser(USER_ID, {
      fullName: "Rahul Sharma",
      pincode: "411001",
    });

    const call = (env.prisma.customerBillingProfile.upsert as jest.Mock).mock.calls[0][0];
    expect(call.where).toEqual({ userId: USER_ID });
    // userId in the create payload is the JWT-derived argument — the ONLY
    // source of identity. It can never come from a client payload (the DTO
    // rejects a `userId` field as unknown), and the update payload carries
    // ONLY the customer's own data fields.
    expect(call.create.userId).toBe(USER_ID);
    expect(Object.keys(call.create)).not.toContain("overrideUserId");
    expect(Object.keys(call.update)).not.toContain("userId");
  });

  it("a structurally-valid GSTIN is stored as-is — a valid shape is never proof of registration", async () => {
    const env = buildEnv();

    const profile = await env.service.updateForUser(USER_ID, {
      gstin: "27ABCDE1234F1Z5",
    });

    expect(profile.gstin).toBe("27ABCDE1234F1Z5");
  });

  it("touches ONLY customer_billing_profiles (write) and users (read-only identity) — never orders/payments/inventory/carts", async () => {
    const env = trackingEnv();

    await env.service.findForUser(USER_ID);
    await env.service.updateForUser(USER_ID, { fullName: "Rahul Sharma" });

    // The Proxy recorded every Prisma property the service accessed.
    expect([...env.accessed].sort()).toEqual(["customerBillingProfile", "user"]);
    for (const forbidden of [
      "medicine",
      "manufacturer",
      "inventoryBatch",
      "stockMovement",
      "order",
      "orderItem",
      "payment",
      "shopMedicine",
      "cart",
      "cartItem",
      "supplier",
      "businessProfile",
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
  });
});

describe("CustomerBillingProfileController — authorization metadata", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { CustomerBillingProfileController } = require("./customer-billing-profile.controller");

  it("GET and PATCH are guarded by JwtAuthGuard + RolesGuard (unauthenticated stays 401)", () => {
    const guards = Reflect.getMetadata("__guards__", CustomerBillingProfileController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is CUSTOMER-only — STAFF and ADMIN are blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", CustomerBillingProfileController.prototype.find) as string[];
    expect(roles).toEqual(["CUSTOMER"]);
  });

  it("PATCH is CUSTOMER-only — STAFF and ADMIN are blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", CustomerBillingProfileController.prototype.update) as string[];
    expect(roles).toEqual(["CUSTOMER"]);
  });

  it("no public variant and no unfiltered staff/admin route exist", () => {
    const controllerGuards = Reflect.getMetadata("__guards__", CustomerBillingProfileController) as Function[];
    const findGuards = Reflect.getMetadata("__guards__", CustomerBillingProfileController.prototype.find) as Function[] | undefined;
    const updateGuards = Reflect.getMetadata("__guards__", CustomerBillingProfileController.prototype.update) as Function[] | undefined;
    expect(controllerGuards).toHaveLength(2);
    // No per-route override that could unintentionally expose another route.
    expect(findGuards ?? []).toHaveLength(0);
    expect(updateGuards ?? []).toHaveLength(0);
  });
});