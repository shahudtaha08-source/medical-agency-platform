import { Module } from "@nestjs/common";
import { InventoryBatchesController } from "./inventory-batches.controller";
import { InventoryBatchesService } from "./inventory-batches.service";
import { StockAllocationService } from "./stock-allocation.service";
import { StockMovementsController } from "./stock-movements.controller";
import { StockMovementsService } from "./stock-movements.service";

/**
 * Inventory is provided as an @Global-style shared provider set via explicit
 * imports. `StockAllocationService` is EXPORTED because it is the single
 * implementation of "take stock / give stock back", and both sales channels
 * must use it:
 *
 *   * `OrdersService`      — the website
 *   * `OfflineSalesService` — the counter
 *
 * Exporting it here is what makes "one shared online/offline ledger" a
 * structural property of the codebase rather than a convention someone has to
 * remember.
 */
@Module({
  controllers: [InventoryBatchesController, StockMovementsController],
  providers: [InventoryBatchesService, StockMovementsService, StockAllocationService],
  exports: [StockAllocationService, StockMovementsService],
})
export class InventoryModule {}
