import { create } from "zustand";
import type { AddCartItemInput, CartResponse, UpdateCartItemInput } from "@/types/cart";
import { addCartItem, getCart, removeCartItem, updateCartItem } from "@/services/cart.service";

/**
 * Customer cart store — a thin cache over the BACKEND cart.
 *
 * AUTHORITATIVE SOURCE: the server response. After every mutation the store
 * adopts the returned CartResponse verbatim (add/update/remove all return
 * the full refreshed cart) — the frontend never guesses quantities, stock,
 * prices, or subtotals, and never computes money locally. The backend
 * subtotal is rendered as-is.
 *
 * CONCURRENCY: per-item mutation tracking (mutatingItemIds) so one item's
 * controls disable while its request is pending, without freezing the rest
 * of the page. Single-flight guards prevent accidental double submission.
 *
 * Not persisted: the cart lives in the database and is keyed by the JWT
 * user — a refresh or re-login simply refetches from the backend, so there
 * is no second cart state to keep in sync (and no sensitive data in
 * localStorage beyond what auth already stores).
 */

/** Customer-safe error message for a failed cart API call. Never raw. */
export function customerSafeCartError(error: unknown): string {
  // Axios error? Look at the status only — never surface response bodies
  // (they can contain Prisma/table detail). Anything unknown gets the
  // generic network/server message.
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  switch (status) {
    case 401:
      return "Please sign in to continue.";
    case 403:
      return "You do not have permission to use the cart.";
    default:
      return "Unable to update your cart. Please try again.";
  }
}

interface CartState {
  /** Latest confirmed cart from the backend; null until first load. */
  cart: CartResponse | null;
  /** Initial cart fetch in flight. */
  loading: boolean;
  /** At least one mutation in flight (coarse flag for page-level UX). */
  mutating: boolean;
  /** Item ids with an in-flight mutation — drives per-item disabling. */
  mutatingItemIds: number[];
  /** Shop entry id whose add-to-cart is in flight (single-flight). */
  addingShopMedicineId: number | null;
  /** Latest customer-safe error message (null when none). */
  error: string | null;

  fetchCart: () => Promise<void>;
  addItem: (input: AddCartItemInput) => Promise<boolean>;
  updateItem: (itemId: number, quantity: number) => Promise<boolean>;
  removeItem: (itemId: number) => Promise<boolean>;
  clearError: () => void;
}

/** Adopt a fresh server cart as the single confirmed state. */
function adopted(cart: CartResponse) {
  return {
    cart,
    error: null,
    loading: false,
    mutating: false,
    mutatingItemIds: [] as number[],
    addingShopMedicineId: null,
  };
}

export const useCartStore = create<CartState>((set, get) => ({
  cart: null,
  loading: false,
  mutating: false,
  mutatingItemIds: [],
  addingShopMedicineId: null,
  error: null,

  clearError: () => set({ error: null }),

  fetchCart: async () => {
    set({ loading: true, error: null });
    try {
      const cart = await getCart();
      set({ cart, loading: false, error: null });
    } catch (error) {
      // Keep any previous confirmed cart; show a safe message.
      set({ loading: false, error: customerSafeCartError(error) });
    }
  },

  addItem: async (input) => {
    if (get().addingShopMedicineId !== null) return false; // single-flight
    set({ mutating: true, addingShopMedicineId: input.shopMedicineId, error: null });
    try {
      const cart = await addCartItem(input);
      set(adopted(cart));
      return true;
    } catch (error) {
      // On failure the previous confirmed cart state is kept untouched.
      set((s) => ({
        mutating: false,
        addingShopMedicineId: null,
        error: customerSafeCartError(error),
      }));
      return false;
    }
  },

  updateItem: async (itemId, quantity) => {
    if (get().mutatingItemIds.includes(itemId)) return false; // per-item single-flight
    set((s) => ({ mutating: true, mutatingItemIds: [...s.mutatingItemIds, itemId], error: null }));
    try {
      const cart = await updateCartItem(itemId, { quantity });
      set(adopted(cart));
      return true;
    } catch (error) {
      set((s) => ({
        mutating: false,
        mutatingItemIds: s.mutatingItemIds.filter((id) => id !== itemId),
        error: customerSafeCartError(error),
      }));
      return false;
    }
  },

  removeItem: async (itemId) => {
    if (get().mutatingItemIds.includes(itemId)) return false; // per-item single-flight
    set((s) => ({ mutating: true, mutatingItemIds: [...s.mutatingItemIds, itemId], error: null }));
    try {
      const cart = await removeCartItem(itemId);
      set(adopted(cart));
      return true;
    } catch (error) {
      set((s) => ({
        mutating: false,
        mutatingItemIds: s.mutatingItemIds.filter((id) => id !== itemId),
        error: customerSafeCartError(error),
      }));
      return false;
    }
  },
}));
