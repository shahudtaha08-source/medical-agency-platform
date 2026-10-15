import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { PaymentsService } from "./payments.service";
import { InitiatePaymentDto } from "./dto/initiate-payment.dto";
import { VerifyPaymentDto } from "./dto/verify-payment.dto";
import { RefundPaymentDto } from "./dto/refund-payment.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Payments API — Razorpay payment gateway (Phase 4.2) over the Phase 4.1
 * payment-intent foundation.
 *
 * Routes (nested under orders, the resource a payment belongs to):
 *   GET   /api/orders/:id/payment          → CUSTOMER (own) | STAFF | ADMIN
 *   POST  /api/orders/:id/payment          → CUSTOMER only (own order)
 *   POST  /api/orders/:id/payment/verify   → CUSTOMER only (own order)
 *   POST  /api/payments/webhook/razorpay   → signature-authenticated webhook
 *                                            (see razorpay-webhook.controller)
 *   Unauthenticated → 401
 *
 * Client-writable payment data stays EMPTY by contract: amount, subtotal,
 * status, provider are never accepted. The checkout & verify flows only ever
 * return server-derived data (key_id + Razorpay order id + paise amount). No
 * secret ever leaves the backend.
 */
@ApiTags("payments")
@Controller("orders")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  /**
   * GET /api/orders/:id/payment — read the order's payment record.
   *
   * CUSTOMER: ownership-enforced; another customer's order (or a nonexistent
   * one) is the same 404, and an order with no payment yet is also 404.
   * STAFF/ADMIN: any existing order's payment.
   */
  @Get(":id/payment")
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Get an order's payment record",
    description:
      "Returns the single payment record for an order, or 404 if none exists (customer: own order only, " +
      "no existence leak). Real data only — nothing is ever fabricated.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The order's payment record" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Insufficient role" })
  @ApiResponse({ status: 404, description: "Order not found, foreign order, or no payment yet" })
  findPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
  ) {
    return this.paymentsService.findForOrder(id, user);
  }

  /**
   * POST /api/orders/:id/payment — create (or idempotently return) the single
   * PENDING payment intent for the authenticated customer's own order.
   *
   * The handler declares an EMPTY-CONTRACT body DTO (InitiatePaymentDto): no
   * amount, subtotal, status, or provider is accepted from the client. Under
   * the global ValidationPipe (whitelist + forbidNonWhitelisted) an empty body
   * passes and ANY client field — amount, status, an attempt to set the
   * payment to SUCCEEDED/COMPLETED — is an unknown property → 400 before the
   * handler runs. The write is built from server values only; the amount
   * comes from Order.subtotal.
   * Rejected (409) for CANCELLED, COMPLETED, and past-PENDING active orders.
   */
  @Post(":id/payment")
  @HttpCode(201)
  @Roles(Role.CUSTOMER)
  @ApiOperation({
    summary: "Initiate the payment intent for an order — CUSTOMER only",
    description:
      "Creates the single PENDING payment record for the customer's own order. The amount is derived " +
      "server-side from the order's authoritative subtotal — no amount, subtotal, status, or provider is " +
      "accepted from the client; the POST body is an empty contract, so any client-supplied field is an " +
      "unknown property → 400 (forbidNonWhitelisted). Idempotent: re-calling returns the same single record. " +
      "An order must be PENDING to initiate payment; CANCELLED, COMPLETED, and already-fulfilled orders are " +
      "rejected (409). This creates an intent only — it never pretends a provider payment occurred.",
  })
  @ApiResponse({ status: 201, description: "Payment intent created (or already existing)" })
  @ApiResponse({ status: 400, description: "Any client-supplied field (amount, status, provider, …) — the body is an empty contract" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER may initiate payment" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer)" })
  @ApiResponse({ status: 409, description: "Order cancelled, completed, or past PENDING" })
  initiate(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
    @Body() _dto: InitiatePaymentDto,
  ) {
    return this.paymentsService.initiate(id, user);
  }

  /**
   * POST /api/orders/:id/payment/verify — verify the Razorpay Checkout
   * callback server-side (STEP 8).
   *
   * CUSTOMER only, against their own order. The three checkout fields
   * (order_id, payment_id, signature) are cryptographically verified with
   * the key secret in constant time; only then is the payment marked
   * SUCCEEDED and the real Razorpay payment id stored. Nothing is mutated
   * on a failed verification (400) — never a fabricated success.
   */
  @Post(":id/payment/verify")
  @Roles(Role.CUSTOMER)
  @ApiOperation({
    summary: "Verify a Razorpay payment signature and mark the payment SUCCEEDED",
    description:
      "Accepts the three fields returned by Razorpay Checkout (razorpay_order_id, razorpay_payment_id, " +
      "razorpay_signature) and verifies the HMAC-SHA256 signature server-side in constant time with the " +
      "key secret. No amount or status is accepted from the client. Only after a valid signature for THIS " +
      "payment's Razorpay order is the payment marked SUCCEEDED (idempotent). On any verification failure: " +
      "400, no mutation. Never fabricates success.",
  })
  @ApiResponse({ status: 200, description: "Payment verified — SUCCEEDED (or the same already-verified record)" })
  @ApiResponse({ status: 400, description: "Signature invalid or malformed body" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only CUSTOMER may verify a payment" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer), or no payment yet" })
  @ApiResponse({ status: 409, description: "Payment already succeeded for a different payment, refunded, or cancelled" })
  verifyPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.paymentsService.verify(id, user, dto);
  }

  /**
   * POST /api/orders/:id/payment/refund — FULL refund of an order's payment
   * (Phase 4.3). STAFF/ADMIN only — a customer must never trigger a refund.
   *
   * The body is an EMPTY contract (RefundPaymentDto): amount, status, provider,
   * notes — nothing is accepted from the client. The refund is always 100% of
   * the historical Payment.amount, derived server-side and converted to paise;
   * the money is returned through the existing Razorpay gateway and the
   * payment is marked REFUNDED ONLY after the provider confirms it. A payment
   * that is PENDING/PROCESSING/FAILED/CANCELLED is rejected (409), a MANUAL
   * payment is rejected as unsupported (400), a nonexistent/no-payment order is
   * 404, and an already-REFUNDED payment returns the same record (idempotent).
   */
  @Post(":id/payment/refund")
  @HttpCode(200)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Full-refund an order's payment — STAFF/ADMIN only",
    description:
      "Refunds 100% of the authoritative Payment.amount through the Razorpay gateway. The request body is " +
      "an empty contract — no amount, status, or provider is accepted from the client (any client field is " +
      "an unknown property → 400). Only a SUCCEEDED Razorpay payment with a real provider payment id can be " +
      "refunded; PENDING/PROCESSING/FAILED/CANCELLED are 409, a MANUAL (unsupported) payment is 400, and an " +
      "already-REFUNDED payment is an idempotent 200. The payment is marked REFUNDED only after the provider " +
      "confirms the refund — never on request. Refunds never touch inventory or order status.",
  })
  @ApiParam({ name: "id", type: Number, description: "Order id" })
  @ApiResponse({ status: 200, description: "The payment is fully refunded (or was already REFUNDED — idempotent)" })
  @ApiResponse({ status: 400, description: "Refund unsupported for this payment (MANUAL) or any client-supplied field" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF / ADMIN may refund" })
  @ApiResponse({ status: 404, description: "Order not found, or no payment for this order" })
  @ApiResponse({ status: 409, description: "Payment not SUCCEEDED, or has no provider payment id" })
  refundPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
    @Body() _dto: RefundPaymentDto,
  ) {
    return this.paymentsService.refund(id, user);
  }
}