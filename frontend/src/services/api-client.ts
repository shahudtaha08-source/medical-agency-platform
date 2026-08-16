import axios from "axios";

export const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api",
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

// Auth token attachment / refresh-on-401 interceptor lands here once the
// Auth module exists on the backend. Left intentionally unimplemented.
