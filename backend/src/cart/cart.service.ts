import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { computeFinalPrice } from "../shop-catalog/pricing";
import { AddCartItemDto } from "./dto/add-cart-item.dto";
import { UpdateCartItemDto } from "./dto/update-cart-item.dto";

/**
 * Customer Cart service.
 *
 * OWNERSHIP: every method takes the authenticated user id resolved from the
 * JWT (never from the client) — a customer can only ever touch their own
 * cart. Ownership checks use nested Prisma wheres
 * (`cart: { is: { userId } }` / `cart: { userId }`) so a foreign cartItemId
 * is indistinguishable from a nonexistent one (404 either way — no leak).
 *
 * PRICING: customer-facing prices are ALWAYS derived server-side from the
 * current ShopMedicine record via the shared computeFinalPrice helper (the
 * exact same formula the customer catalog uses). No price snapshot is
 * stored; nothing here ever reads Medicine.mrp or InventoryBatch.sellingPrice.
 *
 * STOCK: InventoryBatch.quantity is the sole authoritative stock value.
 * Cart operations are NOT stock reservations — they NEVER write to
 * InventoryBatch or StockMovement. Stock is only VALIDATED here (reads);
 * the final authoritative check belongs to the future order/checkout
 * transaction.
 */

/** State of a cart item relative to the current ShopMedicine + inventory. */
export type CartItemState =
  | "ACTIVE" // purchasable: active shop entry and enough stock
  | "INACTIVE" // shop deactivated the entry
  | "OUT_OF_STOCK" // no inventory batches / summed quantity is 0
  | "INSUFFICIENT_STOCK"; // active + some stock, but less than cart quantity

/** Customer-safe cart item response. Shop pricing only — never Master MRP. */
export type CartItemResponse = {
  cartItemId: number;
  shopMedicineId: number;
  medicineId: number;
  name: string;
  manufacturer: string;
  packSize: string;
  quantity: number;
  sellingPrice: string;
  discountPercent: string | null;
  finalPrice: string;
  lineTotal: string;
  availabilityState: CartItemState;
  availableQuantity: number;
};

/** Customer-safe cart response with a server-computed subtotal. */
export type CartResponse = {
  cartId: number;
  items: CartItemResponse[];
  itemsCount: number;
  subtotal: string;
};

/** Joined row shape as returned by the Prisma queries below. */
type CartItemWithRelations = {
  id: number;
  cartId: number;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
  shopMedicine: {
    id: number;
    medicineId: number;
    sellingPrice: Decimal;
    discountPercent: Decimal | null;
    isActive: boolean;
    medicine: {
      id: number;
      name: string;
      packSizeRaw: string;
      manufacturer: { name: string };
    };
  };
};

type CartWithItems = {
  id: number;
  userId: number;
  createdAt: Date;
  updatedAt: Date;
  items: CartItemWithRelations[];
};

const CART_INCLUDE = {
  items: {
    orderBy: { createdAt: "asc" as const },
    include: {
      shopMedicine: {
        include: {
          medicine: {
            select: {
              id: true,
              name: true,
              packSizeRaw: true,
              manufacturer: { select: { name: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

/** Summed InventoryBatch quantity per master medicine id (single grouped query). */
async function stockByMedicineId(
  prisma: PrismaService,
  medicineIds: number[],
): Promise<Map<number, number>> {
  if (medicineIds.length === 0) return new Map();
  const rows = await prisma.inventoryBatch.groupBy({
    by: ["medicineId"],
    _sum: { quantity: true },
    where: { medicineId: { in: medicineIds } },
  });
  return new Map(rows.map((row) => [row.medicineId, row._sum.quantity ?? 0]));
}

/** Shape one cart item into its customer-safe response object. */
function formatItem(
  item: CartItemWithRelations,
  availableQuantity: number,
): CartItemResponse {
  const { shopMedicine } = item;
  const finalPrice = computeFinalPrice(
    shopMedicine.sellingPrice,
    shopMedicine.discountPercent,
  );

  let state: CartItemState = "ACTIVE";
  if (!shopMedicine.isActive) {
    state = "INACTIVE";
  } else if (availableQuantity <= 0) {
    state = "OUT_OF_STOCK";
  } else if (availableQuantity < item.quantity) {
    state = "INSUFFICIENT_STOCK";
  }

  return {
    cartItemId: item.id,
    shopMedicineId: shopMedicine.id,
    medicineId: shopMedicine.medicineId,
    name: shopMedicine.medicine.name,
    manufacturer: shopMedicine.medicine.manufacturer.name,
    packSize: shopMedicine.medicine.packSizeRaw,
    quantity: item.quantity,
    sellingPrice: shopMedicine.sellingPrice.toFixed(2),
    discountPercent: shopMedicine.discountPercent
      ? shopMedicine.discountPercent.toFixed(2)
      : null,
    finalPrice,
    lineTotal: computeFinalPrice(
      shopMedicine.sellingPrice.mul(item.quantity),
      shopMedicine.discountPercent,
    ),
    availabilityState: state,
    availableQuantity,
  };
}

/** Shape the whole cart, computing line totals and the subtotal server-side. */
function formatCart(
  cart: CartWithItems,
  stock: Map<number, number>,
): CartResponse {
  const items = cart.items.map((item) =>
    formatItem(item, stock.get(item.shopMedicine.medicineId) ?? 0),
  );

  // Subtotal is summed with Decimal arithmetic from the SAME inputs used for
  // the line totals — never trusted from the client, never floating point.
  const subtotal = cart.items
    .reduce<Decimal>((sum, item) => {
      const { sellingPrice, discountPercent } = item.shopMedicine;
      const effective =
        discountPercent && !discountPercent.isZero()
          ? sellingPrice.sub(sellingPrice.mul(discountPercent).div(100))
          : sellingPrice;
      return sum.add(effective.mul(item.quantity));
    }, new Prisma.Decimal(0))
    .toFixed(2);

  return {
    cartId: cart.id,
    items,
    itemsCount: cart.items.length,
    subtotal,
  };
}

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * GET /api/cart — the authenticated customer's cart, created lazily on
   * first access (single upsert-style path; no repeated empty rows).
   */
  async getCart(userId: number) {
    const cart = await this.getOrCreateCart(userId);
    const stock = await stockByMedicineId(
      this.prisma,
      cart.items.map((item) => item.shopMedicine.medicineId),
    );
    return formatCart(cart, stock);
  }

  /**
   * POST /api/cart/items — add a Shop Catalog entry to the cart.
   *
   * Validation: ShopMedicine must exist and be active; the COMBINED
   * quantity (existing + requested) must not exceed current available
   * stock. Duplicate cart items are impossible — the combined quantity
   * updates the existing row instead.
   */
  async addItem(userId: number, dto: AddCartItemDto) {
    // DTO @Min(1) + @IsInt already block 0/negative/decimal; re-validated
    // here so the service stays correct even if used outside the HTTP pipe.
    if (!Number.isInteger(dto.quantity) || dto.quantity < 1) {
      throw new BadRequestException("quantity must be a positive integer");
    }

    const shopMedicine = await this.prisma.shopMedicine.findUnique({
      where: { id: dto.shopMedicineId },
      select: {
        id: true,
        medicineId: true,
        isActive: true,
        medicine: { select: { name: true } },
      },
    });
    if (!shopMedicine) {
      throw new NotFoundException(
        `Shop catalog entry ${dto.shopMedicineId} does not exist`,
      );
    }
    if (!shopMedicine.isActive) {
      throw new BadRequestException(
        "This medicine is currently unavailable in the shop catalog",
      );
    }

    // Authoritative available stock for this master medicine.
    const stock = await stockByMedicineId(this.prisma, [shopMedicine.medicineId]);
    const available = stock.get(shopMedicine.medicineId) ?? 0;

    const cart = await this.getOrCreateCart(userId);
    const existing = await this.prisma.cartItem.findUnique({
      where: {
        cart_items_cart_id_shop_medicine_id_key: {
          cartId: cart.id,
          shopMedicineId: dto.shopMedicineId,
        },
      },
    });
    // The quantity that must fit within available stock is the COMBINED
    // quantity (existing cart row + request), per the phase contract.
    const requestedTotal = (existing?.quantity ?? 0) + dto.quantity;
    if (requestedTotal > available) {
      throw new BadRequestException(
        `Requested quantity (${requestedTotal}) exceeds available stock (${available})`,
      );
    }

    // Upsert keeps (cartId, shopMedicineId) unique by construction. A
    // transaction is enough here — cart writes never touch inventory.
    const [_, freshCart] = await this.prisma.$transaction([
      this.prisma.cartItem.upsert({
        where: {
          cart_items_cart_id_shop_medicine_id_key: {
            cartId: cart.id,
            shopMedicineId: dto.shopMedicineId,
          },
        },
        create: {
          cartId: cart.id,
          shopMedicineId: dto.shopMedicineId,
          quantity: dto.quantity,
        },
        update: { quantity: requestedTotal },
      }),
      this.prisma.cart.findUniqueOrThrow({
        where: { id: cart.id },
        include: CART_INCLUDE,
      }),
    ]);

    const stockAfter = await stockByMedicineId(
      this.prisma,
      freshCart.items.map((item) => item.shopMedicine.medicineId),
    );
    return formatCart(freshCart as CartWithItems, stockAfter);
  }

  /**
   * PATCH /api/cart/items/:itemId — set a new absolute quantity.
   *
   * The item must belong to the authenticated customer's cart (nested
   * ownership where → 404 for foreign items), the ShopMedicine must still
   * be active, and the new quantity must fit the current available stock.
   */
  async updateItem(userId: number, itemId: number, dto: UpdateCartItemDto) {
    // DTO @Min(1) already blocks 0; re-validated here so the service stays
    // correct even if used outside the HTTP pipe.
    if (!Number.isInteger(dto.quantity) || dto.quantity < 1) {
      throw new BadRequestException(
        "quantity must be a positive integer — use DELETE to remove an item",
      );
    }

    const item = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cart: { is: { userId } } },
      include: {
        shopMedicine: {
          select: {
            id: true,
            medicineId: true,
            isActive: true,
            medicine: { select: { name: true } },
          },
        },
      },
    });
    if (!item) {
      // Same response for "someone else's item" and "no such item".
      throw new NotFoundException("Cart item not found");
    }
    if (!item.shopMedicine.isActive) {
      throw new BadRequestException(
        "This medicine is currently unavailable in the shop catalog",
      );
    }

    const stock = await stockByMedicineId(this.prisma, [item.shopMedicine.medicineId]);
    const available = stock.get(item.shopMedicine.medicineId) ?? 0;
    if (dto.quantity > available) {
      throw new BadRequestException(
        `Requested quantity (${dto.quantity}) exceeds available stock (${available})`,
      );
    }

    await this.prisma.cartItem.update({
      where: { id: item.id },
      data: { quantity: dto.quantity },
    });

    return this.getCart(userId);
  }

  /**
   * DELETE /api/cart/items/:itemId — remove one item from the authenticated
   * customer's own cart. Ownership is enforced in the delete itself
   * (deleteMany scoped by cart.userId); a foreign/unknown id is a clean 404.
   * Never touches inventory or stock movements.
   */
  async removeItem(userId: number, itemId: number) {
    const deleted = await this.prisma.cartItem.deleteMany({
      where: { id: itemId, cart: { userId } },
    });
    if (deleted.count === 0) {
      throw new NotFoundException("Cart item not found");
    }
    return this.getCart(userId);
  }

  /**
   * Lazy cart creation: one row per user (userId is UNIQUE). The
   * create-or-find race is handled by catching the unique violation and
   * re-reading — the loser of the race just gets the winner's cart.
   */
  private async getOrCreateCart(userId: number): Promise<CartWithItems> {
    const existing = await this.prisma.cart.findUnique({
      where: { userId },
      include: CART_INCLUDE,
    });
    if (existing) return existing as CartWithItems;

    try {
      const created = await this.prisma.cart.create({
        data: { userId },
        include: CART_INCLUDE,
      });
      return created as CartWithItems;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.prisma.cart.findUnique({
          where: { userId },
          include: CART_INCLUDE,
        });
        if (raced) return raced as CartWithItems;
      }
      throw error;
    }
  }
}
