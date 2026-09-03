import { Module } from "@nestjs/common";
import { InventoryBatchesController } from "./inventory-batches.controller";
import { InventoryBatchesService } from "./inventory-batches.service";
import { StockMovementsController } from "./stock-movements.controller";
import { StockMovementsService } from "./stock-movements.service";

@Module({
  controllers: [InventoryBatchesController, StockMovementsController],
  providers: [InventoryBatchesService, StockMovementsService],
})
export class InventoryModule {}
