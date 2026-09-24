import { BadRequestException } from "@nestjs/common";
import { BusinessProfile } from "@prisma/client";
import { BusinessProfileService } from "./business-profile.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * In-memory unit tests for BusinessProfileService (Phase 5.2 — GST & invoice
 * configuration foundation).
 *
 * The mock reproduces the exact Prisma shapes the service uses, including the
 * @id(1) primary-key constraint — create throws the real Prisma P2002 code on
 * a duplicate so the racing-first-read path is exercised honestly without a
 * database.
 *
 * Safety rules exercised explicitly:
 *   - the singleton placeholder is PENDING and carries NO client data (no
 *     invented GSTIN/PAN/address/decision).
 *   - update writes ONLY the supplied fields; null clears a field; an empty
 *     payload is rejected 400.
 *   - the service never touches medicines / inventory / orders / payments /
 *     refunds — verified with an access-tracking Prisma proxy.
 */

const P2002 = Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), {
  code: "P2002",
});

const BASE = {
  id: 1,
  legalName: null,
  tradeName: null,
  gstin: null,
  pan: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
  gstRegistrationStatus: "PENDING",
  pricingTaxMode: "PENDING",
  b2bEnabled: null,
  eInvoicingEnabled: null,
  createdAt: new Date("2026-09-22T00:00:00Z"),
  updatedAt: new Date("2026-09-22T00:00:00Z"),
} as unknown as BusinessProfile;

function buildEnv(seed?: Partial<BusinessProfile>) {
  let row: BusinessProfile | null = seed ? { ...BASE, ...seed } : null;
  const prisma = {
    businessProfile: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) =>
        row && row.id === where.id ? row : null,
      ),
      create: jest.fn(async ({ data }: { data: Partial<BusinessProfile> }) => {
        if (row) throw P2002;
        row = { ...BASE, ...data, createdAt: new Date(), updatedAt: new Date() } as BusinessProfile;
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
        if (!row) throw new Error("UNEXPECTED_UPDATE_WITHOUT_SINGLETON");
        row = { ...row, ...data, updatedAt: new Date() } as BusinessProfile;
        return row;
      }),
    },
  };
  const service = new BusinessProfileService(prisma as unknown as PrismaService);
  return { service, prisma, getRow: () => row };
}

/** A Prisma proxy that denies __proto__ access entirely and records every
 *  property the service touches — proves commerce modules stay untouched. */
function trackingEnv(seed?: Partial<BusinessProfile>) {
  const accessed = new Set<string>();
  let row: BusinessProfile | null = seed ? { ...BASE, ...seed } : null;
  const targets: Record<string, unknown> = {
    businessProfile: {
      findUnique: jest.fn(async () => row),
      create: jest.fn(async ({ data }: { data: Partial<BusinessProfile> }) => {
        row = { ...BASE, ...data } as BusinessProfile;
        return row;
      }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        row = { ...row!, ...data } as BusinessProfile;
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
  const service = new BusinessProfileService(prisma as unknown as PrismaService);
  return { service, accessed };
}

describe("BusinessProfileService — find (GET /api/business-profile)", () => {
  it("returns the existing singleton profile unchanged", async () => {
    const env = buildEnv({ legalName: "Acme Chemists", gstRegistrationStatus: "REGISTERED" });

    const profile = await env.service.find();

    expect(profile.id).toBe(1);
    expect(profile.legalName).toBe("Acme Chemists");
    expect(env.prisma.businessProfile.create).not.toHaveBeenCalled();
  });

  it("materializes a PENDING placeholder when no profile exists yet", async () => {
    const env = buildEnv();

    const profile = await env.service.find();

    expect(profile.id).toBe(1);
    expect(env.prisma.businessProfile.create).toHaveBeenCalledTimes(1);
    expect(env.getRow()?.id).toBe(1);
  });

  it("the placeholder is UNKNOWN/PENDING — no client data, no invented identifiers, no assumed decisions", async () => {
    const env = buildEnv();

    const profile = await env.service.find();

    expect(profile.gstRegistrationStatus).toBe("PENDING");
    expect(profile.pricingTaxMode).toBe("PENDING");
    // Tri-state fields are NULL until the client decides — `false` would be a
    // real business decision and is never assumed.
    expect(profile.b2bEnabled).toBeNull();
    expect(profile.eInvoicingEnabled).toBeNull();
    // Every identity/contact field is NULL — no fake government/business ids.
    for (const key of [
      "legalName",
      "tradeName",
      "gstin",
      "pan",
      "addressLine1",
      "addressLine2",
      "city",
      "state",
      "stateCode",
      "pincode",
      "phone",
      "email",
    ]) {
      expect((profile as unknown as Record<string, unknown>)[key]).toBeNull();
    }
    const serialized = JSON.stringify(profile);
    expect(serialized).not.toMatch(/[A-Z]{5}[0-9]{4}[A-Z]/); // no PAN-shaped value anywhere
  });

  it("racing first reads resolve to exactly ONE PENDING row (the primary-key constraint arbitrates, loser re-reads winner)", async () => {
    const env = buildEnv();

    const [a, b] = await Promise.all([env.service.find(), env.service.find()]);

    expect(a.id).toBe(1);
    expect(b.id).toBe(1);
    // Both callers attempt the INSERT (real race); the P2002 path makes the
    // loser re-read the winner — but only one row ever persists.
    expect(env.prisma.businessProfile.create).toHaveBeenCalledTimes(2);
    expect(env.getRow()?.id).toBe(1);
  });
});

describe("BusinessProfileService — update (PATCH /api/business-profile)", () => {
  it("STAFF/ADMIN can write the seller profile — only the supplied fields are changed", async () => {
    const env = buildEnv({ legalName: "Old Name" });

    const profile = await env.service.update({ legalName: "New Legal Name" });

    expect(env.prisma.businessProfile.update).toHaveBeenCalledTimes(1);
    expect(profile.legalName).toBe("New Legal Name");
    expect(profile.tradeName).toBeNull(); // untouched
    expect(profile.gstRegistrationStatus).toBe("PENDING"); // untouched
  });

  it("null clears a field back to UNKNOWN", async () => {
    const env = buildEnv({ gstin: "27ABCDE1234F1Z5", legalName: "Acme" });

    const profile = await env.service.update({ gstin: null });

    expect(profile.gstin).toBeNull();
    expect(profile.legalName).toBe("Acme"); // untouched
  });

  it("accepts explicit PENDING / NULL decision states (never invents REGISTERED/INCLUSIVE)", async () => {
    const env = buildEnv();

    const profile = await env.service.update({ gstRegistrationStatus: "PENDING", pricingTaxMode: "PENDING" });

    expect(profile.gstRegistrationStatus).toBe("PENDING");
    expect(profile.pricingTaxMode).toBe("PENDING");
    expect(profile.b2bEnabled).toBeNull();
  });

  it("rejects an empty payload with 400 — never a silent no-op", async () => {
    const env = buildEnv();

    await expect(env.service.update({} as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(env.prisma.businessProfile.update).not.toHaveBeenCalled();
  });

  it("stores a structurally-valid GSTIN/PAN as-is and never verifies ownership", async () => {
    const env = buildEnv();

    const profile = await env.service.update({
      legalName: "Acme Chemists",
      gstin: "27ABCDE1234F1Z5",
      pan: "ABCDE1234F",
    });

    expect(profile.gstin).toBe("27ABCDE1234F1Z5");
    expect(profile.pan).toBe("ABCDE1234F");
  });

  it("touches ONLY the business_profiles table — never medicines/inventory/orders/payments/refunds", async () => {
    const env = trackingEnv();

    await env.service.find();
    await env.service.update({ legalName: "Acme" });

    // The Proxy recorded every Prisma property the service accessed.
    expect([...env.accessed]).toEqual(["businessProfile"]);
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
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
  });

  it("never writes a value for an unchanged field (undefined is skipped)", async () => {
    const env = buildEnv();

    await env.service.update({ legalName: "Acme" });

    const data = (env.prisma.businessProfile.update as jest.Mock).mock.calls[0][0].data;
    expect(Object.keys(data)).toEqual(["legalName"]);
  });
});

describe("BusinessProfileService — authorization metadata", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { BusinessProfileController } = require("./business-profile.controller");

  it("GET and PATCH are guarded by JwtAuthGuard + RolesGuard (unauthenticated stays 401)", () => {
    const guards = Reflect.getMetadata("__guards__", BusinessProfileController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is STAFF/ADMIN-only — CUSTOMER is blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", BusinessProfileController.prototype.find) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("PATCH is STAFF/ADMIN-only — CUSTOMER is blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", BusinessProfileController.prototype.update) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("no public variant exists — the controller is fully guarded", () => {
    const controllerGuards = Reflect.getMetadata("__guards__", BusinessProfileController) as Function[];
    const findGuards = Reflect.getMetadata("__guards__", BusinessProfileController.prototype.find) as Function[] | undefined;
    expect(controllerGuards).toHaveLength(2);
    // No per-route guard overrides that could accidentally open a route.
    expect(findGuards ?? []).toHaveLength(0);
  });
});