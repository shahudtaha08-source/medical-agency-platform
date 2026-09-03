import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";

export class StockInDto {
  @ApiProperty({ description: "Quantity to add — must be a positive integer", example: 50 })
  @IsInt()
  @Min(1, { message: "quantity must be at least 1" })
  quantity: number;

  @ApiPropertyOptional({ description: "Free-text notes (maps to StockMovement.notes in schema)", example: "New shipment from supplier" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ description: "Reference number (e.g. purchase order or invoice number)", example: "PO-2024-001" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  referenceNumber?: string;
}
