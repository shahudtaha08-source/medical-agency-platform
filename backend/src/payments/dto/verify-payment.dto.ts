import { IsNotEmpty, IsString, MaxLength } from "class-validator";

/**
 * POST /api/orders/:id/payment/verify — checkout response verification.
 *
 * These three fields are exactly what Razorpay Checkout returns in its
 * callback for a successful authorisation: razorpay_payment_id,
 * razorpay_order_id and razorpay_signature. The server derives the amount
 * and status itself — this DTO contains NO amount, NO status, and NO
 * provider field. Anything else a client sends is an unknown property and
 * is rejected 400 by the global whitelist+forbidNonWhitelisted pipe.
 */
export class VerifyPaymentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  readonly razorpayOrderId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  readonly razorpayPaymentId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  readonly razorpaySignature: string;
}