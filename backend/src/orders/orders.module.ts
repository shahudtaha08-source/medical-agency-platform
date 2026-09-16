import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";

/**
 * Customer Orders module (Phase 3.3 — backend foundation).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * Deliberately minimal: no payment, no staff/admin order management, no
 * status workflow beyond PENDING. The intended later flow is
 * Order → Payment → Fulfillment, built on these foundations.
 */
@Module({
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
