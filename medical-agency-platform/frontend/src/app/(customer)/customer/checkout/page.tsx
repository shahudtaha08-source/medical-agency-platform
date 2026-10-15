"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCartStore } from "@/store/cart-store";
import { createOrder, customerSafeOrderError } from "@/services/orders.service";
import { BillingProfileNudge } from "@/components/customer-billing-profile/billing-profile-nudge";
import type { CartItem } from "@/types/cart";

const fmtINR = (value: string) => "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function CheckoutItem({ item }: { item: CartItem }) {
  return <div className="flex flex-col gap-2 border-b py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-medium">{item.name}</p><p className="text-sm text-muted-foreground">{item.manufacturer} · {item.packSize}</p><p className="text-sm text-muted-foreground">Quantity: {item.quantity}</p></div><div className="text-left sm:text-right"><p className="font-semibold">{fmtINR(item.lineTotal)}</p><p className="text-xs text-muted-foreground">{fmtINR(item.finalPrice)} each</p></div></div>;
}

export default function CheckoutPage() {
  const router = useRouter();
  const cart = useCartStore((s) => s.cart);
  const loading = useCartStore((s) => s.loading);
  const fetchCart = useCartStore((s) => s.fetchCart);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { void fetchCart(); }, [fetchCart]);

  const items = cart?.items ?? [];
  const canPlaceOrder = items.length > 0 && items.every((item) => item.availabilityState === "ACTIVE");

  async function handlePlaceOrder() {
    if (placing || !canPlaceOrder) return;
    setPlacing(true); setError(null);
    try {
      const order = await createOrder();
      await fetchCart();
      router.push(`/customer/orders/${order.orderId}`);
    } catch (requestError) {
      setError(customerSafeOrderError(requestError));
      setPlacing(false);
      await fetchCart();
    }
  }

  if (loading && !cart) return <div className="mx-auto max-w-3xl py-10 text-sm text-muted-foreground">Loading checkout…</div>;

  return <div className="mx-auto max-w-4xl space-y-6">
    <div><Button asChild variant="ghost" className="mb-2 -ml-3"><Link href="/customer/cart"><ArrowLeft size={16} /> Back to cart</Link></Button><h1 className="text-2xl font-semibold">Checkout</h1><p className="mt-1 text-sm text-muted-foreground">Review your cart before placing the order.</p></div>
    {error && <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{error}</div>}
    <BillingProfileNudge />
    {items.length === 0 ? <div className="rounded-xl border border-dashed p-12 text-center"><h2 className="font-semibold">Your cart is empty</h2><p className="mt-1 text-sm text-muted-foreground">Add medicines before checking out.</p><Button asChild variant="outline" className="mt-4"><Link href="/customer/medicines">Browse medicines</Link></Button></div> : <div className="grid items-start gap-6 lg:grid-cols-[1fr_280px]"><div className="rounded-xl border bg-card px-4">{items.map((item) => <CheckoutItem key={item.cartItemId} item={item} />)}</div><div className="space-y-4 rounded-xl border bg-card p-4 lg:sticky lg:top-6"><div className="flex justify-between text-sm"><span className="text-muted-foreground">Subtotal</span><span className="font-semibold">{fmtINR(cart!.subtotal)}</span></div>{!canPlaceOrder && <div className="flex gap-2 text-xs text-muted-foreground"><AlertTriangle size={14} className="mt-0.5 shrink-0" />Remove unavailable items or adjust quantities before placing your order.</div>}<div className="flex gap-2 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-primary" />Stock and pricing are validated by the server when the order is created.</div><Button className="w-full" disabled={!canPlaceOrder || placing} onClick={handlePlaceOrder}>{placing ? "Placing order…" : "Place order"}</Button></div></div>}
  </div>;
}