import { MovementSource, PrismaClient } from "@prisma/client";
import {
  InsufficientStockError,
  StockAllocationService,
} from "../stock-allocation.service";
import type { PrismaService } from "../../prisma/prisma.service";

/**
 * Real-Postgres concurrency proof for the ONE allocator both sales channels
 * share.
 *
 * The unit tests in `stock-allocation.service.spec.ts` prove the *arithmetic*
 * with a fake transaction. They cannot prove the claim the whole design rests
 * on: that two genuinely simultaneous transactions, one from the website and
 * one from the till, cannot both sell the same physical units. That behaviour
 * comes from `SELECT ... FOR UPDATE` + READ COMMITTED, and only a real
 * PostgreSQL can demonstrate it.
 *
 * How to run (never against production):
 *
 *   $env:TEST_DATABASE_URL = "postgresql://user:pass@localhost:5432/medical_agency_test"
 *   npm run test:db
 *
 * The suite is SKIPPED unless `TEST_DATABASE_URL` is set, so the ordinary
 * `npm test` run stays DB-free. A non-test URL is refused loudly rather than
 * skipped, so a misconfigured run can never quietly touch the wrong database.
 */

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const isSafeTestUrl =
  !!TEST_DB_URL &&
  /_test(\?|$)/.test(TEST_DB_URL) &&
  !TEST_DB_URL.includes("render.com");

if (TEST_DB_URL && !isSafeTestUrl) {
  throw new Error(
    "Refusing to run the allocation concurrency suite: TEST_DATABASE_URL must " +
      "name a *_test database and must not point at a hosted/production host.",
  );
}

const describeDb = isSafeTestUrl ? describe : describe.skip;

/** Resolves once `size` callers have arrived; used to line up two transactions. */
function makeBarrier(size: number): () => Promise<void> {
  let arrived = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= size) release();
    await gate;
  };
}

describeDb("StockAllocationService concurrency (real Postgres)", () => {
  let prisma: PrismaClient;
  let allocator: StockAllocationService;

  let actorId: number;
  let manufacturerId: number;
  let medicineId: number;

  const marker = `it-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
    await prisma.$connect();
    allocator = new StockAllocationService(prisma as unknown as PrismaService);

    const actor = await prisma.user.create({
      data: {
        email: `${marker}@example.test`,
        passwordHash: "not-a-real-hash",
        fullName: "Allocation Integration Actor",
        role: "ADMIN",
      },
    });
    actorId = actor.id;

    const manufacturer = await prisma.manufacturer.create({
      data: { name: `IT Manufacturer ${marker}` },
    });
    manufacturerId = manufacturer.id;

    const medicine = await prisma.medicine.create({
      data: {
        name: `IT Medicine ${marker}`,
        manufacturerId,
        mrp: 100,
        packSizeRaw: "1x10",
      },
    });
    medicineId = medicine.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    // Deleting a batch cascades its movements; medicine must outlive its batches.
    await prisma.inventoryBatch.deleteMany({ where: { medicineId } });
    await prisma.medicine.deleteMany({ where: { id: medicineId } });
    await prisma.manufacturer.deleteMany({ where: { id: manufacturerId } });
    await prisma.stockMovement.deleteMany({ where: { performedByUserId: actorId } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  // Each scenario must see ONLY its own batch: FEFO scans every batch of the
  // medicine, so a leftover batch from a previous test would be sold first and
  // mask the race this suite is about.
  beforeEach(async () => {
    await prisma.inventoryBatch.deleteMany({ where: { medicineId } });
  });

  async function makeBatch(quantity: number): Promise<number> {
    const batch = await prisma.inventoryBatch.create({
      data: {
        medicineId,
        batchNumber: `${marker}-${Math.random().toString(36).slice(2, 8)}`,
        expiryDate: new Date("2027-01-01"),
        quantity,
        purchasePrice: 10,
        sellingPrice: 15,
      },
    });
    return batch.id;
  }

  /** One sale = one transaction that waits at `gate`, then consumes stock. */
  async function sale(
    referenceNumber: string,
    source: MovementSource,
    quantity: number,
    gate: () => Promise<void>,
  ) {
    return prisma.$transaction(async (tx) => {
      await gate();
      return allocator.consume(
        tx,
        [{ medicineId, medicineName: `IT Medicine ${marker}`, quantity }],
        {
          source,
          referenceNumber,
          performedBy: `${marker}@example.test`,
          performedByUserId: actorId,
          notes: referenceNumber,
        },
      );
    });
  }

  it("refuses the second of two competing sales for the last units", async () => {
    const batchId = await makeBatch(10);
    const gate = makeBarrier(2);

    const results = await Promise.allSettled([
      sale(`ORDER-${marker}-A`, MovementSource.ONLINE_SALE, 6, gate),
      sale(`CS-${marker}-B`, MovementSource.OFFLINE_SALE, 6, gate),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(InsufficientStockError);
    // The loser is told the *real* post-win balance, not the stale pre-race one.
    expect((rejected[0].reason as InsufficientStockError).available).toBe(4);

    const batch = await prisma.inventoryBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    expect(batch.quantity).toBe(4);
    expect(batch.quantity).toBeGreaterThanOrEqual(0);

    const movements = await prisma.stockMovement.findMany({
      where: { inventoryBatchId: batchId },
    });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      type: "OUTWARD",
      delta: -6,
      quantityBefore: 10,
      quantityAfter: 4,
    });
  });

  it("lets both channels through when the batch covers both sales", async () => {
    const batchId = await makeBatch(10);
    const gate = makeBarrier(2);

    const results = await Promise.allSettled([
      sale(`ORDER-${marker}-C`, MovementSource.ONLINE_SALE, 5, gate),
      sale(`CS-${marker}-D`, MovementSource.OFFLINE_SALE, 5, gate),
    ]);

    expect(results.every((r) => r.status === "fulfilled")).toBe(true);

    const batch = await prisma.inventoryBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    expect(batch.quantity).toBe(0);

    const movements = await prisma.stockMovement.findMany({
      where: { inventoryBatchId: batchId },
      orderBy: { id: "asc" },
    });
    expect(movements).toHaveLength(2);
    expect(movements.map((m) => m.source).sort()).toEqual([
      "OFFLINE_SALE",
      "ONLINE_SALE",
    ]);
    // Whatever the order, the second sale must have seen the first's deduction:
    // the two movements chain 10 -> 5 -> 0 instead of both starting at 10.
    expect(movements.map((m) => [m.quantityBefore, m.quantityAfter])).toEqual([
      [10, 5],
      [5, 0],
    ]);
  });

  it("never drives the batch negative under five simultaneous sales", async () => {
    const batchId = await makeBatch(10);
    const gate = makeBarrier(5);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        sale(
          `${marker}-stress-${i}`,
          i % 2 === 0 ? MovementSource.ONLINE_SALE : MovementSource.OFFLINE_SALE,
          3,
          gate,
        ),
      ),
    );

    // 10 units / 3 per sale = exactly three winners, two rejections.
    const winners = results.filter((r) => r.status === "fulfilled");
    expect(winners).toHaveLength(3);

    const batch = await prisma.inventoryBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    expect(batch.quantity).toBe(1);
    expect(batch.quantity).toBeGreaterThanOrEqual(0);

    const movements = await prisma.stockMovement.findMany({
      where: { inventoryBatchId: batchId },
    });
    expect(movements).toHaveLength(3);
    expect(movements.every((m) => m.delta === -3 && m.type === "OUTWARD")).toBe(
      true,
    );
  });
});
