"use client";

import Link from "next/link";
import { Pill, Factory, Boxes, ShoppingCart, ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useMedicineCatalogStats, useInventoryStats } from "@/hooks/use-dashboard-stats";

function StatCard({
  icon: Icon,
  label,
  value,
  isLoading,
  isUnavailable,
  href,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  isLoading?: boolean;
  isUnavailable?: boolean;
  href?: string;
}) {
  const content = (
    <Card className="h-full transition-colors hover:border-primary/40">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardDescription>{label}</CardDescription>
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
            <Icon size={16} className="text-primary" />
          </div>
        </div>
        {isLoading ? (
          <div className="h-8 w-24 bg-muted rounded animate-pulse mt-1" />
        ) : isUnavailable ? (
          <CardTitle className="text-lg text-muted-foreground font-normal">Not connected</CardTitle>
        ) : (
          <CardTitle className="font-display text-2xl">{value}</CardTitle>
        )}
      </CardHeader>
      <CardContent>
        {isUnavailable ? (
          <p className="text-xs text-muted-foreground">No inventory API detected in this environment</p>
        ) : href ? (
          <span className="text-xs text-primary flex items-center gap-1">
            View details <ArrowRight size={12} />
          </span>
        ) : null}
      </CardContent>
    </Card>
  );

  return href && !isUnavailable ? <Link href={href}>{content}</Link> : content;
}

export default function DashboardPage() {
  const { data: catalogStats, isLoading: catalogLoading } = useMedicineCatalogStats();
  const { data: inventoryStats, isLoading: inventoryLoading, isError: inventoryUnavailable } = useInventoryStats();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Overview of your medicine catalog and distribution operations.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={Pill}
          label="Total Medicines"
          value={catalogStats ? catalogStats.totalMedicines.toLocaleString("en-IN") : "—"}
          isLoading={catalogLoading}
          href="/dashboard/medicines"
        />
        <StatCard
          icon={Factory}
          label="Manufacturers"
          value={catalogStats ? catalogStats.totalManufacturers.toLocaleString("en-IN") : "—"}
          isLoading={catalogLoading}
        />
        <StatCard
          icon={Boxes}
          label="Inventory Batches"
          value={inventoryStats ? inventoryStats.totalBatches.toLocaleString("en-IN") : "—"}
          isLoading={inventoryLoading}
          isUnavailable={inventoryUnavailable}
          href="/dashboard/inventory"
        />
        <StatCard icon={ShoppingCart} label="Orders" value="—" isUnavailable />
      </div>

      {inventoryStats?.lowStockCount !== undefined && inventoryStats.lowStockCount > 0 && (
        <Card className="border-amber-200 dark:border-amber-900">
          <CardContent className="py-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Badge variant="warning">Low stock</Badge>
              <span className="text-sm">
                {inventoryStats.lowStockCount} batch{inventoryStats.lowStockCount === 1 ? "" : "es"} below minimum threshold
              </span>
            </div>
            <Link href="/dashboard/inventory" className="text-xs text-primary flex items-center gap-1">
              Review <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Medicine catalog</CardTitle>
            <CardDescription>Search, filter, and manage the master catalog</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/dashboard/medicines" className="text-sm text-primary flex items-center gap-1">
              Open catalog <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Inventory</CardTitle>
            <CardDescription>Stock levels, batches, and movement history</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/dashboard/inventory" className="text-sm text-primary flex items-center gap-1">
              Open inventory <ArrowRight size={14} />
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
