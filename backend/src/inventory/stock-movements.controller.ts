import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { StockMovementsService } from "./stock-movements.service";
import { StockInDto } from "./dto/stock-in.dto";
import { StockOutDto } from "./dto/stock-out.dto";
import { AdjustStockDto } from "./dto/adjust-stock.dto";
import { QueryMovementsDto } from "./dto/query-movements.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Stock movement endpoints — all operations require STAFF or ADMIN role.
 * CUSTOMER → 403 on every route here.
 * Unauthenticated → 401.
 *
 * Routes live under /inventory/:id/* to keep movement operations
 * semantically scoped to a specific InventoryBatch.
 */
@ApiTags("inventory")
@Controller("inventory")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class StockMovementsController {
  constructor(private readonly stockMovementsService: StockMovementsService) {}

  /**
   * POST /api/inventory/:id/stock-in
   * INWARD movement — adds quantity to the batch.
   * Returns the created StockMovement record.
   */
  @Post(":id/stock-in")
  @HttpCode(201)
  @ApiOperation({ summary: "Add stock to an inventory batch (INWARD movement) — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 201, description: "Movement created, batch quantity updated" })
  @ApiResponse({ status: 400, description: "Invalid quantity (must be > 0)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER role cannot perform stock movements" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  stockIn(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: StockInDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.stockMovementsService.stockIn(id, dto, user.email, user.id);
  }

  /**
   * POST /api/inventory/:id/stock-out
   * OUTWARD movement — removes quantity from the batch.
   * 400 if requested quantity > current stock.
   */
  @Post(":id/stock-out")
  @HttpCode(201)
  @ApiOperation({ summary: "Remove stock from an inventory batch (OUTWARD movement) — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 201, description: "Movement created, batch quantity updated" })
  @ApiResponse({ status: 400, description: "Invalid quantity or insufficient stock" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER role cannot perform stock movements" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  stockOut(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: StockOutDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.stockMovementsService.stockOut(id, dto, user.email, user.id);
  }

  /**
   * POST /api/inventory/:id/adjust
   * ADJUSTMENT movement — sets batch to an absolute target quantity.
   * delta = targetQuantity − currentQuantity.
   */
  @Post(":id/adjust")
  @HttpCode(201)
  @ApiOperation({
    summary: "Set inventory batch to an absolute target quantity (ADJUSTMENT) — STAFF / ADMIN only",
    description:
      "targetQuantity is the desired final stock level. " +
      "delta (quantityAfter − quantityBefore) is calculated server-side. " +
      "Useful for physical count reconciliation.",
  })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 201, description: "Movement created, batch quantity updated" })
  @ApiResponse({ status: 400, description: "Invalid targetQuantity (must be >= 0)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER role cannot perform stock movements" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  adjust(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: AdjustStockDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.stockMovementsService.adjust(id, dto, user.email, user.id);
  }

  /**
   * GET /api/inventory/:id/movements
   * Paginated, newest-first movement history for a specific batch.
   */
  @Get(":id/movements")
  @ApiOperation({ summary: "Get paginated movement history for an inventory batch — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number, description: "InventoryBatch id" })
  @ApiResponse({ status: 200, description: "Paginated movement list (newest first)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER role cannot view movement history" })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  getMovements(
    @Param("id", ParseIntPipe) id: number,
    @Query() query: QueryMovementsDto,
  ) {
    return this.stockMovementsService.getMovements(id, query);
  }
}
