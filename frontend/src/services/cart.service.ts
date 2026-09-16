import { apiClient } from "./api-client";
import type { AddCartItemInput, CartResponse, UpdateCartItemInput } from "@/types/cart";

/**
 * Customer Cart API service — the ONLY frontend surface for /api/cart.
 *
 * SECURITY/PRICING: requests carry ONLY the identity/quantity fields the
 * backend accepts. userId always comes from the JWT server-side; price,
 * sellingPrice, finalPrice, lineTotal and subtotal are NEVER sent — the
 * backend is the pricing authority and its ValidationPipe rejects unknown
 * commercial fields outright.
 *
 * The generic apiClient (with JWT interceptor + 401 handling) is reused —
 * no second API client, no second auth mechanism.
 */

/** GET /api/cart — lazily creates the customer's cart on first access. */
export async function getCart(): Promise<CartResponse> {
  const { data } = await apiClient.get<CartResponse>("/cart");
  return data;
}

/** POST /api/cart/items — combines quantities when the entry already exists. */
export async function addCartItem(input: AddCartItemInput): Promise<CartResponse> {
  const { data } = await apiClient.post<CartResponse>("/cart/items", input);
  return data;
}

/** PATCH /api/cart/items/:itemId — absolute quantity, must be ≥ 1. */
export async function updateCartItem(itemId: number, input: UpdateCartItemInput): Promise<CartResponse> {
  const { data } = await apiClient.patch<CartResponse>(`/cart/items/${itemId}`, input);
  return data;
}

/** DELETE /api/cart/items/:itemId — the only removal path (never PATCH to 0). */
export async function removeCartItem(itemId: number): Promise<CartResponse> {
  const { data } = await apiClient.delete<CartResponse>(`/cart/items/${itemId}`);
  return data;
}
