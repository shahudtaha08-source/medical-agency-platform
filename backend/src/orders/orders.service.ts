import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { MovementType, OrderStatus, PaymentStatus, Prisma, Role } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { OrderBillingSnapshotService } from "../order-billing-snapshot/order-billing-snapshot.service";
import { computeFinalPrice } from "../shop-catalog/pricing";
import { QueryOrdersDto } from "./dto/query-orders.dto";
import {
  isAllowedTransition,
  isCancellable,
} from "./order-status-workflow";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Orders service — role-aware order access.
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
 *   6. freezes the immutable billing snapshot (seller / buyer / place of
 *      supply) — Phase 5.11, INSIDE the same transaction via
 *      OrderBillingSnapshotService.createInTransaction
 *   7. clears the customer's CartItems (cart row itself is kept)
 *
 * Any failure anywhere rolls back EVERYTHING: no partial order, no partial
 * deduction, no orphan movement, cart untouched.
 *
 * The order is immutable afterwards: later ShopMedicine price changes never
 * affect OrderItem snapshots.
 *
 * CANCELLATION (PATCH /api/orders/:id/cancel, STAFF/ADMIN only):
 *   The exact order-to-batch allocation is not stored on Order/OrderItem, but
 *   it IS fully persisted in the append-only OUTWARD StockMovement trail:
 *   createFromCart writes one OUTWARD movement per deducted batch with
 *   referenceNumber `ORDER-<id>` inside the same atomic transaction as the
 *   order. Cancellation therefore restores each original batch's exact
 *   deducted quantity (delta reversal) under row locks, writes one INWARD
 *   restoration movement per batch (reference `ORDER-<id>-CANCEL`), and marks
 *   the order CANCELLED — all in a single transaction. OrderItem snapshots,
 *   subtotal, and ownership are never touched.
 *
 * READ access (list/detail) is role-aware, entirely server-side:
 *   CUSTOMER → only their own orders (ownership enforced; a foreign or
 *              nonexistent id is the same 404 — no existence leak)
 *   STAFF    → all orders, with safe customer identity (no secrets)
 *   ADMIN    → all orders, with safe customer identity (no secrets)
 * The role comes from the authenticated JWT user only — never from the
 * request body, query, or path. Password hashes are never selected.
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

/** One historical OrderItem snapshot — immutable, returned as stored. */
export type OrderItemSnapshot = {
  orderItemId: number;
  shopMedicineId: number;
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
};

/** Customer-safe order response (identical to the Phase 3.3/3.4 contract). */
export type OrderResponse = {
  orderId: number;
  status: OrderStatus;
  subtotal: string;
  createdAt: Date;
  items: OrderItemSnapshot[];
};

/** Safe customer identity exposed to STAFF/ADMIN order views. Deliberately
 *  minimal — never passwordHash, role flags, or other private fields. */
export type OrderCustomer = {
  id: number;
  email: string;
  fullName: string;
  phone: string | null;
};

/** STAFF/ADMIN order response — the customer-order shape plus safe customer
 *  identity. Customers never receive this field set. */
export type StaffOrderResponse = OrderResponse & { customer: OrderCustomer };

/** Only these User fields may ever reach a staff/admin order response. */
const SAFE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
} satisfies Prisma.UserSelect;

/** Items + safe customer relation for staff/admin order reads. */
const STAFF_ORDER_INCLUDE = {
  items: true,
  user: { select: SAFE_USER_SELECT },
} satisfies Prisma.OrderInclude;

type StaffOrderRow = Prisma.OrderGetPayload<{ include: typeof STAFF_ORDER_INCLUDE }>;

/** Shape one order (with items) into the customer-safe response. */
function formatOrder(
  order: Prisma.OrderGetPayload<{ include: { items: true } }>,
): OrderResponse {
  return {
    orderId: order.id,
    status: order.status,
    subtotal: order.subtotal.toFixed(2),
    createdAt: order.createdAt,
    items: order.items.map(formatOrderItem),
  };
}

function formatOrderItem(item: {
  id: number;
  shopMedicineId: number;
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  quantity: number;
  unitPrice: Decimal;
  lineTotal: Decimal;
}): OrderItemSnapshot {
  return {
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
  };
}

/** Shape a staff/admin row into the staff response (customer shape + safe
 *  customer identity). */
function formatOrderWithCustomer(order: StaffOrderRow): StaffOrderResponse {
  return {
    ...formatOrder(order),
    customer: order.user,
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingSnapshotService: OrderBillingSnapshotService,
  ) {}

  /**
   * GET /api/orders — role-aware order list, newest first, paginated.
   *
   * CUSTOMER: only their own orders (userId from the JWT — never from the
   * request), identical shape to Phase 3.3/3.4.
   *
   * STAFF/ADMIN: every order, with a safe customer identity attached
   * (id, email, fullName, phone). passwordHash and other secrets are never
   * selected, so they cannot leak into the response.
   */
  async findOrders(user: AuthenticatedUser, query: QueryOrdersDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const staffView = user.role === Role.STAFF || user.role === Role.ADMIN;

    // CUSTOMER: hard-filter to their own orders (identity comes from the JWT,
    // never from the request). STAFF/ADMIN: no ownership filter (all orders).
    const where: Prisma.OrderWhereInput = staffView ? {} : { userId: user.id };
    const orderBy = { createdAt: "desc" } as const;
    const skip = (page - 1) * pageSize;

    const total = await this.prisma.order.count({ where });

    // Two typed branches so Prisma infers the exact payload: the staff branch
    // also selects the safe customer identity.
    const data = staffView
      ? (
          await this.prisma.order.findMany({
            where,
            include: STAFF_ORDER_INCLUDE,
            orderBy,
            skip,
            take: pageSize,
          })
        ).map(formatOrderWithCustomer)
      : (
          await this.prisma.order.findMany({
            where,
            include: { items: true },
            orderBy,
            skip,
            take: pageSize,
          })
        ).map(formatOrder);

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * GET /api/orders/:id — role-aware order detail.
   *
   * CUSTOMER: OWNERSHIP-ENFORCED. A foreign or nonexistent id is the same
   * 404 (no existence leak), mirroring the cart module's convention.
   *
   * STAFF/ADMIN: any existing order, with safe customer identity + item
   * snapshots. Nonexistent ids are a plain 404.
   */
  async findOrder(user: AuthenticatedUser, orderId: number) {
    if (user.role === Role.CUSTOMER) {
      const order = await this.prisma.order.findFirst({
        where: { id: orderId, userId: user.id },
        include: { items: true },
      });
      if (!order) {
        throw new NotFoundException("Order not found");
      }
      return formatOrder(order);
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: STAFF_ORDER_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }
    return formatOrderWithCustomer(order);
  }

  /**
   * PATCH /api/orders/:id/status — controlled order status transition.
   *
   * STAFF/ADMIN only (enforced by RolesGuard on the route). Accepts a single
   * target status; the transition is validated against the central
   * ORDER_STATUS_TRANSITIONS matrix before any write. The write itself is a
   * conditional single-statement update (WHERE id AND status = current) so a
   * concurrent status change fails safely with 409 instead of racing.
   *
   * Only the status column is ever written — subtotal, OrderItems, historical
   * snapshots, customer ownership, cart, inventory, and stock movements are
   * untouched by design.
   *
   * CANCELLED is deliberately rejected here (409): it is not a bare status
   * flip — cancellation restores inventory and therefore must go through the
   * dedicated cancel operation (PATCH /api/orders/:id/cancel → cancelOrder()).
   * The generic mutation path never writes CANCELLED.
   */
  async updateStatus(orderId: number, status: OrderStatus): Promise<StaffOrderResponse> {
    const existing = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: STAFF_ORDER_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException("Order not found");
    }

    // Cancellation is the ONLY status change with inventory side effects.
    // The generic status endpoint must not perform ANY → CANCELLED directly;
    // that is the exclusive job of cancelOrder() via PATCH /api/orders/:id/cancel.
    if (status === OrderStatus.CANCELLED) {
      throw new ConflictException(
        `Cannot set order #${orderId} to CANCELLED via the status endpoint — ` +
          `cancellation restores inventory and must use PATCH /api/orders/:id/cancel`,
      );
    }

    if (!isAllowedTransition(existing.status, status)) {
      throw new ConflictException(
        `Cannot change order status from ${existing.status} to ${status}`,
      );
    }

    const result = await this.prisma.order.updateMany({
      where: { id: orderId, status: existing.status },
      data: { status },
    });

    if (result.count === 0) {
      throw new ConflictException(
        `Order #${orderId} was updated concurrently. Refresh and try again.`,
      );
    }

    const updated = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: STAFF_ORDER_INCLUDE,
    });
    return formatOrderWithCustomer(updated!);
  }

  /**
   * PATCH /api/orders/:id/cancel — STAFF/ADMIN-only order cancellation with
   * exact inventory restoration.
   *
   * The allocation is read back from the append-only OUTWARD StockMovement
   * trail (referenceNumber `ORDER-<id>`), which was written atomically by
   * createFromCart — each movement records the exact inventory batch and the
   * exact quantity deducted. Cancellation reconstructs that allocation, so it
   * restores precisely what THIS order took, never arbitrary batches. FEFO
   * order creation spanning multiple batches is handled naturally because the
   * trail records every batch.
   *
   * ATOMICITY: everything runs in a single Prisma $transaction — order
   * validation, batch restoration, INWARD movements, and the status flip all
   * commit or all roll back.
   *
   * CONCURRENCY: a raw `FOR UPDATE` lock is taken on the order row first, so
   * two simultaneous cancellations serialize — the loser sees status CANCELLED
   * and gets 409; stock is never restored twice. Each affected InventoryBatch
   * row is also locked with the project's standard `SELECT ... FOR UPDATE`
   * pattern, serializing cancellation against concurrent order deductions and
   * stock movements. A final conditional update (WHERE id AND status =
   * current) guards against any concurrent status change.
   *
   * The original OUTWARD movements are never touched (append-only), and
   * restoration movements are written with referenceNumber
   * `ORDER-<id>-CANCEL` and type INWARD. OrderItem snapshots, subtotal, and
   * ownership are unchanged. No refund or gateway logic exists here; as of
   * Phase 4.1 any PENDING/PROCESSING payment intent for the order is marked
   * CANCELLED inside this same transaction (a SUCCEEDED payment is left
   * untouched — refunding it is future gateway work).
   */
  async cancelOrder(user: AuthenticatedUser, orderId: number): Promise<StaffOrderResponse> {
    await this.prisma.$transaction(async (tx) => {
      // ---- 1. Lock the order row; authoritative current status ----
      // Serializes concurrent cancellations: the second one blocks here, then
      // reads status CANCELLED and rejects before touching any stock.
      const orderRows = await tx.$queryRaw<Array<{ id: number; status: OrderStatus }>>`
        SELECT id, status FROM orders WHERE id = ${orderId} FOR UPDATE
      `;

      if (orderRows.length === 0) {
        throw new NotFoundException("Order not found");
      }
      const currentStatus = orderRows[0].status;

      if (currentStatus === OrderStatus.CANCELLED) {
        throw new ConflictException(`Order #${orderId} is already cancelled`);
      }
      if (!isCancellable(currentStatus)) {
        throw new ConflictException(
          `Cannot cancel an order in status ${currentStatus}`,
        );
      }

      // ---- 2. Exact allocation from the append-only OUTWARD trail ----
      const movements = await tx.stockMovement.findMany({
        where: {
          referenceNumber: `ORDER-${orderId}`,
          type: MovementType.OUTWARD,
        },
        orderBy: { id: "asc" },
      });

      const restoreByBatch = new Map<number, number>();
      for (const mv of movements) {
        if (mv.delta >= 0) continue;
        restoreByBatch.set(
          mv.inventoryBatchId,
          (restoreByBatch.get(mv.inventoryBatchId) ?? 0) + -mv.delta,
        );
      }

      // ---- 3. Restore each original batch + write one INWARD movement ----
      for (const [batchId, restoreQuantity] of restoreByBatch) {
        const rows = await tx.$queryRaw<Array<{ id: number; quantity: number }>>`
          SELECT id, quantity FROM inventory_batches WHERE id = ${batchId} FOR UPDATE
        `;
        if (rows.length === 0) {
          throw new ConflictException(
            `Inventory batch #${batchId} from order #${orderId} no longer exists`,
          );
        }
        const quantityBefore = rows[0].quantity;
        const quantityAfter = quantityBefore + restoreQuantity;

        await tx.inventoryBatch.update({
          where: { id: batchId },
          data: { quantity: quantityAfter },
        });
        await tx.stockMovement.create({
          data: {
            inventoryBatchId: batchId,
            type: MovementType.INWARD,
            delta: restoreQuantity,
            quantityBefore,
            quantityAfter,
            notes: `Cancelled order #${orderId}`,
            referenceNumber: `ORDER-${orderId}-CANCEL`,
            performedBy: user.email,
          },
        });
      }

      // ---- 4. Conditional status flip ----
      const result = await tx.order.updateMany({
        where: { id: orderId, status: currentStatus },
        data: { status: OrderStatus.CANCELLED },
      });
      if (result.count === 0) {
        throw new ConflictException(
          `Order #${orderId} was updated concurrently. Refresh and try again.`,
        );
      }

      // ---- 5. Payment housekeeping (Phase 4.1 foundation) ----
      // Inside the SAME transaction: any PENDING/PROCESSING payment intent is
      // marked CANCELLED so a cancelled order never retains a processable
      // payment. A SUCCEEDED payment is deliberately left untouched — it
      // represents money the customer must be refunded, which is gateway-
      // specific work for a later phase (never fabricated here). No-op when
      // the order has no payment. This updates ONLY the payment row; order/
      // inventory/movement semantics above are unchanged.
      await tx.payment.updateMany({
        where: {
          orderId,
          status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] },
        },
        data: { status: PaymentStatus.CANCELLED },
      });
    });

    const updated = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: STAFF_ORDER_INCLUDE,
    });
    if (!updated) {
      throw new NotFoundException("Order not found");
    }
    return formatOrderWithCustomer(updated);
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

      // ---- 6. Freeze the immutable billing snapshot (Phase 5.11) ----
      // Seller / buyer / place-of-supply are composed from the CURRENT
      // profiles INSIDE this same transaction (snapshot service reuses its own
      // buildSnapshot logic). If the snapshot cannot be frozen the whole order
      // rolls back — a placed order always carries its billing history.
      await this.billingSnapshotService.createInTransaction(tx, order.id);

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
