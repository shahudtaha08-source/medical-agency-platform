"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { customerSafeOrderError, getOrders } from "@/services/orders.service";
import type { Order } from "@/types/order";

const fmtINR = (value: string) => "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (value: string) => new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
function statusVariant(status: Order["status"]): "default" | "secondary" | "success" | "warning" | "destructive" { if (status === "COMPLETED") return "success"; if (status === "CANCELLED") return "destructive"; if (status === "PENDING") return "warning"; return "secondary"; }

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  useEffect(() => { getOrders().then((response) => setOrders(response.data)).catch((requestError) => setError(customerSafeOrderError(requestError))).finally(() => setLoading(false)); }, []);
  return <div className="mx-auto max-w-4xl space-y-6"><div><h1 className="text-2xl font-semibold">Orders</h1><p className="mt-1 text-sm text-muted-foreground">Your order history, newest first.</p></div>{loading && <div className="py-10 text-sm text-muted-foreground">Loading orders…</div>}{error && <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"><AlertTriangle size={16} />{error}</div>}{!loading && !error && orders.length === 0 && <div className="rounded-xl border border-dashed p-12 text-center"><Package className="mx-auto mb-3 text-muted-foreground" size={24} /><h2 className="font-semibold">No orders yet</h2><p className="mt-1 text-sm text-muted-foreground">Completed orders will appear here.</p><Button asChild variant="outline" className="mt-4"><Link href="/customer/medicines">Browse medicines</Link></Button></div>}{!loading && !error && orders.length > 0 && <div className="space-y-3">{orders.map((order) => <Link key={order.orderId} href={`/customer/orders/${order.orderId}`} className="block rounded-xl border bg-card p-4 transition-colors hover:bg-accent/50"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">Order #{order.orderId}</p><p className="mt-1 text-sm text-muted-foreground">{fmtDate(order.createdAt)}</p></div><Badge variant={statusVariant(order.status)}>{order.status}</Badge></div><div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"><span className="text-muted-foreground">{order.items.length} item{order.items.length === 1 ? "" : "s"}</span><span className="font-semibold">{fmtINR(order.subtotal)}</span><ArrowRight size={16} className="text-muted-foreground" /></div></Link>)}</div>}</div>;
}