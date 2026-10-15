import { IsEmpty, IsOptional } from "class-validator";

/**
 * The payment-intent contract carries NO client-supplied data.
 *
 * Amount, subtotal, status, provider, gateway ids — none are accepted from
 * the request. Every value written by the server is derived from the
 * authoritative Order.subtotal and the Payment domain state; the client can
 * only say "create an intent".
 *
 * This DTO declares exactly ONE guarded property, `_guard`, which is NEVER
 * read by the service. Its only purpose is to keep class-validator metadata
 * present (an entirely empty class makes validate() return an
 * "unknown value" error, which the global ValidationPipe would turn into a
 * spurious 400 even for a valid empty body). Under the global pipe's
 * `whitelist + forbidNonWhitelisted`:
 *   - `{}` or no body             → valid   (201 — intent created/returned)
 *   - any unknown field (amount,  → 400    (unknown property is forbidden;
 *     subtotal, status, provider,            nothing client-side can reach
 *     paymentStatus, ...)                     the payment write)
 */
export class InitiatePaymentDto {
  @IsOptional()
  @IsEmpty()
  protected readonly _guard?: unknown;
}