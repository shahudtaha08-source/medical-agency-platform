"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/auth-store";

export default function RootPage() {
  const router = useRouter();
  const { user, token } = useAuthStore();

  useEffect(() => {
    if (!token || !user) {
      router.replace("/login");
      return;
    }
    switch (user.role) {
      case "ADMIN":
        router.replace("/admin/dashboard");
        break;
      case "STAFF":
        router.replace("/staff/dashboard");
        break;
      default:
        router.replace("/customer/dashboard");
    }
  }, [token, user, router]);

  return null;
}
