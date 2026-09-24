import { IsEmpty, IsOptional } from "class-validator";

/**
 * The credit-note create contract carries NO client-supplied data (Phase 5.9).
 *
 * A credit note documents the order's FULL refund and the REVERSAL of the
 * order's already-issued invoice. Every value (amount, tax reversal, GST rate,
 * HSN, seller/buyer identity, invoice number) is derived server-side from the
 * authoritative Payment (REFUNDED + complete Phase 5.8 refund metadata) and
 * the frozen Invoice — nothing is accepted from a request.
 *
 * The body is therefore an empty contract, exactly like InitiatePaymentDto and
 * RefundPaymentDto: `_guard` exists only to keep class-validator metadata
 * present so a valid empty body does not trip the global ValidationPipe.
 *
 * Under the global pipe's `whitelist + forbidNonWhitelisted`:
 *   - `{}` or no body → valid (a credit note is created)
 *   - any unknown field (amount, refundAmount, tax, gstRate, invoiceNumber,
 *     seller, buyer, ...) → 400 — nothing a client writes can influence a
 *     credit note.
 */
export class CreateCreditNoteDto {
  @IsOptional()
  @IsEmpty()
  protected readonly _guard?: unknown;
}