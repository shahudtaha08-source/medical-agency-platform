"use client";

import { User, Mail, Phone, Shield } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuthStore } from "@/store/auth-store";
import { CustomerBillingProfileSettings } from "@/components/customer-billing-profile/customer-billing-profile-settings";

export default function CustomerProfilePage() {
  const { user } = useAuthStore();

  if (!user) {
    return (
      <div className="flex items-center justify-center h-40">
        <p className="text-muted-foreground text-sm">Loading profile…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-lg">
      <div>
        <h1 className="font-display text-2xl font-semibold">My Profile</h1>
        <p className="text-sm text-muted-foreground mt-1">Your account information.</p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
              <User size={20} className="text-primary" />
            </div>
            <div>
              <CardTitle>{user.fullName}</CardTitle>
              <CardDescription>Customer account</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3 text-sm">
            <Mail size={16} className="text-muted-foreground shrink-0" />
            <div>
              <p className="text-xs text-muted-foreground">Email</p>
              <p className="font-medium">{user.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <Phone size={16} className="text-muted-foreground shrink-0" />
            <div>
              <p className="text-xs text-muted-foreground">Phone</p>
              <p className="font-medium">{user.phone ?? <span className="text-muted-foreground italic">Not provided</span>}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <Shield size={16} className="text-muted-foreground shrink-0" />
            <div>
              <p className="text-xs text-muted-foreground">Account type</p>
              <Badge variant="default" className="mt-0.5">Customer</Badge>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <div className={`w-2 h-2 rounded-full ${user.isActive ? "bg-emerald-500" : "bg-red-500"}`} />
            <div>
              <p className="text-xs text-muted-foreground">Status</p>
              <p className="font-medium">{user.isActive ? "Active" : "Inactive"}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="border-t pt-6">
        <CustomerBillingProfileSettings />
      </div>
    </div>
  );
}
