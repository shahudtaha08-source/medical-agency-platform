import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { ShopCatalogService } from "./shop-catalog.service";
import { QueryCustomerCatalogDto } from "./dto/query-customer-catalog.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";

/**
 * Customer-facing READ-ONLY Shop Catalog.
 *
 * This is the ONLY catalog surface CUSTOMERs are meant to browse. It is
 * deliberately a separate controller from the staff/admin management API
 * (ShopCatalogController at /shop-medicines) so the two authorization
 * surfaces can never drift into each other:
 *
 *   - /shop-medicines   → STAFF/ADMIN management, includes Master MRP.
 *   - /catalog          → CUSTOMER/STAFF/ADMIN browsing, NEVER includes
 *                         Master MRP or any internal inventory/supplier data.
 *
 * There is intentionally no create/update/delete here — customers never
 * mutate the catalog.
 */
@ApiTags("catalog")
@Controller("catalog")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class CustomerCatalogController {
  constructor(private readonly shopCatalogService: ShopCatalogService) {}

  /**
   * GET /api/catalog
   * Paginated list of ACTIVE Shop Catalog entries for customers.
   *
   * Response is the customer-safe projection only:
   *   shop entry id, master medicine id, name, manufacturer name, pack size,
   *   sellingPrice, discountPercent, computed finalPrice, stockStatus,
   *   availableQuantity.
   *
   * NOT included (enforced in the service query, not just omitted here):
   *   Medicine.mrp, purchase prices, supplier info, raw InventoryBatch rows,
   *   StockMovement data, or any user/auth data.
   */
  @Get()
  @ApiOperation({
    summary: "Customer-facing shop catalog — active entries only",
    description:
      "Returns paginated active Shop Catalog entries with server-computed finalPrice " +
      "and derived stock status. Never exposes Master Medicine MRP or internal " +
      "inventory/supplier data. Requires authentication; all roles may browse.",
  })
  @ApiOkResponse({ description: "Paginated customer-safe catalog list" })
  @ApiBearerAuth()
  findCatalog(@Query() query: QueryCustomerCatalogDto) {
    return this.shopCatalogService.findCustomerCatalog(query);
  }
}
