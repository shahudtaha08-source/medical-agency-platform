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
 * Orders API — role-aware order access.
 *
 * Authorization matrix:
 *   POST /api/orders      → CUSTOMER only (unchanged)
 *   GET  /api/orders      → CUSTOMER (own) | STAFF (all) | ADMIN (all)
 *   GET  /api/orders/:id  → CUSTOMER (own, foreign → 404) | STAFF (any) | ADMIN (any)
 *   Unauthenticated → 401
 *
 * POST /api/orders accepts NO body fields at all (the order is created from
 * the authenticated customer's cart; userId, prices, quantities, and product
 * ids are all server-resolved — a client attempting to send them gets 400
 * from forbidNonWhitelisted... and since the handler declares no @Body DTO,
 * no client field can ever influence creation). Ownership is always the JWT
 * user. STAFF/ADMIN read access is granted server-side from the JWT role —
 * never from a client-supplied userId or customer id. Staff/admin responses
 * carry only a safe customer identity (no password hashes or secrets).
 */
@ApiTags("orders")
@Controller("orders")
@UseGuards(JwtAuthGuard, RolesGuard)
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
  @Roles(Role.CUSTOMER)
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
   * GET /api/orders — paginated order list, newest first.
   *
   * CUSTOMER: only their own orders (ownership from JWT, immutable prices).
   * STAFF/ADMIN: all orders, with safe customer identity per order.
   */
  @Get()
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "List orders — CUSTOMER own, STAFF/ADMIN all",
    description:
      "CUSTOMER: returns only orders belonging to the authenticated customer, with immutable historical " +
      "price snapshots. STAFF/ADMIN: returns every order in the system with a safe customer identity " +
      "(id, email, fullName, phone). No password hashes, purchase prices, supplier data, " +
      "inventory internals, or stock movement records are ever exposed.",
  })
  @ApiResponse({ status: 200, description: "Paginated list of orders (scope depends on role)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER, STAFF, or ADMIN may list orders" })
  findOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryOrdersDto,
  ) {
    return this.ordersService.findOrders(user, query);
  }

  /**
   * GET /api/orders/:id — one order.
   *
   * CUSTOMER: own order only — a foreign or nonexistent id is the same 404
   * (no existence leak). STAFF/ADMIN: any existing order, with safe customer
   * identity and historical item snapshots.
   */
  @Get(":id")
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Get one order — CUSTOMER own, STAFF/ADMIN any",
    description:
      "CUSTOMER: ownership-enforced; orders belonging to other customers are indistinguishable from " +
      "nonexistent orders (404). STAFF/ADMIN: any existing order with safe customer identity. " +
      "Historical snapshot prices are always returned as stored — never recomputed from current catalog data.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The order with item snapshots (scope depends on role)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer)" })
  findOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
  ) {
    return this.ordersService.findOrder(user, id);
  }
}
