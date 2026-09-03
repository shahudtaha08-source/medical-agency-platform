"use client";

import { useEffect } from "react";
import { ThemeProvider } from "./theme-provider";
import { QueryProvider } from "./query-provider";
import { useAuthStore } from "@/store/auth-store";
import { writeAuthCookies, clearAuthCookies } from "@/lib/auth-cookies";

/**
 * Syncs the Zustand auth store (localStorage) → cookies on mount.
 * This ensures that if the user has a persisted session (localStorage
 * contains auth state from a previous login), the middleware cookies
 * are also populated so protected routes work correctly after page reload.
 */
function AuthCookieSync() {
  const { token, user } = useAuthStore();

  useEffect(() => {
    if (token && user) {
      writeAuthCookies(token, user.role);
    } else {
      clearAuthCookies();
    }
  }, [token, user]);

  return null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
      <QueryProvider>
        <AuthCookieSync />
        {children}
      </QueryProvider>
    </ThemeProvider>
  );
}
