import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { ShopCatalogService } from "./shop-catalog.service";
import { QueryCustomerCatalogDto } from "./dto/query-customer-catalog.dto";

/**
 * Customer-facing READ-ONLY Shop Catalog.
 *
 * This is the ONLY catalog surface CUSTOMERs are meant to browse. It is
 * deliberately a separate controller from the staff/admin management API
 * (ShopCatalogController at /shop-medicines) so the two authorization
 * surfaces can never drift into each other:
 *
 *   - /shop-medicines   → STAFF/ADMIN management, includes Master MRP.
 *   - /catalog          → PUBLIC browsing, NEVER includes Master MRP or any
 *                         internal inventory/supplier data.
 *
 * There is intentionally no create/update/delete here — customers never
 * mutate the catalog.
 *
 * PUBLIC BY DESIGN
 * ----------------
 * This endpoint carries NO `@UseGuards(JwtAuthGuard, RolesGuard)` and no
 * `@Roles(...)`: it is the one public read surface in the API, so the public
 * storefront (`/` and `/shop`) can show live prices and availability to an
 * anonymous visitor.
 *
 * That is safe because it is read-only AND the response is a hand-written
 * customer-safe projection (see `findCustomerCatalog` in the service): no
 * Master MRP, no purchase prices, no supplier contact data, no batch or
 * movement internals, no user/auth data. A signed-in user gets exactly the
 * same response, so making it public adds no data that a CUSTOMER could not
 * already read.
 *
 * Nothing else was opened up. Orders, cart, checkout, medicines, inventory,
 * suppliers, traceability, stock receipts and offline sales all keep their
 * existing JWT + role guards. A `@Controller` without guards is public, and
 * there is no global `APP_GUARD` registered, so removing these two decorators
 * from this class is the entire change — it cannot weaken any other route.
 */
@ApiTags("catalog")
@Controller("catalog")
export class CustomerCatalogController {
  constructor(private readonly shopCatalogService: ShopCatalogService) {}

  /**
   * GET /api/catalog  (public, no authentication required)
   * Paginated list of ACTIVE Shop Catalog entries.
   *
   * Response is the customer-safe projection only:
   *   shop entry id, master medicine id, name, manufacturer name, pack size,
   *   sellingPrice, discountPercent, computed finalPrice, availableQuantity,
   *   stockStatus.
   *
   * NOT included (enforced in the service query, not just omitted here):
   *   Medicine.mrp, purchase prices, supplier info, raw InventoryBatch rows,
   *   StockMovement data, or any user/auth data.
   */
  @Get()
  @ApiOperation({
    summary: "Public shop catalog — active entries only",
    description:
      "Returns paginated active Shop Catalog entries with server-computed finalPrice " +
      "and derived stock status. Public and read-only: no authentication required. " +
      "Never exposes Master Medicine MRP or internal inventory/supplier data.",
  })
  @ApiOkResponse({ description: "Paginated customer-safe catalog list" })
  findCatalog(@Query() query: QueryCustomerCatalogDto) {
    return this.shopCatalogService.findCustomerCatalog(query);
  }
}
