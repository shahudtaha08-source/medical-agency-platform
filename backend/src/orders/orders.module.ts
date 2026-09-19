import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";

/**
 * Orders module (Phase 3.3 foundation + Phase 3.5A role-aware reads +
 * Phase 3.6A controlled status workflow).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * Deliberately minimal: no payment, no refunds, no delivery. Status follows
 * a controlled server-validated workflow (PENDING → CONFIRMED → PROCESSING →
 * READY → COMPLETED); the CANCELLED terminal state is reached ONLY through the
 * dedicated cancellation endpoint (PATCH /api/orders/:id/cancel), which
 * restores inventory — the generic status endpoint rejects CANCELLED. Only
 * STAFF/ADMIN may transition status. Read access is role-aware (CUSTOMER own /
 * STAFF + ADMIN all, server-side from the JWT). Order creation stays
 * CUSTOMER-only.
 * The intended later flow is Order → Payment → Fulfillment, built on these
 * foundations.
 */
@Module({
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
