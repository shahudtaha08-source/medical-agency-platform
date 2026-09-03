import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsInt, IsNumber, IsOptional, IsString, Min } from "class-validator";

export class CreateInventoryBatchDto {
  @ApiProperty({ description: "Medicine id", example: 1 })
  @IsInt()
  medicineId: number;

  @ApiProperty({ description: "Batch/lot number", example: "BATCH-2024-001" })
  @IsString()
  batchNumber: string;

  @ApiProperty({ description: "Expiry date (ISO 8601 date)", example: "2025-12-31" })
  @IsDateString()
  expiryDate: string;

  @ApiProperty({ description: "Quantity in stock", example: 100 })
  @IsInt()
  @Min(0)
  quantity: number;

  @ApiProperty({ description: "Purchase price per unit", example: 50.00 })
  @IsNumber()
  @Min(0)
  purchasePrice: number;

  @ApiProperty({ description: "Selling price per unit", example: 75.00 })
  @IsNumber()
  @Min(0)
  sellingPrice: number;

  @ApiPropertyOptional({ description: "Minimum stock threshold for alerts", example: 10, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minimumStockThreshold?: number;

  @ApiPropertyOptional({ description: "Supplier id", example: 1 })
  @IsOptional()
  @IsInt()
  supplierId?: number;
}
