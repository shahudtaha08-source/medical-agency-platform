import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { InventoryBatchesService } from "./inventory-batches.service";
import { CreateInventoryBatchDto } from "./dto/create-inventory-batch.dto";
import { UpdateInventoryBatchDto } from "./dto/update-inventory-batch.dto";
import { QueryInventoryBatchesDto } from "./dto/query-inventory-batches.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";

@ApiTags("inventory")
@Controller("inventory/batches")
export class InventoryBatchesController {
  constructor(private readonly inventoryBatchesService: InventoryBatchesService) {}

  /**
   * Read endpoints: STAFF and ADMIN only.
   * Customers never see raw inventory batch data (only medicine catalog).
   */
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "List inventory batches — STAFF / ADMIN only" })
  @ApiResponse({ status: 200, description: "Paginated list of inventory batches" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role — CUSTOMER cannot access inventory" })
  findAll(@Query() query: QueryInventoryBatchesDto) {
    return this.inventoryBatchesService.findAll(query);
  }

  @Get(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get a single inventory batch by id — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.inventoryBatchesService.findOne(id);
  }

  /**
   * Write endpoints: STAFF and ADMIN only.
   */
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Create an inventory batch — STAFF / ADMIN only" })
  @ApiResponse({ status: 201, description: "Inventory batch created successfully" })
  @ApiResponse({ status: 400, description: "Invalid request data" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 409, description: "Inventory batch with this medicineId and batchNumber already exists" })
  create(@Body() dto: CreateInventoryBatchDto) {
    return this.inventoryBatchesService.create(dto);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Update an inventory batch — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateInventoryBatchDto) {
    return this.inventoryBatchesService.update(id, dto);
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Delete an inventory batch — ADMIN only" })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 404, description: "Inventory batch not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role — only ADMIN can delete inventory batches" })
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.inventoryBatchesService.remove(id);
  }
}
