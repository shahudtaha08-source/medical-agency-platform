import axios from "axios";

export const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

/**
 * Request interceptor — attach the JWT from localStorage (auth store)
 * to every outgoing request as a Bearer token.
 *
 * We read directly from localStorage here instead of calling the Zustand
 * store to keep this module free of React and usable in server-side
 * contexts (Next.js RSC / edge middleware).
 */
apiClient.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem("auth");
      if (raw) {
        const stored = JSON.parse(raw) as { state?: { token?: string } };
        const token = stored?.state?.token;
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch {
      // malformed storage — ignore, the request goes out without auth header
    }
  }
  return config;
});

/**
 * Response interceptor — on 401 clear auth and redirect to login so stale
 * tokens don't leave users stuck on a white screen.
 */
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (typeof window !== "undefined" && error?.response?.status === 401) {
      try {
        localStorage.removeItem("auth");
      } catch {
        // ignore
      }
      // Use window.location so this works outside React component context
      if (!window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  },
);
