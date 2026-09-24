import { IsEmpty, IsOptional } from "class-validator";

/**
 * The full-refund contract carries NO client-supplied data (Phase 4.3).
 *
 * A refund is always FULL (100% of the authoritative Payment.amount) and the
 * amount is derived server-side from the Payment record — never accepted from
 * a request. The body is therefore an empty contract, exactly like
 * InitiatePaymentDto: `_guard` exists only to keep class-validator metadata
 * present so a valid empty body does not trip the global ValidationPipe.
 *
 * Under the global pipe's `whitelist + forbidNonWhitelisted`:
 *   - `{}` or no body → valid (the refund is processed)
 *   - any unknown field (amount, refundAmount, status, provider, notes, ...)
 *     → 400 — nothing a client writes can influence the refund.
 */
export class RefundPaymentDto {
  @IsOptional()
  @IsEmpty()
  protected readonly _guard?: unknown;
}