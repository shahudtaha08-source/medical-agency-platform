"use client";

import Link from "next/link";
import { Pill, ArrowRight, User, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth-store";

export default function CustomerDashboardPage() {
  const { user } = useAuthStore();

  const firstName = user?.fullName?.split(" ")[0] ?? null;

  return (
    <div className="space-y-8 max-w-3xl">
      {/* Welcome */}
      <div>
        <h1 className="font-display text-2xl font-semibold">
          {firstName ? `Welcome, ${firstName}` : "Welcome"}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Search the medicine catalog, view product details, and manage your account.
        </p>
      </div>

      {/* Primary action — prominent CTA */}
      <Card className="border-primary/20 bg-primary/5 dark:bg-primary/10">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <Pill size={20} className="text-primary" />
            </div>
            <div>
              <CardTitle className="text-base">Medicine Catalog</CardTitle>
              <CardDescription>
                Search by name, active ingredient, or manufacturer
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Browse a comprehensive catalog of medicines. Filter by pack form, manufacturer,
            or composition. Click any medicine to view full details, alternatives with the same
            active ingredient, or variants from the same manufacturer.
          </p>
          <Button asChild size="sm" className="gap-1.5">
            <Link href="/customer/medicines">
              <Search size={14} />
              Browse medicines
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* Secondary actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="hover:border-primary/30 transition-colors">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                <Search size={15} className="text-muted-foreground" />
              </div>
              <CardTitle className="text-sm font-semibold">Find Alternatives</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-xs text-muted-foreground mb-3">
              Open any medicine in the catalog to see alternatives with the same active
              ingredient from different manufacturers.
            </p>
            <Link
              href="/customer/medicines"
              className="text-xs text-primary flex items-center gap-1 hover:underline"
            >
              Go to catalog <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>

        <Card className="hover:border-primary/30 transition-colors">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                <User size={15} className="text-muted-foreground" />
              </div>
              <CardTitle className="text-sm font-semibold">My Profile</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-xs text-muted-foreground mb-3">
              View and manage your account details —{" "}
              {user?.email ?? "your email and contact information"}.
            </p>
            <Link
              href="/customer/profile"
              className="text-xs text-primary flex items-center gap-1 hover:underline"
            >
              View profile <ArrowRight size={12} />
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* How to use hint — only shown on first visit feel */}
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground space-y-1">
        <p className="font-medium text-foreground text-sm">How to use this portal</p>
        <ul className="list-disc list-inside space-y-0.5 text-xs">
          <li>Use <strong>Medicine Catalog</strong> to search by name or active ingredient.</li>
          <li>Click a medicine row to open its full details in a side panel.</li>
          <li>From the detail panel, browse <em>Alternatives</em> or <em>Variants</em>.</li>
          <li>Use <strong>My Profile</strong> to review your account information.</li>
        </ul>
      </div>
    </div>
  );
}
