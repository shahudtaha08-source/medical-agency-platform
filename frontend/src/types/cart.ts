/**
 * Customer Cart types — mirror the ACTUAL responses of the cart backend
 * (src/cart/cart.service.ts, Phase 3.1) exactly. Do not invent fields.
 *
 * All money values are backend-serialized decimal STRINGS; they are rendered
 * for display only and never recomputed in the frontend. The backend is the
 * sole pricing authority — there is deliberately no MRP, purchasePrice,
 * supplier, or inventory field on any of these types.
 */

/**
 * Availability of a cart item, computed server-side from the ShopMedicine
 * state and summed InventoryBatch quantity:
 *   ACTIVE             — purchasable: active entry and enough stock
 *   INACTIVE           — the shop deactivated the entry (item stays in cart)
 *   OUT_OF_STOCK       — no inventory batches / summed quantity is 0
 *   INSUFFICIENT_STOCK — active with some stock, but less than cart quantity
 */
export type CartItemState = "ACTIVE" | "INACTIVE" | "OUT_OF_STOCK" | "INSUFFICIENT_STOCK";

/** One row of GET /api/cart items (CartService.formatItem). */
export interface CartItem {
  cartItemId: number;
  shopMedicineId: number;
  /** Master medicine id — informational; purchasing keys on shopMedicineId. */
  medicineId: number;
  name: string;
  manufacturer: string;
  packSize: string;
  quantity: number;
  /** Shop base price (decimal string). */
  sellingPrice: string;
  /** Optional discount percentage (decimal string or null). */
  discountPercent: string | null;
  /** Server-computed unit price after discount (decimal string). */
  finalPrice: string;
  /** Server-computed finalPrice × quantity (decimal string). */
  lineTotal: string;
  availabilityState: CartItemState;
  availableQuantity: number;
}

/** GET /api/cart response (CartService.formatCart). */
export interface CartResponse {
  cartId: number;
  items: CartItem[];
  itemsCount: number;
  /** Server-computed subtotal across all line totals (decimal string). */
  subtotal: string;
}

/** POST /api/cart/items — ONLY these fields. Price/identity fields are
 * rejected outright by the backend's forbidNonWhitelisted ValidationPipe. */
export interface AddCartItemInput {
  shopMedicineId: number;
  quantity: number;
}

/** PATCH /api/cart/items/:itemId — quantity must be ≥ 1 (0 is rejected;
 * removal uses DELETE). */
export interface UpdateCartItemInput {
  quantity: number;
}
