import {
  Controller,
  Get,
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
import { OrdersService } from "./orders.service";
import { QueryOrdersDto } from "./dto/query-orders.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Customer Orders API — CUSTOMER only.
 *
 * Authorization matrix:
 *   CUSTOMER → create order from own cart + view own orders
 *   STAFF    → 403 (no staff order APIs in this phase)
 *   ADMIN    → 403 (no admin order APIs in this phase)
 *   Unauthenticated → 401
 *
 * POST /api/orders accepts NO body fields at all (the order is created from
 * the authenticated customer's cart; userId, prices, quantities, and product
 * ids are all server-resolved — a client attempting to send them gets 400
 * from forbidNonWhitelisted... and since the handler declares no @Body DTO,
 * no client field can ever influence creation). Ownership is always the JWT
 * user; foreign order ids are indistinguishable from nonexistent (404).
 */
@ApiTags("orders")
@Controller("orders")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@ApiBearerAuth()
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  /**
   * POST /api/orders — create an order from the authenticated customer's
   * current cart. Atomic: validates + snapshots prices, locks and deducts
   * inventory (FEFO), writes OUTWARD StockMovements, and clears the cart —
   * all-or-nothing. No payment step exists yet; the order is created as
   * PENDING (internal record only, no gateway of any kind).
   */
  @Post()
  @ApiOperation({
    summary: "Create an order from the current cart — CUSTOMER only",
    description:
      "Converts the authenticated customer's cart into an immutable order. Rejects empty carts, " +
      "inactive shop entries, and insufficient stock (whole order rejects — no partial order). " +
      "Prices are snapshotted server-side from ShopMedicine at creation time. Inventory is " +
      "deducted atomically with FEFO batch allocation under row locks, and OUTWARD stock " +
      "movements are recorded per deducted batch. The cart is cleared only on success. " +
      "Accepts no request body — user, prices, and quantities come from the server.",
  })
  @ApiResponse({ status: 201, description: "Order created from the cart" })
  @ApiResponse({ status: 400, description: "Empty cart, inactive item, or insufficient stock" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can create orders" })
  create(@CurrentUser() user: AuthenticatedUser) {
    return this.ordersService.createFromCart(user.id, user.email);
  }

  /**
   * GET /api/orders — the authenticated customer's own orders, paginated,
   * newest first. Historical snapshot prices are returned as stored.
   */
  @Get()
  @ApiOperation({
    summary: "List the authenticated customer's own orders — CUSTOMER only",
    description:
      "Returns only orders belonging to the authenticated customer, with immutable historical " +
      "price snapshots. No purchase prices, supplier data, inventory internals, or stock " +
      "movement records are exposed.",
  })
  @ApiResponse({ status: 200, description: "Paginated list of the customer's orders" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use customer orders" })
  findMyOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryOrdersDto,
  ) {
    return this.ordersService.findMyOrders(user.id, query);
  }

  /**
   * GET /api/orders/:id — one of the customer's own orders. A foreign or
   * nonexistent id is the same 404 (no existence leak).
   */
  @Get(":id")
  @ApiOperation({
    summary: "Get one of the customer's own orders — CUSTOMER only",
    description:
      "Ownership-enforced: orders belonging to other customers are indistinguishable from " +
      "nonexistent orders (404). Historical snapshot prices are returned as stored.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The customer's order with item snapshots" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use customer orders" })
  findMyOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
  ) {
    return this.ordersService.findMyOrder(user.id, id);
  }
}
