import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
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
import { CartService } from "./cart.service";
import { AddCartItemDto } from "./dto/add-cart-item.dto";
import { UpdateCartItemDto } from "./dto/update-cart-item.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Customer Cart API — CUSTOMER only.
 *
 * Authorization matrix:
 *   CUSTOMER → full access to their OWN cart
 *   STAFF    → 403 (staff are not shoppers; existing staff APIs are unaffected)
 *   ADMIN    → 403 (same reasoning)
 *   Unauthenticated → 401
 *
 * The cart owner is ALWAYS the authenticated JWT user — userId is never
 * accepted from the body, query, or path, so cross-customer access is
 * impossible by construction (foreign ids resolve to 404 with the same
 * response as a nonexistent id — no existence leak).
 */
@ApiTags("cart")
@Controller("cart")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CUSTOMER)
@ApiBearerAuth()
export class CartController {
  constructor(private readonly cartService: CartService) {}

  /**
   * GET /api/cart
   * The authenticated customer's cart (created lazily on first access).
   * Includes per-item availability state and a server-computed subtotal.
   */
  @Get()
  @ApiOperation({
    summary: "Get the authenticated customer's cart — CUSTOMER only",
    description:
      "Returns the customer's cart with per-item shop pricing (sellingPrice, discountPercent, " +
      "finalPrice, lineTotal) and subtotal computed server-side from the current ShopMedicine " +
      "records. Prices are never accepted from the client. Cart operations do not reserve stock — " +
      "InventoryBatch.quantity remains authoritative and is never modified.",
  })
  @ApiResponse({ status: 200, description: "The customer's cart" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use the cart" })
  getCart(@CurrentUser() user: AuthenticatedUser) {
    return this.cartService.getCart(user.id);
  }

  /**
   * POST /api/cart/items
   * Add a Shop Catalog entry. Accepts ONLY shopMedicineId + quantity — any
   * price-like field is rejected by the global ValidationPipe
   * (forbidNonWhitelisted). Combines quantities when the item already exists
   * and validates the combined amount against current available stock.
   */
  @Post("items")
  @ApiOperation({
    summary: "Add a Shop Catalog entry to the cart — CUSTOMER only",
    description:
      "Accepts only shopMedicineId and quantity. Rejects inactive or nonexistent shop entries. " +
      "If the entry is already in the cart, quantities are combined and the COMBINED quantity is " +
      "validated against current available stock. Never creates a duplicate cart item. " +
      "Does not reserve stock and never touches InventoryBatch or StockMovement.",
  })
  @ApiResponse({ status: 201, description: "Item added — returns the updated cart" })
  @ApiResponse({ status: 400, description: "Invalid quantity, inactive entry, or insufficient stock" })
  @ApiResponse({ status: 404, description: "Shop catalog entry does not exist" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use the cart" })
  addItem(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddCartItemDto,
  ) {
    return this.cartService.addItem(user.id, dto);
  }

  /**
   * PATCH /api/cart/items/:itemId
   * Set a new absolute quantity for an item in the authenticated customer's
   * own cart. quantity 0 is rejected (use DELETE). Validates active status
   * and stock again at update time.
   */
  @Patch("items/:itemId")
  @ApiOperation({
    summary: "Update a cart item's quantity — CUSTOMER only",
    description:
      "quantity must be a positive integer (0 is rejected — use DELETE to remove). The item must " +
      "belong to the authenticated customer's cart; foreign or unknown ids are indistinguishable " +
      "(404). Validates the ShopMedicine is still active and the new quantity fits current stock.",
  })
  @ApiParam({ name: "itemId", type: Number, description: "Cart item id" })
  @ApiResponse({ status: 200, description: "Item updated — returns the refreshed cart" })
  @ApiResponse({ status: 400, description: "quantity 0/non-integer, inactive entry, or insufficient stock" })
  @ApiResponse({ status: 404, description: "Cart item not found (or belongs to another customer)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use the cart" })
  updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param("itemId", ParseIntPipe) itemId: number,
    @Body() dto: UpdateCartItemDto,
  ) {
    return this.cartService.updateItem(user.id, itemId, dto);
  }

  /**
   * DELETE /api/cart/items/:itemId
   * Remove an item from the authenticated customer's own cart. Never touches
   * inventory.
   */
  @Delete("items/:itemId")
  @ApiOperation({
    summary: "Remove a cart item — CUSTOMER only",
    description:
      "Deletes only an item belonging to the authenticated customer's cart. Foreign or already-" +
      "removed ids return 404. Does not modify InventoryBatch quantities and does not create " +
      "StockMovement records.",
  })
  @ApiParam({ name: "itemId", type: Number, description: "Cart item id" })
  @ApiResponse({ status: 200, description: "Item removed — returns the refreshed cart" })
  @ApiResponse({ status: 404, description: "Cart item not found (or belongs to another customer)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER role can use the cart" })
  removeItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param("itemId", ParseIntPipe) itemId: number,
  ) {
    return this.cartService.removeItem(user.id, itemId);
  }
}
