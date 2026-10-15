import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { StockMovementsService } from "./stock-movements.service";
import { StockInDto } from "./dto/stock-in.dto";
import { StockOutDto } from "./dto/stock-out.dto";
import { AdjustStockDto } from "./dto/adjust-stock.dto";
import { QueryMovementsDto } from "./dto/query-movements.dto";

/**
 * INTEGRATION POINT: this is a SEPARATE controller class, deliberately —
 * do not merge its methods into your existing InventoryController unless
 * you specifically want one file. Because it declares no route that your
 * existing controller already declares (stock-in/stock-out/adjust/
 * movements are all new paths), you can simply add
 * `StockMovementsController` to your existing InventoryModule's
 * `controllers` array alongside your current InventoryController — both
 * can share the `/inventory` prefix with zero risk of a route collision.
 *
 * Historical movements are intentionally read-only from this controller:
 * there is no PATCH/DELETE for a movement, by design (immutable history).
 */
@ApiTags("inventory")
@Controller("inventory")
export class StockMovementsController {
  constructor(private readonly stockMovementsService: StockMovementsService) {}

  @Post(":id/stock-in")
  @HttpCode(201)
  @ApiOperation({ summary: "Add stock to an inventory batch" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 400, description: "Invalid quantity" })
  stockIn(@Param("id", ParseIntPipe) id: number, @Body() dto: StockInDto) {
    return this.stockMovementsService.stockIn(id, dto);
  }

  @Post(":id/stock-out")
  @HttpCode(201)
  @ApiOperation({ summary: "Remove stock from an inventory batch" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 400, description: "Invalid quantity or insufficient stock" })
  stockOut(@Param("id", ParseIntPipe) id: number, @Body() dto: StockOutDto) {
    return this.stockMovementsService.stockOut(id, dto);
  }

  @Post(":id/adjust")
  @HttpCode(201)
  @ApiOperation({ summary: "Set an inventory batch to an absolute quantity (e.g. after a stock count)" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 400, description: "Invalid target quantity" })
  adjust(@Param("id", ParseIntPipe) id: number, @Body() dto: AdjustStockDto) {
    return this.stockMovementsService.adjust(id, dto);
  }

  @Get(":id/movements")
  @ApiOperation({ summary: "Paginated stock movement history for an inventory batch" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  getMovements(@Param("id", ParseIntPipe) id: number, @Query() query: QueryMovementsDto) {
    return this.stockMovementsService.getMovements(id, query);
  }
}
