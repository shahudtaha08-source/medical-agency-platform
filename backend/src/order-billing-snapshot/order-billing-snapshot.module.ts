import { Module } from "@nestjs/common";
import { OrderBillingSnapshotController } from "./order-billing-snapshot.controller";
import { OrderBillingSnapshotService } from "./order-billing-snapshot.service";

/**
 * Order Billing Snapshot module (Phase 5.5 — Immutable Seller/Buyer +
 * Place-of-Supply foundation).
 *
 * PrismaModule is @Global, so PrismaService needs no import here.
 *
 * The service is the ONLY place a snapshot can be created — it is composed
 * transactionally from the CURRENT BusinessProfile (seller) and the order
 * owner's CustomerBillingProfile (buyer), plus the resolved place of supply,
 * and is then immutably frozen (idempotent create, no update/delete path).
 *
 * The single HTTP route is READ-ONLY (STAFF/ADMIN). There is no snapshot
 * creation/editing endpoint, no customer exposure, and no public-API surface.
 * Snapshot creation is now wired into order creation (Phase 5.11):
 * OrdersService.createFromCart calls createInTransaction(tx, orderId) inside
 * the SAME $transaction that writes the order — a snapshot failure rolls the
 * whole order back. Existing (old) orders are never auto-snapshotted, and
 * there is still NO HTTP route that creates a snapshot.
 *
 * Phase 5.5 implements no tax calculation and no invoice generation.
 */
@Module({
  controllers: [OrderBillingSnapshotController],
  providers: [OrderBillingSnapshotService],
  exports: [OrderBillingSnapshotService],
})
export class OrderBillingSnapshotModule {}