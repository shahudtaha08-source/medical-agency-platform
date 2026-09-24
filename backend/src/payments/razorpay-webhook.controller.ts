import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { PaymentsService } from "./payments.service";

/**
 * Razorpay webhook endpoint — POST /api/payments/webhook/razorpay.
 *
 * DELIBERATELY NOT JWT-AUTHENTICATED: Razorpay does not hold our customer
 * tokens. Authenticity is established solely by the webhook signature over
 * the RAW body (HMAC-SHA256 with RAZORPAY_WEBHOOK_SECRET — constant-time),
 * enforced inside PaymentsService.handleWebhook BEFORE any data is touched.
 *
 * The RAW body must be the exact bytes Razorpay signed. `rawBody: true` in
 * main.ts keeps the original Buffer on the request; we never re-serialize
 * the parsed JSON for verification.
 *
 * Responses: 200 ack (handled or intentionally ignored — never retried into
 * a loop), 400 malformed body, 401 bad signature (Razorpay retries).
 */
@ApiTags("payments")
@Controller("payments")
export class RazorpayWebhookController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post("webhook/razorpay")
  @HttpCode(200)
  handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-razorpay-signature") signature: string | undefined,
  ) {
    return this.paymentsService.handleWebhook(req.rawBody, signature);
  }
}