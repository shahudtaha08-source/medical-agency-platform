/**
 * Types shared between `frontend` and `backend` so response/request shapes
 * never drift out of sync. Domain types (User, Medicine, Order, ...) get
 * added here as each business module is implemented — kept minimal now.
 */

export interface ApiSuccessResponse<T> {
  data: T;
}

export interface ApiErrorResponse {
  statusCode: number;
  message: string | string[];
  path: string;
  timestamp: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface HealthCheckResponse {
  status: "ok" | "error";
  service: string;
  timestamp: string;
  database: "connected" | "unreachable";
}
