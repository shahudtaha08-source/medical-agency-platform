import { BadRequestException, NotFoundException } from "@nestjs/common";
import { MedicineTaxClassification, TaxabilityStatus } from "@prisma/client";
import { MedicineTaxClassificationService } from "./medicine-tax-classification.service";
import type { PrismaService } from "../../prisma/prisma.service";

/**
 * MedicineTaxClassificationService (Phase 5.4 — HSN/GST foundation).
 *
 * In-memory unit tests. The mock reproduces the exact Prisma shapes the
 * service uses for medicine_tax_classifications (unique medicine_id) and
 * medicines (existence read only).
 *
 * SAFETY RULES exercised explicitly:
 *   - Read NEVER materializes/create a classification row — it returns null
 *     (UNKNOWN/PENDING) until STAFF/ADMIN actually saves data, so the table
 *     stays empty by default.
 *   - Write upserts ONLY the supplied fields; null clears a field; an empty
 *     payload is rejected 400.
 *   - Never invents an HSN or GST rate — a PATCH for a single field leaves
 *     every other field untouched.
 *   - Missing medicine → 404 (before any write).
 *   - The service touches ONLY medicine_tax_classifications and the
 *     medicines table (existence check) — verified with an access-tracking
 *     Prisma proxy.
 */

const NOW = new Date("2026-09-24T00:00:00Z");

function buildClassificationRow(overrides: Partial<MedicineTaxClassification> = {}): MedicineTaxClassification {
  return {
    id: 1,
    medicineId: 1,
    hsnCode: null,
    gstRate: null,
    taxability: TaxabilityStatus.PENDING,
    cessRate: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as MedicineTaxClassification;
}

function buildEnv(options: { medicineExists?: boolean; row?: MedicineTaxClassification } = {}) {
  const { medicineExists = true, row: seedRow } = options;
  let row: MedicineTaxClassification | null = seedRow ?? null;
  const prisma = {
    medicine: {
      findUnique: jest.fn(async () => (medicineExists ? { id: 1 } : null)),
    },
    medicineTaxClassification: {
      findUnique: jest.fn(async ({ where }: { where: { medicineId: number } }) =>
        row && row.medicineId === where.medicineId ? row : null,
      ),
      upsert: jest.fn(
        async ({ where, create, update }: { where: { medicineId: number }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
          if (row) {
            row = { ...row, ...update, updatedAt: new Date() } as MedicineTaxClassification;
          } else {
            row = {
              ...buildClassificationRow(),
              ...create,
              medicineId: where.medicineId,
              createdAt: new Date(),
              updatedAt: new Date(),
            } as MedicineTaxClassification;
          }
          return row!;
        },
      ),
    },
  };
  const service = new MedicineTaxClassificationService(prisma as unknown as PrismaService);
  return { service, prisma, getRow: () => row };
}

function trackingEnv() {
  const accessed = new Set<string>();
  const targets: Record<string, unknown> = {
    medicine: {
      findUnique: jest.fn(async () => ({ id: 1 })),
    },
    medicineTaxClassification: {
      findUnique: jest.fn(async () => null),
      upsert: jest.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) =>
        ({ ...buildClassificationRow(), ...create, ...update }) as MedicineTaxClassification,
      ),
    },
  };
  const prisma = new Proxy(targets, {
    get(target, prop) {
      if (typeof prop === "string") accessed.add(prop);
      return (target as Record<string, unknown>)[prop as string];
    },
  });
  const service = new MedicineTaxClassificationService(prisma as unknown as PrismaService);
  return { service, accessed };
}

describe("MedicineTaxClassificationService — find (GET /api/medicines/:id/tax-classification)", () => {
  it("returns the saved classification unchanged when one exists", async () => {
    const env = buildEnv({
      row: buildClassificationRow({ hsnCode: "30049099", gstRate: 12, taxability: TaxabilityStatus.TAXABLE }),
    });

    const classification = await env.service.find(1);

    expect(classification?.hsnCode).toBe("30049099");
    expect(classification?.gstRate).toBe(12);
    expect(classification?.taxability).toBe(TaxabilityStatus.TAXABLE);
    expect(env.prisma.medicineTaxClassification.upsert).not.toHaveBeenCalled();
  });

  it("returns null (UNKNOWN / PENDING) when no classification exists — a read NEVER materializes a row", async () => {
    const env = buildEnv();

    const classification = await env.service.find(1);

    expect(classification).toBeNull();
    expect(env.prisma.medicineTaxClassification.upsert).not.toHaveBeenCalled();
    expect(env.getRow()).toBeNull();
  });

  it("checks the medicine exists first — 404 for an unknown medicine", async () => {
    const env = buildEnv({ medicineExists: false });

    await expect(env.service.find(9999)).rejects.toBeInstanceOf(NotFoundException);
    expect(env.prisma.medicineTaxClassification.findUnique).not.toHaveBeenCalled();
  });
});

describe("MedicineTaxClassificationService — update (PATCH /api/medicines/:id/tax-classification)", () => {
  it("creates the classification on first save with EXACTLY the supplied fields — nothing invented", async () => {
    const env = buildEnv();

    const saved = await env.service.update(1, { hsnCode: "30049099", gstRate: 18 });

    expect(saved.hsnCode).toBe("30049099");
    expect(saved.gstRate).toBe(18);
    // taxability defaulted by the DATA MODEL to PENDING — never invented by the service.
    expect(saved.taxability).toBe(TaxabilityStatus.PENDING);
    expect(saved.cessRate).toBeNull();
    const create = (env.prisma.medicineTaxClassification.upsert as jest.Mock).mock.calls[0][0].create;
    expect(Object.keys(create)).toEqual(["medicineId", "hsnCode", "gstRate"]);
  });

  it("updates only the supplied fields — untouched fields keep their value", async () => {
    const env = buildEnv({ row: buildClassificationRow({ hsnCode: "3004", gstRate: 5, cessRate: 2 }) });

    const saved = await env.service.update(1, { gstRate: 12 });

    expect(saved.gstRate).toBe(12);
    expect(saved.hsnCode).toBe("3004"); // untouched
    expect(saved.cessRate).toBe(2); // untouched
    const update = (env.prisma.medicineTaxClassification.upsert as jest.Mock).mock.calls[0][0].update;
    expect(Object.keys(update)).toEqual(["gstRate"]);
  });

  it("null clears a field back to UNKNOWN", async () => {
    const env = buildEnv({ row: buildClassificationRow({ hsnCode: "30049099", gstRate: 18 }) });

    const saved = await env.service.update(1, { hsnCode: null });

    expect(saved.hsnCode).toBeNull();
    expect(saved.gstRate).toBe(18); // untouched
  });

  it("accepts an explicit PENDING / zero / nil decisions — never requires real values it cannot know", async () => {
    const env = buildEnv();

    const saved = await env.service.update(1, {
      taxability: TaxabilityStatus.EXEMPT,
      gstRate: 0,
      cessRate: 0,
    });

    expect(saved.taxability).toBe(TaxabilityStatus.EXEMPT);
    expect(saved.gstRate).toBe(0);
    expect(saved.cessRate).toBe(0);
  });

  it("rejects an empty payload with 400 — never a silent no-op", async () => {
    const env = buildEnv();

    await expect(env.service.update(1, {} as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(env.prisma.medicineTaxClassification.upsert).not.toHaveBeenCalled();
  });

  it("404 for an unknown medicine BEFORE any write", async () => {
    const env = buildEnv({ medicineExists: false });

    await expect(env.service.update(9999, { hsnCode: "3004" })).rejects.toBeInstanceOf(NotFoundException);
    expect(env.prisma.medicineTaxClassification.upsert).not.toHaveBeenCalled();
  });

  it("undefined fields are skipped (never written), so a 1-field PATCH cannot touch others", async () => {
    const env = buildEnv();

    await env.service.update(1, { taxability: TaxabilityStatus.TAXABLE });

    const { update, create } = (env.prisma.medicineTaxClassification.upsert as jest.Mock).mock.calls[0][0];
    expect(Object.keys(update)).toEqual(["taxability"]);
    expect(Object.keys(create)).toEqual(["medicineId", "taxability"]);
  });

  it("accepts a medicineId addressed by the route that exists — the body never carries ownership", async () => {
    const env = buildEnv();

    const saved = await env.service.update(7, { hsnCode: "3004" });

    // The medicine was addressed by route :id (7); the created row is keyed to it.
    expect(saved.medicineId).toBe(7);
  });

  it("touches ONLY medicines (existence read) + medicine_tax_classifications — never commerce tables", async () => {
    const env = trackingEnv();

    await env.service.find(1);
    await env.service.update(1, { hsnCode: "3004" });

    expect([...env.accessed].sort()).toEqual(["medicine", "medicineTaxClassification"]);
    for (const forbidden of [
      "shopMedicine",
      "inventoryBatch",
      "stockMovement",
      "order",
      "orderItem",
      "payment",
      "cart",
      "cartItem",
      "supplier",
      "businessProfile",
      "customerBillingProfile",
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
  });
});