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
import { OrdersService } from "./orders.service";
import { QueryOrdersDto } from "./dto/query-orders.dto";
import { UpdateOrderStatusDto } from "./dto/update-order-status.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Orders API — role-aware order access.
 *
 * Authorization matrix:
 *   POST /api/orders              → CUSTOMER only (unchanged)
 *   GET  /api/orders              → CUSTOMER (own) | STAFF (all) | ADMIN (all)
 *   GET  /api/orders/:id          → CUSTOMER (own, foreign → 404) | STAFF (any) | ADMIN (any)
 *   PATCH /api/orders/:id/status  → STAFF/ADMIN only — controlled transitions
 *   PATCH /api/orders/:id/cancel  → STAFF/ADMIN only — cancel + restore inventory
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

  /**
   * PATCH /api/orders/:id/status — STAFF/ADMIN-only controlled status
   * transition. Validates the target status against the central transition
   * matrix and updates atomically with a conditional write; only the status
   * column can change. Two simultaneous updates on the same order both
   * validating against the same current status cannot produce an invalid
   * final state — the loser gets 409 and must refresh.
   */
  @Patch(":id/status")
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Update order status — STAFF/ADMIN only",
    description:
      "Transitions an order through the controlled workflow " +
      "(PENDING → CONFIRMED → PROCESSING → READY → COMPLETED). " +
      "CANCELLED is REJECTED here (409): cancellation restores inventory and must use the dedicated " +
      "endpoint PATCH /api/orders/:id/cancel. " +
      "Only the status field is accepted and only the status column is written — subtotal, order " +
      "items, historical snapshots, ownership, cart, inventory, and stock movements are never touched. " +
      "The write is atomic and guarded against concurrent updates (WHERE id AND status = current), " +
      "so a stale request fails with 409 instead of racing.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The updated order with customer identity" })
  @ApiResponse({ status: 400, description: "Invalid status value or disallowed body fields" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF or ADMIN can update order status" })
  @ApiResponse({ status: 404, description: "Order not found" })
  @ApiResponse({ status: 409, description: "Invalid transition, CANCELLED target (must use PATCH /api/orders/:id/cancel), or concurrent status change" })
  updateOrderStatus(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.ordersService.updateStatus(id, dto.status);
  }

  /**
   * PATCH /api/orders/:id/cancel — STAFF/ADMIN-only order cancellation.
   *
   * The dedicated cancellation path (NOT a status update): marks the order
   * CANCELLED and restores the exact inventory this order deducted, batch by
   * batch, from the append-only OUTWARD StockMovement trail
   * (referenceNumber `ORDER-<id>`). Each restored batch gets one INWARD
   * movement (`ORDER-<id>-CANCEL`). Atomic — validation, restoration,
   * movements, and the status flip all commit or all roll back — and guarded
   * against double cancellation by a row lock on the order. Accepts no body.
   * No refund or payment logic exists.
   */
  @Patch(":id/cancel")
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Cancel an order with exact inventory restoration — STAFF/ADMIN only",
    description:
      "Cancels an order from any active status (PENDING, CONFIRMED, PROCESSING, READY). " +
      "The exact quantities this order deducted are restored to the original inventory batches " +
      "using the append-only OUTWARD stock-movement trail, and one INWARD restoration movement " +
      "(ORDER-<id>-CANCEL) is recorded per restored batch. All of this is atomic: validation, " +
      "restoration, movements, and the status flip commit together or roll back together. " +
      "A row lock on the order serializes concurrent cancellations, so stock can never be " +
      "restored twice. COMPLETED and already-CANCELLED orders are rejected with 409. " +
      "Order items, subtotal, and customer ownership are never modified; no refund or payment " +
      "logic exists. Accepts no request body.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The cancelled order with customer identity" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF or ADMIN can cancel orders" })
  @ApiResponse({ status: 404, description: "Order not found" })
  @ApiResponse({
    status: 409,
    description: "Order already cancelled, not cancellable (COMPLETED), or concurrent change",
  })
  cancelOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
  ) {
    return this.ordersService.cancelOrder(user, id);
  }
}
