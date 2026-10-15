import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { GSTRegistrationStatus, InvoicePrintFormat, PricingTaxMode } from "@prisma/client";

/**
 * PATCH /api/business-profile — seller/shop configuration update.
 *
 * STRUCTURAL VALIDATION ONLY. A structurally-valid GSTIN/PAN is stored as-is
 * but is NEVER treated as proof that the value belongs to the client or that
 * the client is registered — ownership/registration is verified in a later
 * phase (with the client present and CA confirmation), never here.
 *
 * PENDING SEMANTICS:
 *   - `null` clears a field (the value returns to UNKNOWN).
 *   - `undefined` / absent means "leave unchanged".
 *   - b2bEnabled / eInvoicingEnabled are nullable booleans — `false` is a
 *     real business decision and is only accepted when a staff/admin
 *     explicitly sends it; nothing invents `false` (or `true`) for them.
 *
 * Under the global ValidationPipe (whitelist + forbidNonWhitelisted) any
 * field not declared here is an unknown property → 400.
 */
export class UpdateBusinessProfileDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly legalName?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  readonly tradeName?: string | null;

  /**
   * GSTIN structural format only: 15 chars = 2-digit state code + 5-letter
   * PAN + 4 digits + entity code + check digit + "Z" + checksum.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
  readonly gstin?: string | null;

  /** PAN structural format only: 10 chars = 5 letters + 4 digits + 1 letter. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/)
  readonly pan?: string | null;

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

  /**
   * State code — basic structural validation only. Accepts either the 2-digit
   * GST numeric code (e.g. "27" = Maharashtra) or a 2-letter code (e.g. "MH").
   */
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

  @IsOptional()
  @IsEnum(GSTRegistrationStatus)
  readonly gstRegistrationStatus?: GSTRegistrationStatus;

  @IsOptional()
  @IsEnum(PricingTaxMode)
  readonly pricingTaxMode?: PricingTaxMode;

  /** Tri-state: null = undecided, false = real B2C-only decision, true = B2B enabled. */
  @IsOptional()
  @IsBoolean()
  readonly b2bEnabled?: boolean | null;

  /** Tri-state: null = undecided, true = e-invoicing enabled, false = not enabled. */
  @IsOptional()
  @IsBoolean()
  readonly eInvoicingEnabled?: boolean | null;

  /**
   * Default print format for bills/invoices — a DISPLAY preference only. It
   * never changes a frozen invoice or any stored amount. A4 / THERMAL_80 (80mm
   * receipt roll) / DOT_MATRIX (continuous stationery). Not nullable: the
   * column has an A4 default, so "unset" is expressed by omitting the field.
   */
  @IsOptional()
  @IsEnum(InvoicePrintFormat)
  readonly invoicePrintFormat?: InvoicePrintFormat;
}