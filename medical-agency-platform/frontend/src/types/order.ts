export type OrderStatus = "PENDING" | "CONFIRMED" | "PROCESSING" | "READY" | "COMPLETED" | "CANCELLED";

/** Immutable order response returned by the customer order endpoints. */
export interface Order {
  orderId: number;
  status: OrderStatus;
  subtotal: string;
  createdAt: string;
  items: OrderItem[];
}

export interface OrderItem {
  orderItemId: number;
  shopMedicineId: number;
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

/** Safe customer identity returned on STAFF/ADMIN order responses. */
export interface OrderCustomer {
  id: number;
  email: string;
  fullName: string;
  phone: string | null;
}

/** STAFF/ADMIN order response — customer order shape plus customer identity. */
export interface StaffOrder extends Order {
  customer: OrderCustomer;
}

export interface OrdersResponse<T = Order> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}