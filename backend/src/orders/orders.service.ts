import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { OrderStatus, Prisma } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { computeFinalPrice } from "../shop-catalog/pricing";
import { QueryOrdersDto } from "./dto/query-orders.dto";

/**
 * Customer Orders service.
 *
 * THE core business rule: the cart is NOT the order. Order creation is ONE
 * atomic transaction that:
 *   1. resolves + locks the customer's cart and items
 *   2. rejects empty carts / inactive entries / insufficient stock
 *   3. snapshots ShopMedicine pricing + product fields into OrderItems
 *      (via the SHARED computeFinalPrice helper — same formula as catalog
 *      and cart; Master MRP and InventoryBatch.sellingPrice are never read)
 *   4. deducts InventoryBatch quantities using the SAME row-locking strategy
 *      as StockMovementsService (SELECT ... FOR UPDATE, FEFO ordering)
 *   5. writes one OUTWARD StockMovement per actually-deducted batch
 *   6. clears the customer's CartItems (cart row itself is kept)
 *
 * Any failure anywhere rolls back EVERYTHING: no partial order, no partial
 * deduction, no orphan movement, cart untouched.
 *
 * The order is immutable afterwards: later ShopMedicine price changes never
 * affect OrderItem snapshots.
 */

type Tx = Prisma.TransactionClient;

/** A medicine-level demand from the cart (may span several batches). */
type Demand = {
  shopMedicineId: number;
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  quantity: number;
  /** ShopMedicine final price at order time (decimal string from the
   *  shared helper — Prisma accepts decimal strings for Decimal columns). */
  unitPrice: string;
};

/** Shape of the cart rows joined with shop + medicine info. */
type CartItemJoined = {
  id: number;
  quantity: number;
  shopMedicineId: number;
  shopMedicine: {
    id: number;
    isActive: boolean;
    sellingPrice: Decimal;
    discountPercent: Decimal | null;
    medicineId: number;
    medicine: {
      name: string;
      packSizeRaw: string;
      manufacturer: { name: string };
    };
  };
};

/** Customer-safe order response. */
export type OrderResponse = {
  orderId: number;
  status: OrderStatus;
  subtotal: string;
  createdAt: Date;
  items: Array<{
    orderItemId: number;
    shopMedicineId: number;
    medicineId: number;
    medicineName: string;
    manufacturerName: string;
    packSize: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
};

/** Shape one order (with items) into the customer-safe response. */
function formatOrder(
  order: Prisma.OrderGetPayload<{ include: { items: true } }>,
): OrderResponse {
  return {
    orderId: order.id,
    status: order.status,
    subtotal: order.subtotal.toFixed(2),
    createdAt: order.createdAt,
    items: order.items.map((item) => ({
      orderItemId: item.id,
      shopMedicineId: item.shopMedicineId,
      medicineId: item.medicineId,
      medicineName: item.medicineName,
      manufacturerName: item.manufacturerName,
      packSize: item.packSize,
      quantity: item.quantity,
      // Historical SNAPSHOTS — never recomputed from ShopMedicine.
      unitPrice: item.unitPrice.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
    })),
  };
}

/**
 * Deterministic batch allocation — FEFO (First-Expire-First-Out), the
 * standard pharmacy convention, then batch id for total determinism.
 * Batches with zero quantity are excluded.
 */
const BATCH_ALLOCATION_ORDER: Prisma.Enumerable<Prisma.InventoryBatchOrderByWithRelationInput> = [
  { expiryDate: "asc" },
  { id: "asc" },
];

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * GET /api/orders — the authenticated customer's own orders, newest first.
   * Ownership comes from the JWT; other customers' orders are unreachable.
   */
  async findMyOrders(userId: number, query: QueryOrdersDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    const where: Prisma.OrderWhereInput = { userId };

    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: { items: true },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      data: rows.map(formatOrder),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * GET /api/orders/:id — one order, OWNERSHIP-ENFORCED. A foreign or
   * nonexistent id is the same 404 (no existence leak), mirroring the cart
   * module's convention.
   */
  async findMyOrder(userId: number, orderId: number) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: { items: true },
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }
    return formatOrder(order);
  }

  /**
   * POST /api/orders — create an order from the authenticated customer's
   * current cart. See the class doc for the transaction contract.
   */
  async createFromCart(userId: number, performedBy: string): Promise<OrderResponse> {
    return this.prisma.$transaction(async (tx) => {
      // ---- 1. Resolve the customer's cart + items ----
      const cart = await tx.cart.findUnique({
        where: { userId },
        select: { id: true },
      });

      let items: CartItemJoined[] = [];
      let cartId: number | null = cart?.id ?? null;
      if (cart) {
        items = (await tx.cartItem.findMany({
          where: { cartId: cart.id },
          include: {
            shopMedicine: {
              include: {
                medicine: {
                  select: {
                    name: true,
                    packSizeRaw: true,
                    manufacturer: { select: { name: true } },
                  },
                },
              },
            },
          },
          orderBy: { id: "asc" },
        })) as unknown as CartItemJoined[];
      }

      // ---- 2. Empty cart → reject (no order, no inventory writes) ----
      if (items.length === 0) {
        throw new BadRequestException(
          "Your cart is empty. Add medicines before placing an order.",
        );
      }

      // ---- 3. Validate every ShopMedicine is still active ----
      const inactive = items.filter((item) => !item.shopMedicine.isActive);
      if (inactive.length > 0) {
        const names = inactive
          .map((i) => i.shopMedicine.medicine.name)
          .join(", ");
        throw new BadRequestException(
          `Some items are no longer available: ${names}. Please review your cart.`,
        );
      }

      // ---- 4. Pricing snapshot source: ShopMedicine via the SHARED helper ----
      const demands: Demand[] = items.map((item) => ({
        shopMedicineId: item.shopMedicineId,
        medicineId: item.shopMedicine.medicineId,
        medicineName: item.shopMedicine.medicine.name,
        manufacturerName: item.shopMedicine.medicine.manufacturer.name,
        packSize: item.shopMedicine.medicine.packSizeRaw,
        quantity: item.quantity,
        unitPrice: computeFinalPrice(
          item.shopMedicine.sellingPrice,
          item.shopMedicine.discountPercent,
        ),
      }));

      // ---- 5. Lock + allocate inventory per demanded medicine (FEFO) ----
      // Group demands by master medicine id — a medicine with several cart
      // lines is impossible (unique (cartId, shopMedicineId)), but grouping
      // keeps the allocator honest anyway.
      const byMedicine = new Map<number, Demand>();
      for (const demand of demands) {
        byMedicine.set(demand.medicineId, demand);
      }

      let subtotal = new Prisma.Decimal(0);
      const allocations: Array<{
        inventoryBatchId: number;
        take: number;
        quantityBefore: number;
        quantityAfter: number;
      }> = [];

      for (const [medicineId, demand] of byMedicine) {
        // Row-level exclusive locks, FEFO order — same locking strategy as
        // StockMovementsService.applyMovement. FOR UPDATE blocks concurrent
        // order/stock transactions from reading a stale quantity.
        const batches = await tx.$queryRaw<Array<{ id: number; quantity: number }>>`
          SELECT id, quantity FROM inventory_batches
          WHERE medicine_id = ${medicineId} AND quantity > 0
          ORDER BY expiry_date ASC, id ASC
          FOR UPDATE
        `;

        let remaining = demand.quantity;
        for (const batch of batches) {
          if (remaining <= 0) break;
          const take = Math.min(batch.quantity, remaining);
          allocations.push({
            inventoryBatchId: batch.id,
            take,
            quantityBefore: batch.quantity,
            quantityAfter: batch.quantity - take,
          });
          remaining -= take;
        }

        if (remaining > 0) {
          throw new BadRequestException(
            `Insufficient stock for ${demand.medicineName}. ` +
              `Requested ${demand.quantity}, available ${demand.quantity - remaining}. ` +
              "Please review your cart.",
          );
        }

        subtotal = subtotal.add(new Prisma.Decimal(demand.unitPrice).mul(demand.quantity));
      }

      // ---- 6. Create the Order + immutable OrderItem snapshots ----
      const order = await tx.order.create({
        data: {
          userId,
          status: OrderStatus.PENDING,
          subtotal,
          items: {
            create: demands.map((demand) => ({
              shopMedicineId: demand.shopMedicineId,
              medicineId: demand.medicineId,
              medicineName: demand.medicineName,
              manufacturerName: demand.manufacturerName,
              packSize: demand.packSize,
              quantity: demand.quantity,
              unitPrice: demand.unitPrice,
              lineTotal: new Prisma.Decimal(demand.unitPrice).mul(demand.quantity),
            })),
          },
        },
        include: { items: true },
      });

      // ---- 7. Deduct inventory + write one OUTWARD movement per batch ----
      for (const allocation of allocations) {
        await tx.inventoryBatch.update({
          where: { id: allocation.inventoryBatchId },
          data: { quantity: allocation.quantityAfter },
        });
        await tx.stockMovement.create({
          data: {
            inventoryBatchId: allocation.inventoryBatchId,
            type: "OUTWARD",
            delta: -allocation.take, // negative = outward, matches existing convention
            quantityBefore: allocation.quantityBefore,
            quantityAfter: allocation.quantityAfter,
            notes: `Order #${order.id}`,
            referenceNumber: `ORDER-${order.id}`,
            performedBy,
          },
        });
      }

      // ---- 8. Clear the cart (items only; the cart row stays) ----
      await tx.cartItem.deleteMany({ where: { cartId: cartId! } });

      return formatOrder(order);
    });
  }
}
