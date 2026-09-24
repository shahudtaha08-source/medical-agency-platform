import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { OrderBillingSnapshotModule } from "../order-billing-snapshot/order-billing-snapshot.module";

/**
 * Orders module (Phase 3.3 foundation + Phase 3.5A role-aware reads +
 * Phase 3.6A controlled status workflow; Phase 5.11 wires the billing
 * snapshot into order creation).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * OrderBillingSnapshotModule is imported so createFromCart can freeze the
 * seller/buyer/POS snapshot inside the SAME order transaction.
 */
@Module({
  imports: [OrderBillingSnapshotModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
