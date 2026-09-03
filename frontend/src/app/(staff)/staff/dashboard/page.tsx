"use client";

import Link from "next/link";
import { Boxes, Pill, ArrowRight, PackageOpen } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuthStore } from "@/store/auth-store";
import { useMedicineCatalogStats, useInventoryStats } from "@/hooks/use-dashboard-stats";

export default function StaffDashboardPage() {
  const { user } = useAuthStore();
  const { data: catalogStats, isLoading: catalogLoading } = useMedicineCatalogStats();
  const { data: inventoryStats, isLoading: inventoryLoading, isError: inventoryUnavailable } = useInventoryStats();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">
          Staff Dashboard{user?.fullName ? ` — ${user.fullName.split(" ")[0]}` : ""}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage inventory, stock levels, and the medicine catalog.
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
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
            <Link href="/staff/medicines" className="text-xs text-primary flex items-center gap-1">
              Manage catalog <ArrowRight size={12} />
            </Link>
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
            <Link href="/staff/inventory" className="text-xs text-primary flex items-center gap-1">
              View inventory <ArrowRight size={12} />
            </Link>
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
            <Link href="/staff/inventory" className="text-xs text-primary flex items-center gap-1">
              Review <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Quick links */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Boxes size={16} /> Inventory Management
            </CardTitle>
            <CardDescription>Batch-level stock tracking with movement history</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              View all inventory batches, check expiry dates, and manage stock levels.
            </p>
            <Link href="/staff/inventory" className="text-sm text-primary flex items-center gap-1">
              Open inventory <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Pill size={16} /> Medicine Catalog
            </CardTitle>
            <CardDescription>View and manage medicines (add / edit)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Browse the full catalog, add new medicines, or update existing entries.
            </p>
            <Link href="/staff/medicines" className="text-sm text-primary flex items-center gap-1">
              Open catalog <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>
      </div>

      {inventoryUnavailable && (
        <Card className="border-dashed">
          <CardContent className="py-8 flex flex-col items-center gap-3 text-center">
            <PackageOpen size={24} className="text-muted-foreground" />
            <p className="text-sm text-muted-foreground max-w-xs">
              Inventory API not reachable. Start the backend and refresh to see inventory statistics.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
