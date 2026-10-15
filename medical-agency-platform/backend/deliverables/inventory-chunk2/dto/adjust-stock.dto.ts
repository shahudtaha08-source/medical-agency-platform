import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, Min, MaxLength } from "class-validator";

export class AdjustStockDto {
  @ApiProperty({ example: 80, description: "The new absolute quantity — must be a non-negative integer. The delta is calculated internally." })
  @IsInt()
  @Min(0)
  targetQuantity: number;

  @ApiPropertyOptional({ example: "Cycle count correction" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
