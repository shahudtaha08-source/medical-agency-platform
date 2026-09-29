import { Module } from "@nestjs/common";
import { InventoryModule } from "../inventory/inventory.module";
import { OfflineSalesController } from "./offline-sales.controller";
import { OfflineSalesService } from "./offline-sales.service";

/**
 * Counter / offline sales.
 *
 * Imports `InventoryModule` so it gets the ONE shared `StockAllocationService`
 * that online orders use. That import is the whole architectural point: the
 * counter is not a second inventory, it is a second way of writing movements
 * into the first.
 */
@Module({
  imports: [InventoryModule],
  controllers: [OfflineSalesController],
  providers: [OfflineSalesService],
})
export class OfflineSalesModule {}
