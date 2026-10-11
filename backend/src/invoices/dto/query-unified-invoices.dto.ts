import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";

/**
 * Query params for GET /api/invoices/unified — the STAFF/ADMIN combined
 * document register (Phase 1.2).
 *
 * Every filter maps to a Prisma `where` over STORED columns of the three
 * immutable source tables (online invoices, counter sales, supplier bills);
 * no allowed field can probe live profiles or credentials. `source` selects a
 * single ledger, or all three when omitted.
 */
export const UNIFIED_REGISTER_SOURCES = ["ONLINE", "OFFLINE", "PURCHASE"] as const;
export type UnifiedRegisterSource = (typeof UNIFIED_REGISTER_SOURCES)[number];

export class QueryUnifiedInvoicesDto {
  @ApiPropertyOptional({ description: "Page number, 1-indexed", default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ description: "Rows per page across all sources (max 100)", default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  @ApiPropertyOptional({
    enum: UNIFIED_REGISTER_SOURCES,
    description: "One ledger, or every ledger when omitted",
  })
  @IsOptional()
  @IsIn(UNIFIED_REGISTER_SOURCES as unknown as string[])
  source?: UnifiedRegisterSource;

  @ApiPropertyOptional({
    description:
      "Document number or counterparty (name / email / phone / GSTIN where the ledger stores it) substring, case-insensitive",
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "Document date on or after (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional({ description: "Document date on or before (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}
