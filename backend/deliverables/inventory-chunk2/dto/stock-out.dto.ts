import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, Min, MaxLength } from "class-validator";

export class StockOutDto {
  @ApiProperty({ example: 30, description: "Quantity to remove — must be a positive integer, cannot exceed current stock" })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ example: "Dispensed to customer order #1234" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: "Optional link to the source of this movement, e.g. 'sales_order'" })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: "Optional id of the referenced record, e.g. an order id" })
  @IsOptional()
  @IsInt()
  referenceId?: number;
}
