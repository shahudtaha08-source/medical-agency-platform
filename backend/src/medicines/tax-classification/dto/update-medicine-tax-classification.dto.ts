import { IsEnum, IsNumber, IsOptional, IsString, Matches, Max, Min } from "class-validator";
import { TaxabilityStatus } from "@prisma/client";

/**
 * PATCH /api/medicines/:id/tax-classification — STAFF/ADMIN update the
 * classification of a MASTER medicine.
 *
 * FIELD SEMANTICS:
 *   - `null` clears a field back to UNKNOWN (hsnCode / gstRate / cessRate).
 *   - `undefined` / absent means "leave unchanged".
 *   - taxability is an enum and always has a value (default PENDING); set it
 *     explicitly to "PENDING" to return a decision to undecided.
 *
 * HSN VALIDATION IS STRUCTURAL ONLY (4/6/8 digits). The API never checks a
 * government HSN master, never auto-generates an HSN, and never derives one
 * from the medicine name.
 *
 * GST RATE VALIDATION IS STRUCTURAL ONLY (0–100, ≤2 decimals) — the system
 * NEVER decides the "correct" rate; authoritative rates come from the
 * client/CA source. This DTO deliberately contains NO business rule such as
 * "all medicines = 5%" or "= 18%".
 *
 * OWNERSHIP: there is NO medicineId field here. The medicine is addressed by
 * the route :id, and `medicineId`, `sellingPrice`, inventory, payment, and
 * order fields are all unknown keys → 400 under the global ValidationPipe.
 */
export class UpdateMedicineTaxClassificationDto {
  @IsOptional()
  @IsString()
  @Matches(/^(?:\d{4}|\d{6}|\d{8})$/)
  readonly hsnCode?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  readonly gstRate?: number | null;

  @IsOptional()
  @IsEnum(TaxabilityStatus)
  readonly taxability?: TaxabilityStatus;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  readonly cessRate?: number | null;
}