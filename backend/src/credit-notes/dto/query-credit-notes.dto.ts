import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";

/**
 * Query params for GET /api/credit-notes — the STAFF/ADMIN credit-note
 * register (Phase 5.11). Server-side pagination plus safe filters. Every
 * filter maps 1:1 to a Prisma `where` clause on stored/frozen credit-note
 * columns; none can probe live profiles or credentials.
 */
export class QueryCreditNotesDto {
  @ApiPropertyOptional({ description: "Page number, 1-indexed", default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ description: "Rows per page (max 100)", default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  @ApiPropertyOptional({ description: "Credit-note number substring (case-insensitive)" })
  @IsOptional()
  @IsString()
  creditNoteNumber?: string;

  @ApiPropertyOptional({ description: "Original invoice number substring (case-insensitive)" })
  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @ApiPropertyOptional({ description: "Exact order id" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderId?: number;

  @ApiPropertyOptional({ description: "Frozen buyer email substring (case-insensitive)" })
  @IsOptional()
  @IsString()
  customerEmail?: string;

  @ApiPropertyOptional({ description: "Issued on or after (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional({ description: "Issued on or before (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}