import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, Min, MaxLength } from "class-validator";

export class StockInDto {
  @ApiProperty({ example: 50, description: "Quantity to add — must be a positive integer" })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ example: "New shipment received" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: "Optional link to the source of this movement, e.g. 'purchase_order'" })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiPropertyOptional({ description: "Optional id of the referenced record, e.g. a purchase order id" })
  @IsOptional()
  @IsInt()
  referenceId?: number;
}
