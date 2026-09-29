import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";
import { EXPIRY_WARNING_DAYS } from "../traceability-rules";

/**
 * Query contract for the ADMIN-only traceability list.
 *
 * `pageSize` is CAPPED at 200. This screen is explicitly designed for a
 * database that will hold millions of bills and movements, so an uncapped
 * page size would be the one thing that could still drag the whole history
 * into memory. The cap is enforced server-side so a hand-written request cannot
 * bypass it.
 */
export const MAX_TRACEABILITY_PAGE_SIZE = 200;

export class QueryTraceabilityDto {
  @ApiPropertyOptional({ description: "Page number (1-based)", example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: `Items per page (max ${MAX_TRACEABILITY_PAGE_SIZE})`,
    example: 25,
    default: 25,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TRACEABILITY_PAGE_SIZE)
  pageSize?: number = 25;

  @ApiPropertyOptional({ description: "Free-text search across medicine, supplier, invoice and batch", example: "Dolo" })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "Filter by supplier id", example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  supplierId?: number;

  @ApiPropertyOptional({ description: "Filter by master medicine id", example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  medicineId?: number;

  @ApiPropertyOptional({ description: "Filter by supplier GSTIN", example: "29AAABC1234M1Z5" })
  @IsOptional()
  @IsString()
  supplierGstin?: string;

  @ApiPropertyOptional({ description: "Filter by batch number (partial, case-insensitive)", example: "ABC123" })
  @IsOptional()
  @IsString()
  batchNumber?: string;

  @ApiPropertyOptional({ description: "Filter by supplier invoice number (partial)", example: "INV-1025" })
  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @ApiPropertyOptional({ description: "Only batches received on/after this date (ISO 8601)", example: "2026-09-01" })
  @IsOptional()
  @IsISO8601()
  receivedFrom?: string;

  @ApiPropertyOptional({ description: "Only batches received on/before this date (ISO 8601)", example: "2026-09-30" })
  @IsOptional()
  @IsISO8601()
  receivedTo?: string;

  @ApiPropertyOptional({
    description: "Stock status filter",
    enum: ["IN_STOCK", "LOW_STOCK", "SOLD_OUT", "EXPIRED", "EXPIRING_SOON"],
  })
  @IsOptional()
  @IsIn(["IN_STOCK", "LOW_STOCK", "SOLD_OUT", "EXPIRED", "EXPIRING_SOON"])
  status?: "IN_STOCK" | "LOW_STOCK" | "SOLD_OUT" | "EXPIRED" | "EXPIRING_SOON";

  @ApiPropertyOptional({
    description: `Only batches expiring within N days. Defaults to the shared ${EXPIRY_WARNING_DAYS}-day boundary.`,
    example: EXPIRY_WARNING_DAYS,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  expiringWithinDays?: number;
}
