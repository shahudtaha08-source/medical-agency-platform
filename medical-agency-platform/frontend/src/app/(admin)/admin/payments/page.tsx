import { PaymentRegister } from "@/components/payments/payment-register";

export default function AdminPaymentsPage() {
  return <PaymentRegister basePath="/admin/orders" />;
}