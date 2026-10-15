import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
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
import { ShopCatalogService } from "./shop-catalog.service";
import { CreateShopMedicineDto } from "./dto/create-shop-medicine.dto";
import { UpdateShopMedicineDto } from "./dto/update-shop-medicine.dto";
import { QueryShopMedicinesDto } from "./dto/query-shop-medicines.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";

/**
 * Shop Catalog management API — STAFF and ADMIN only.
 *
 * This is NOT the customer-facing catalog. Customers will have a separate,
 * restricted read endpoint in a future phase that omits Master MRP and only
 * shows active entries.
 *
 * Authorization matrix:
 *   STAFF  → GET (list + detail) + POST + PATCH
 *   ADMIN  → GET (list + detail) + POST + PATCH
 *   CUSTOMER → 403 on all endpoints
 *   Unauthenticated → 401 on all endpoints
 */
@ApiTags("shop-catalog")
@Controller("shop-medicines")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class ShopCatalogController {
  constructor(private readonly shopCatalogService: ShopCatalogService) {}

  /**
   * GET /api/shop-medicines
   * List all Shop Catalog entries, paginated.
   * Supports optional filters: isActive, search (medicine name), medicineId.
   * Each entry includes the Master Medicine display fields and computed finalPrice.
   */
  @Get()
  @ApiOperation({
    summary: "List Shop Catalog entries — STAFF / ADMIN only",
    description:
      "Returns paginated shop catalog entries with Master Medicine details and computed finalPrice. " +
      "Includes Master MRP for staff/admin reference only — this is NOT the customer-facing endpoint.",
  })
  @ApiResponse({ status: 200, description: "Paginated list of shop catalog entries" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "CUSTOMER role cannot access Shop Catalog management" })
  findAll(@Query() query: QueryShopMedicinesDto) {
    return this.shopCatalogService.findAll(query);
  }

  /**
   * GET /api/shop-medicines/:id
   * Get a single Shop Catalog entry by its shop entry id.
   */
  @Get(":id")
  @ApiOperation({ summary: "Get a single Shop Catalog entry by id — STAFF / ADMIN only" })
  @ApiParam({ name: "id", type: Number, description: "Shop Medicine entry id" })
  @ApiResponse({ status: 200, description: "Shop catalog entry with Master Medicine details" })
  @ApiResponse({ status: 404, description: "Shop catalog entry not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.shopCatalogService.findOne(id);
  }

  /**
   * POST /api/shop-medicines
   * Add a Master Medicine to the Shop Catalog.
   *
   * Rules enforced by the service:
   *   - Master Medicine must exist (404-aware 400 response if not).
   *   - Duplicate medicineId is rejected with 409.
   *   - Master Medicine MRP is never touched.
   *   - sellingPrice and optional discountPercent are stored independently.
   */
  @Post()
  @ApiOperation({
    summary: "Add a Master Medicine to the Shop Catalog — STAFF / ADMIN only",
    description:
      "Creates a new Shop Catalog entry referencing an existing Master Medicine. " +
      "Returns 400 if the Master Medicine does not exist. " +
      "Returns 409 if the Master Medicine is already in the Shop Catalog. " +
      "Master Medicine MRP is never modified.",
  })
  @ApiResponse({ status: 201, description: "Shop catalog entry created" })
  @ApiResponse({ status: 400, description: "Master Medicine not found or invalid input" })
  @ApiResponse({
    status: 409,
    description: "This Master Medicine is already in the Shop Catalog",
  })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  create(@Body() dto: CreateShopMedicineDto) {
    return this.shopCatalogService.create(dto);
  }

  /**
   * PATCH /api/shop-medicines/:id
   * Update sellingPrice, discountPercent, or isActive on an existing entry.
   *
   * Rules:
   *   - medicineId cannot be changed.
   *   - sellingPrice must be >= 0 (validated in DTO).
   *   - discountPercent must be 0–100 (validated in DTO); pass null to remove.
   *   - Master Medicine MRP is never touched.
   */
  @Patch(":id")
  @ApiOperation({
    summary: "Update a Shop Catalog entry — STAFF / ADMIN only",
    description:
      "Allows updating sellingPrice, discountPercent, and isActive. " +
      "medicineId cannot be changed — create a new entry to link a different Master Medicine. " +
      "Master Medicine MRP is never modified.",
  })
  @ApiParam({ name: "id", type: Number, description: "Shop Medicine entry id" })
  @ApiResponse({ status: 200, description: "Updated shop catalog entry" })
  @ApiResponse({ status: 400, description: "Invalid input data" })
  @ApiResponse({ status: 404, description: "Shop catalog entry not found" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  update(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateShopMedicineDto,
  ) {
    return this.shopCatalogService.update(id, dto);
  }
}
