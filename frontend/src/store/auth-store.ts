import { create } from "zustand";
import { persist } from "zustand/middleware";
import { writeAuthCookies, clearAuthCookies } from "@/lib/auth-cookies";
import type { Role } from "@/lib/auth-identity";

export type { Role } from "@/lib/auth-identity";

export interface AuthUser {
  id: number;
  email: string;
  role: Role;
  fullName: string;
  phone: string | null;
  isActive: boolean;
}

interface AuthState {
  token: string | null;
  user: AuthUser | null;
  setAuth: (token: string, user: AuthUser) => void;
  clearAuth: () => void;
  isAuthenticated: () => boolean;
}

/**
 * Auth store — token + user persisted to localStorage so a page refresh
 * does not force re-login. The token is attached to every API request
 * via the axios interceptor in api-client.ts.
 *
 * This store is the SINGLE OWNER of the auth cookie lifecycle. `setAuth`
 * writes the middleware cookies and `clearAuth` clears them, so the
 * persisted store and the cookies can never drift apart — the root cause of
 * the "wrong portal" bug where middleware still trusted a stale cookie after
 * the app had signed the user out.
 *
 * SECURITY: this is UX persistence only. Every request is still validated
 * server-side via JWT. If the token expires or the user is deactivated,
 * the backend returns 401 and the interceptor clears the session.
 */
export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      setAuth: (token, user) => {
        set({ token, user });
        writeAuthCookies(token, user.role);
      },
      clearAuth: () => {
        set({ token: null, user: null });
        clearAuthCookies();
      },
      isAuthenticated: () => get().token !== null && get().user !== null,
    }),
    {
      name: "auth",
      // Only persist token + user, not the function references
      partialize: (state) => ({ token: state.token, user: state.user }),
    },
  ),
);
