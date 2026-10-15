import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from "class-validator";

/**
 * PATCH /api/customer/billing-profile — the authenticated customer updates
 * their OWN billing information.
 *
 * STRUCTURAL VALIDATION ONLY. A structurally-valid GSTIN is stored as-is but
 * is NEVER treated as proof of registration or ownership — registry /
 * government verification belongs to a later phase (with the client present).
 *
 * OWNERSHIP: there is NO userId field in this DTO. The server derives the
 * user from the JWT in the controller; an attempted `userId` in the request
 * body is an unknown property → 400 under the global ValidationPipe
 * (whitelist + forbidNonWhitelisted).
 *
 * FIELD SEMANTICS:
 *   - `null` clears a field (back to UNKNOWN / not provided).
 *   - `undefined` / absent means "leave unchanged".
 *   - GSTIN / business details are OPTIONAL — not assumed mandatory, no B2B
 *     assumption is made.
 */
export class UpdateCustomerBillingProfileDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly fullName?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly businessName?: string | null;

  /**
   * GSTIN structural format only: 15 chars = 2-digit state code + 5-letter
   * PAN + 4 digits + entity code + check digit + "Z" + checksum.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
  readonly gstin?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly addressLine1?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly addressLine2?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(100)
  readonly city?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(100)
  readonly state?: string | null;

  /** State code — 2 characters (e.g. "27" for Maharashtra or "MH"). */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9]{2}$/)
  readonly stateCode?: string | null;

  /** Indian pincode format: 6 digits, first digit 1-9. */
  @IsOptional()
  @IsString()
  @Matches(/^[1-9][0-9]{5}$/)
  readonly pincode?: string | null;

  /** Reasonable phone format: 10–15 digits, optional leading "+". */
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9]{10,15}$/)
  readonly phone?: string | null;

  @IsOptional()
  @IsEmail()
  readonly email?: string | null;
}