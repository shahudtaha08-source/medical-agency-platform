import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";

export class StockOutDto {
  @ApiProperty({ description: "Quantity to remove — must be a positive integer, must not exceed current stock", example: 10 })
  @IsInt()
  @Min(1, { message: "quantity must be at least 1" })
  quantity: number;

  @ApiPropertyOptional({ description: "Free-text notes (maps to StockMovement.notes in schema)", example: "Dispensed to patient" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ description: "Reference number (e.g. prescription or order number)", example: "RX-2024-001" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  referenceNumber?: string;
}
