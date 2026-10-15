/**
 * Shared pagination envelope for the Phase 5.11 financial registers
 * (invoices, credit notes, payments). The backend returns `{ data, meta }` for
 * every register, mirroring the OrdersResponse convention (`data` + `meta`
 * with page / pageSize / total / totalPages).
 */

export interface RegisterMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Pagination + date-range fields common to every register query. */
export interface RegisterQueryBase {
  page?: number;
  pageSize?: number;
  fromDate?: string;
  toDate?: string;
}