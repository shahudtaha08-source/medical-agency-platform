// Domain types (User, Medicine, Order, ...) land here as each business
// module is implemented. Kept empty deliberately for now — re-export
// shared cross-app types from @medical-agency/shared where applicable.

export interface ApiError {
  statusCode: number;
  message: string | string[];
  path: string;
  timestamp: string;
}
