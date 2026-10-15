"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Boxes, Pill, Building2, Store, ShoppingCart, PanelLeftClose, PanelLeft, ShieldCheck, FileUp, Settings, FileText, ScrollText, Wallet, ReceiptIndianRupee, ScanSearch, IndianRupee } from "lucide-react";
import { useUIStore } from "@/store/ui-store";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/user-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/orders", label: "Orders", icon: ShoppingCart },
  { href: "/admin/inventory", label: "Inventory", icon: Boxes },
  { href: "/admin/medicines", label: "Medicines", icon: Pill },
  { href: "/admin/shop-catalog", label: "Shop Catalog", icon: Store },
  { href: "/admin/catalog-import", label: "Catalog Import", icon: FileUp },
  { href: "/admin/suppliers", label: "Suppliers", icon: Building2 },
  { href: "/admin/stock-receipts", label: "Supplier Bills", icon: ReceiptIndianRupee },
  { href: "/admin/traceability", label: "Traceability", icon: ScanSearch },
  { href: "/admin/offline-sales", label: "Counter Sales", icon: IndianRupee },
  { href: "/admin/invoices", label: "Invoices", icon: FileText },
  { href: "/admin/credit-notes", label: "Credit Notes", icon: ScrollText },
  { href: "/admin/payments", label: "Payments", icon: Wallet },
  { href: "/admin/settings/business-profile", label: "Business Profile", icon: Settings },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { sidebarCollapsed, toggleSidebar } = useUIStore();
  const pathname = usePathname();

  return (
    <div className="min-h-screen flex bg-muted/20">
      {/* Sidebar */}
      <aside
        className={cn(
          "shrink-0 border-r bg-card transition-all duration-200 hidden md:flex flex-col",
          sidebarCollapsed ? "w-16" : "w-64",
        )}
      >
        <div className="h-16 flex items-center gap-2.5 px-4 border-b">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center shrink-0">
            <ShieldCheck size={16} className="text-primary-foreground" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="font-display font-semibold text-sm leading-tight truncate">Shree Mayur Medical</div>
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate font-medium">Admin Portal</div>
            </div>
          )}
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href || (item.href !== "/admin/dashboard" && pathname?.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                <Icon size={16} className="shrink-0" />
                {!sidebarCollapsed && item.label}
              </Link>
            );
          })}
        </nav>
        {!sidebarCollapsed && (
          <div className="p-3 border-t text-[11px] text-muted-foreground">
            Shree Mayur Medical
          </div>
        )}
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 border-b bg-card flex items-center justify-between px-4 gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Button variant="ghost" size="icon" onClick={toggleSidebar} className="shrink-0 hidden md:flex">
              {sidebarCollapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
            </Button>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main className="flex-1 p-6 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
