import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/**
 * DTOs for the supplier bill workflow (Phase 6, Phase 5).
 *
 * The class-validator rules here are the FIRST line of defence, deliberately
 * duplicated by the pure `receipt-validation.ts` rules. That is intentional:
 * these reject obviously malformed input at the edge with a 400 and a field
 * path, while the validation module produces the full business-issue list
 * (with severities and line numbers) that drives the review screen. Neither
 * layer is trusted alone.
 *
 * Note what is NOT here: there is no DTO field that can set a receipt's status,
 * a receipt number, a stock quantity, or an inventory batch. Status changes go
 * through their own dedicated endpoints (submit / approve / reject) and the
 * inventory write happens only inside the approval transaction. A client cannot
 * talk its way into live stock.
 */

export class UpsertReceiptItemDto {
  @ApiProperty({ description: "1-indexed line number on the bill", example: 1 })
  @IsInt()
  @Min(1)
  lineNumber: number;

  @ApiPropertyOptional({
    description:
      "Master Medicine id chosen by the reviewer. Required before the receipt can be submitted.",
    example: 101,
  })
  @IsOptional()
  @IsInt()
  medicineId?: number;

  @ApiPropertyOptional({ description: "Product name as printed on the bill", example: "Dolo 650" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  productName?: string;

  @ApiPropertyOptional({ description: "Paid quantity", example: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  quantity?: number;

  @ApiPropertyOptional({ description: "Free quantity supplied by the supplier", example: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  freeQuantity?: number;

  @ApiPropertyOptional({ description: "Batch / lot number", example: "A123" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  batchNumber?: string;

  @ApiPropertyOptional({ description: "Manufacturing date (ISO date)", example: "2026-01-01" })
  @IsOptional()
  @IsDateString()
  mfgDate?: string;

  @ApiPropertyOptional({ description: "Expiry date (ISO date)", example: "2028-05-31" })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @ApiPropertyOptional({ description: "MRP printed on the bill", example: 18.0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  mrp?: number;

  @ApiPropertyOptional({ description: "Purchase rate per unit", example: 13.5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  purchaseRate?: number;

  @ApiPropertyOptional({ description: "Selling price to record on the new batch", example: 17 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  sellingPrice?: number;

  @ApiPropertyOptional({ description: "Discount percent printed on the line", example: 5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountPercent?: number;

  @ApiPropertyOptional({ description: "Tax/GST rate percent printed on the line", example: 12 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxRate?: number;

  @ApiPropertyOptional({ description: "Line total printed on the bill", example: 1350 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  lineTotal?: number;

  @ApiPropertyOptional({
    description:
      "Tax amount charged on the line. Optional: a bill rarely prints it per line, " +
      "so leaving it out stores null rather than a computed guess.",
    example: 146.95,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxAmount?: number;

  @ApiPropertyOptional({
    description:
      "Optional manufacturer hint used to improve matching. Never used to auto-approve a line.",
    example: "Sunrise Pharmaceuticals",
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  manufacturerName?: string;
}

export class UpdateReceiptDto {
  @ApiPropertyOptional({ description: "Resolved Supplier id", example: 7 })
  @IsOptional()
  @IsInt()
  supplierId?: number;

  @ApiPropertyOptional({ description: "Supplier name as reviewed", example: "Sunrise Pharma" })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  supplierName?: string;

  @ApiPropertyOptional({ description: "Supplier GSTIN as reviewed", example: "27AABCS1429B1ZX" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  supplierGstin?: string;

  @ApiPropertyOptional({ description: "Invoice number as reviewed", example: "INV-2026-0145" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  invoiceNumber?: string;

  @ApiPropertyOptional({ description: "Invoice date as reviewed (ISO date)" })
  @IsOptional()
  @IsDateString()
  invoiceDate?: string;

  @ApiPropertyOptional({ description: "Subtotal on the bill" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  subtotal?: number;

  @ApiPropertyOptional({ description: "Total tax on the bill" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxTotal?: number;

  @ApiPropertyOptional({ description: "Grand total on the bill" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  grandTotal?: number;

  @ApiPropertyOptional({
    description: "The full corrected set of lines. Replaces the existing lines.",
    type: [UpsertReceiptItemDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => UpsertReceiptItemDto)
  items?: UpsertReceiptItemDto[];
}

export class CreateManualReceiptDto extends UpdateReceiptDto {
  @ApiProperty({ description: "Resolved Supplier id", example: 7 })
  @IsInt()
  declare supplierId: number;

  @ApiProperty({ description: "Invoice number", example: "MAN-2026-0007" })
  @IsString()
  @MaxLength(120)
  declare invoiceNumber: string;

  @ApiProperty({ description: "Invoice date (ISO date)", example: "2026-09-01" })
  @IsDateString()
  declare invoiceDate: string;

  @ApiProperty({ description: "The bill lines, entered by hand", type: [UpsertReceiptItemDto] })
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => UpsertReceiptItemDto)
  declare items: UpsertReceiptItemDto[];
}

export class DecideReceiptDto {
  @ApiPropertyOptional({
    description: "Required when rejecting: why the receipt was not accepted.",
    example: "Purchase rate is above MRP on line 2; please re-check the bill.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class RematchReceiptItemDto {
  @ApiPropertyOptional({
    description: "Master Medicine id to confirm for this line. Must exist in the catalogue.",
    example: 101,
  })
  @IsOptional()
  @IsInt()
  @IsPositive()
  medicineId?: number;
}

export class QueryStockReceiptsDto {
  @ApiPropertyOptional({ description: "1-indexed page", example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: "Rows per page", example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;

  @ApiPropertyOptional({ description: "Filter by status (comma-separated, e.g. REVIEW_REQUIRED,PENDING_APPROVAL)" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  status?: string;

  @ApiPropertyOptional({ description: "Filter by supplier id" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  supplierId?: number;

  @ApiPropertyOptional({ description: "Free-text search over receipt number and invoice number" })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}
