import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsEnum, IsISO8601, IsInt, IsOptional, Max, Min } from "class-validator";
import { PaymentProvider, PaymentStatus } from "@prisma/client";

/**
 * Query params for GET /api/payments — the STAFF/ADMIN payment/refund
 * reconciliation register (Phase 5.11). Server-side pagination plus safe
 * filters. Every filter maps 1:1 to a Prisma `where` clause on stored Payment
 * columns; none can probe credentials or signatures.
 */
export class QueryPaymentsDto {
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

  @ApiPropertyOptional({ enum: PaymentStatus, description: "Exact payment status" })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: PaymentProvider, description: "Exact payment provider" })
  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  @ApiPropertyOptional({ description: "Exact order id" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  orderId?: number;

  @ApiPropertyOptional({ description: "Exact payment id" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  paymentId?: number;

  @ApiPropertyOptional({ description: "Created on or after (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional({ description: "Created on or before (YYYY-MM-DD)" })
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}