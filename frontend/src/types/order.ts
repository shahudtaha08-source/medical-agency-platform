export type OrderStatus = "PENDING" | "CONFIRMED" | "PROCESSING" | "SHIPPED" | "DELIVERED" | "CANCELLED";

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

export interface OrdersResponse {
  data: Order[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}