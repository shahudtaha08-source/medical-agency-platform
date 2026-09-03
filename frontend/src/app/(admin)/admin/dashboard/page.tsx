"use client";

import Link from "next/link";
import { Boxes, Pill, Factory, ArrowRight, PackageOpen, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuthStore } from "@/store/auth-store";
import { useMedicineCatalogStats, useInventoryStats } from "@/hooks/use-dashboard-stats";

export default function AdminDashboardPage() {
  const { user } = useAuthStore();
  const { data: catalogStats, isLoading: catalogLoading } = useMedicineCatalogStats();
  const { data: inventoryStats, isLoading: inventoryLoading, isError: inventoryUnavailable } = useInventoryStats();

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-violet-100 dark:bg-violet-950 flex items-center justify-center">
          <ShieldCheck size={20} className="text-violet-600" />
        </div>
        <div>
          <h1 className="font-display text-2xl font-semibold">
            Admin Dashboard{user?.fullName ? ` — ${user.fullName.split(" ")[0]}` : ""}
          </h1>
          <p className="text-sm text-muted-foreground">
            Full platform overview and administrative control.
          </p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Total Medicines</CardDescription>
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                <Pill size={16} className="text-primary" />
              </div>
            </div>
            {catalogLoading ? (
              <div className="h-8 w-20 bg-muted rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="font-display text-2xl">
                {catalogStats?.totalMedicines?.toLocaleString("en-IN") ?? "—"}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent>
            <Link href="/admin/medicines" className="text-xs text-primary flex items-center gap-1">
              Manage <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Manufacturers</CardDescription>
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                <Factory size={16} className="text-primary" />
              </div>
            </div>
            {catalogLoading ? (
              <div className="h-8 w-20 bg-muted rounded animate-pulse mt-1" />
            ) : (
              <CardTitle className="font-display text-2xl">
                {catalogStats?.totalManufacturers?.toLocaleString("en-IN") ?? "—"}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent>
            <span className="text-xs text-muted-foreground">From medicine catalog</span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Inventory Batches</CardDescription>
              <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-950 flex items-center justify-center">
                <Boxes size={16} className="text-blue-600" />
              </div>
            </div>
            {inventoryLoading ? (
              <div className="h-8 w-20 bg-muted rounded animate-pulse mt-1" />
            ) : inventoryUnavailable ? (
              <CardTitle className="text-lg text-muted-foreground font-normal">—</CardTitle>
            ) : (
              <CardTitle className="font-display text-2xl">
                {inventoryStats?.totalBatches?.toLocaleString("en-IN") ?? "—"}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent>
            <Link href="/admin/inventory" className="text-xs text-primary flex items-center gap-1">
              View <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>

        <Card className="border-violet-200 dark:border-violet-900">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Your Role</CardDescription>
              <div className="w-8 h-8 rounded-lg bg-violet-100 dark:bg-violet-950 flex items-center justify-center">
                <ShieldCheck size={16} className="text-violet-600" />
              </div>
            </div>
            <CardTitle className="text-base font-medium">
              <Badge className="bg-violet-600 text-white hover:bg-violet-600">Administrator</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <span className="text-xs text-muted-foreground">Full access</span>
          </CardContent>
        </Card>
      </div>

      {/* Low stock alert */}
      {inventoryStats?.lowStockCount !== undefined && inventoryStats.lowStockCount > 0 && (
        <Card className="border-amber-200 dark:border-amber-900">
          <CardContent className="py-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Badge variant="warning">Low stock</Badge>
              <span className="text-sm">
                {inventoryStats.lowStockCount} batch{inventoryStats.lowStockCount === 1 ? "" : "es"} below minimum threshold
              </span>
            </div>
            <Link href="/admin/inventory" className="text-xs text-primary flex items-center gap-1">
              Review <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Admin action cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Pill size={16} /> Medicine Catalog
            </CardTitle>
            <CardDescription>Create, edit, and delete medicines (admin full access)</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/admin/medicines" className="text-sm text-primary flex items-center gap-1">
              Open catalog <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Boxes size={16} /> Inventory
            </CardTitle>
            <CardDescription>Full inventory management including delete operations</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/admin/inventory" className="text-sm text-primary flex items-center gap-1">
              Open inventory <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>
      </div>

      {inventoryUnavailable && (
        <Card className="border-dashed">
          <CardContent className="py-8 flex flex-col items-center gap-3 text-center">
            <PackageOpen size={24} className="text-muted-foreground" />
            <p className="text-sm text-muted-foreground max-w-xs">
              Inventory API not reachable. Start the backend and refresh.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
