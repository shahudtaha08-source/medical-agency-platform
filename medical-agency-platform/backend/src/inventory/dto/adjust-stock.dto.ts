import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";

export class AdjustStockDto {
  @ApiProperty({
    description:
      "Target (absolute) stock quantity — the batch will be set to exactly this value. " +
      "delta is computed server-side as targetQuantity − currentQuantity.",
    example: 80,
  })
  @IsInt()
  @Min(0, { message: "targetQuantity must be 0 or greater" })
  targetQuantity: number;

  @ApiPropertyOptional({ description: "Free-text notes (maps to StockMovement.notes in schema)", example: "Physical count reconciliation" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @ApiPropertyOptional({ description: "Reference number (e.g. stock-count sheet ID)", example: "SC-2024-001" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  referenceNumber?: string;
}
