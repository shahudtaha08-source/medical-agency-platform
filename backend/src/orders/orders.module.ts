import { Module } from "@nestjs/common";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { OrderBillingSnapshotModule } from "../order-billing-snapshot/order-billing-snapshot.module";
import { InventoryModule } from "../inventory/inventory.module";

/**
 * Orders module (Phase 3.3 foundation + Phase 3.5A role-aware reads +
 * Phase 3.6A controlled status workflow; Phase 5.11 wires the billing
 * snapshot into order creation).
 *
 * PrismaModule is @Global, so PrismaService is available without an import.
 * OrderBillingSnapshotModule is imported so createFromCart can freeze the
 * seller/buyer/POS snapshot inside the SAME order transaction.
 *
 * InventoryModule is imported so the website allocates and reverses stock
 * through the SHARED `StockAllocationService` — the very same service the
 * counter-sale flow uses. This import is what makes "online and offline share
 * one inventory balance" enforced by the module graph instead of by
 * discipline.
 */
@Module({
  imports: [OrderBillingSnapshotModule, InventoryModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
