import { Controller, Get, Param, ParseIntPipe, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { OrderBillingSnapshotService } from "./order-billing-snapshot.service";

/**
 * Order Billing Snapshot API (Phase 5.5).
 *
 *   GET /api/orders/:orderId/billing-snapshot  → STAFF | ADMIN only, READ-ONLY
 *
 * The snapshot is created INTERNALLY by OrderBillingSnapshotService — there is
 * deliberately NO public/create endpoint and NOTHING that can mutate a
 * snapshot. This read route exists only so future invoice work can verify the
 * immutable seller/buyer/place-of-supply data attached to an order.
 *
 * Security:
 *   - Authenticated (401 unauthenticated), STAFF/ADMIN only (403 CUSTOMER).
 *   - Customers can never see seller or buyer snapshot data through their own
 *     order views, and the snapshot is never exposed to the public catalog.
 *   - Read-only: no @Body, no PATCH/POST/DELETE handlers exist on this route,
 *     so nothing here can modify the frozen snapshot.
 */
@ApiTags("orders")
@Controller("orders/:orderId/billing-snapshot")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class OrderBillingSnapshotController {
  constructor(private readonly snapshotsService: OrderBillingSnapshotService) {}

  /** GET /api/orders/:orderId/billing-snapshot — read an order's frozen
   *  billing snapshot. 404 for a nonexistent order; 200 with null body when
   *  the order exists but no snapshot has been created yet. */
  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read an order's immutable billing snapshot — STAFF/ADMIN only",
    description:
      "Read-only. Returns the frozen seller/buyer/place-of-supply snapshot for an order, or null " +
      "when none exists yet. Snapshots are created only by the internal snapshot service and can " +
      "never be edited — this route mutates nothing. CUSTOMER gets 403.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiResponse({ status: 200, description: "The immutable snapshot, or null when none exists" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "STAFF / ADMIN only" })
  @ApiResponse({ status: 404, description: "Order not found" })
  find(@Param("orderId", ParseIntPipe) orderId: number) {
    return this.snapshotsService.find(orderId);
  }
}