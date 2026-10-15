import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

type Tx = Prisma.TransactionClient;

const P2002 = "P2002";

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string })?.code === P2002
  );
}

/**
 * OrderBillingSnapshotService (Phase 5.5 — Immutable Seller/Buyer +
 * Place-of-Supply foundation).
 *
 * A future invoice must NOT depend on the customer's or seller's CURRENT
 * profile after the invoice has been issued. This service creates the
 * historical copy of the seller (BusinessProfile), the buyer (the order
 * owner's CustomerBillingProfile), and the resolved place of supply.
 *
 * CREATION CONTRACT:
 *   1. Read the order (own the lookup: the order is the single source of
 *      truth for its owner — userId is never passed by a caller).
 *   2. Copy the CURRENT BusinessProfile fields → seller_*.
 *   3. Copy the CURRENT CustomerBillingProfile of the order's owner → buyer_*.
 *   4. Resolve place of supply from the buyer's billing state (and only
 *      that). If the buyer profile or state is absent → NULL. NEVER inferred
 *      from pincode / phone / GSTIN / city / IP / location APIs, NEVER
 *      calculated, NEVER auto-guessed.
 *   5. All of it happens inside ONE $transaction — the running value of the
 *      profiles is composed into a single immutable row.
 *   6. The snapshot is IDEMPOTENT: an order that already has a snapshot
 *      returns its existing snapshot unchanged (a future invoice trigger may
 *      legitimately re-invoke it — that is safe and intentional).
 *   7. A missing order is a 404, BEFORE any profile is read or written.
 *
 * NO BACKFILL: snapshots are never created silently for existing (old)
 * orders. Creation entry points are: create() (own transaction) and
 * createInTransaction(tx) — the latter is called by OrdersService.createFromCart
 * inside the order's transaction so the snapshot commits with the order.
 *
 * IMMUTABILITY: the snapshot is only ever written in create(). There is NO
 * update/delete method and NO editing path anywhere — a later correction flow
 * is a separate, controlled process (out of scope). A snapshot that is
 * already frozen is never modified, and the composed values never reference
 * or re-read the live profiles afterward.
 *
 * This phase implements NO tax calculation and NO invoice generation.
 */
@Injectable()
export class OrderBillingSnapshotService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Read an order's snapshot. 404 for a nonexistent order; null when the
   * order exists but no snapshot has been created yet. Read-only.
   */
  async find(orderId: number) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }
    return this.prisma.orderBillingSnapshot.findUnique({
      where: { orderId },
    });
  }

  /**
   * Create the immutable billing snapshot for an order.
   *
   * Transactional; idempotent; composes the CURRENT profiles into a copy and
   * never touches them again. Safe to call at any point in the order
   * lifecycle — fields are nullable, so a snapshot taken before the seller
   * profile or the buyer billing data is final simply stores NULL for the
   * not-yet-known values (no invented data, ever).
   */
  create(orderId: number) {
    return this.prisma.$transaction((tx) => this.buildSnapshot(tx, orderId));
  }

  /**
   * Compose the snapshot INSIDE a caller-owned transaction (Phase 5.11) —
   * used by OrdersService.createFromCart so the order, its inventory writes,
   * its cart clear, and this snapshot commit or roll back TOGETHER. The same
   * buildSnapshot() logic runs here; only the transaction is owned by the
   * caller. Idempotent and failure-atomic: if anything here throws, the whole
   * order placement — order, inventory, cart, and snapshot — is rolled back.
   */
  createInTransaction(tx: Tx, orderId: number) {
    return this.buildSnapshot(tx, orderId);
  }

  private async buildSnapshot(tx: Tx, orderId: number) {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true },
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }

    const existing = await tx.orderBillingSnapshot.findUnique({
      where: { orderId: order.id },
    });
    if (existing) {
      return existing; // idempotent — never duplicates, never rewrites
    }

    const [seller, buyer] = await Promise.all([
      tx.businessProfile.findUnique({ where: { id: 1 } }),
      tx.customerBillingProfile.findUnique({ where: { userId: order.userId } }),
    ]);

    // Compose the copy. Every field is copied as-is; NULL stays NULL (missing
    // seller/buyer data is never invented, and GSTIN/businessName stay
    // optional — B2B is not assumed or enforced).
    const data = {
      orderId: order.id,

      sellerLegalName: seller?.legalName ?? null,
      sellerTradeName: seller?.tradeName ?? null,
      sellerGstin: seller?.gstin ?? null,
      sellerPan: seller?.pan ?? null,
      sellerAddressLine1: seller?.addressLine1 ?? null,
      sellerAddressLine2: seller?.addressLine2 ?? null,
      sellerCity: seller?.city ?? null,
      sellerState: seller?.state ?? null,
      sellerStateCode: seller?.stateCode ?? null,
      sellerPincode: seller?.pincode ?? null,

      buyerFullName: buyer?.fullName ?? null,
      buyerBusinessName: buyer?.businessName ?? null,
      buyerGstin: buyer?.gstin ?? null,
      buyerEmail: buyer?.email ?? null,
      buyerPhone: buyer?.phone ?? null,
      buyerAddressLine1: buyer?.addressLine1 ?? null,
      buyerAddressLine2: buyer?.addressLine2 ?? null,
      buyerCity: buyer?.city ?? null,
      buyerState: buyer?.state ?? null,
      buyerStateCode: buyer?.stateCode ?? null,
      buyerPincode: buyer?.pincode ?? null,

      // Place of supply = the buyer's billing state, resolved (not inferred /
      // calculated). Absent buyer state → NULL.
      placeOfSupplyState: buyer?.state ?? null,
      placeOfSupplyStateCode: buyer?.stateCode ?? null,
    };

    try {
      return await tx.orderBillingSnapshot.create({ data });
    } catch (err) {
      // A concurrent create for the same order lost the race — return the
      // winner's row unchanged (idempotency under concurrency).
      if (isUniqueViolation(err)) {
        const winner = await tx.orderBillingSnapshot.findUnique({
          where: { orderId: order.id },
        });
        if (winner) return winner;
      }
      throw err;
    }
  }
}