import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";

/**
 * Orders module (Phase 3.3 foundation + Phase 3.5A role-aware reads).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * Deliberately minimal: no payment, no status workflow beyond PENDING.
 * Read access is role-aware (CUSTOMER own / STAFF + ADMIN all, server-side
 * from the JWT). Order creation stays CUSTOMER-only. The intended later
 * flow is Order → Payment → Fulfillment, built on these foundations.
 */
@Module({
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
