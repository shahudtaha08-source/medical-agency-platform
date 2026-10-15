import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/**
 * Recording a counter sale.
 *
 * The client sends WHAT was sold and at WHAT price. It never sends the batch,
 * the stock level, the available quantity, the sale timestamp or the reference
 * number — the server decides all of those. Anything the client were allowed to
 * choose about stock would be a way to oversell, so those fields are simply not
 * in the contract.
 */
export class CreateOfflineSaleItemDto {
  @ApiProperty({ description: "Master medicine id", example: 1 })
  @Type(() => Number)
  @IsInt()
  medicineId!: number;

  @ApiProperty({ description: "Units sold on this line", example: 4, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  quantity!: number;

  @ApiProperty({ description: "Selling price per unit", example: 85.5 })
  @Type(() => Number)
  @Min(0)
  @Max(1_000_000)
  unitPrice!: number;

  @ApiPropertyOptional({
    description:
      "Sell from this exact batch. Omit to let the server allocate earliest " +
      "expiry first, which is what an online order does. Never sent as a " +
      "quantity or availability hint — only as a choice of physical box.",
    example: 3,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  inventoryBatchId?: number;
}

export class CreateOfflineSaleDto {
  @ApiProperty({ description: "Lines on the sale", type: [CreateOfflineSaleItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreateOfflineSaleItemDto)
  items!: CreateOfflineSaleItemDto[];

  @ApiPropertyOptional({ description: "Customer name, when the sale is not anonymous", example: "Ravi Kumar" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @ApiPropertyOptional({ description: "Customer phone", example: "9876543210" })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  customerPhone?: string;

  @ApiPropertyOptional({ description: "Customer email", example: "ravi@example.com" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerEmail?: string;

  @ApiPropertyOptional({ description: "Flat discount applied to the whole sale", example: 20, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @Max(1_000_000)
  discountTotal?: number;

  @ApiPropertyOptional({ description: "Free-text note", example: "Paid cash" })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
