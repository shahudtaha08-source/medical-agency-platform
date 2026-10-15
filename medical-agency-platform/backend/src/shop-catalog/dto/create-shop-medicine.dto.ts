import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNumber, IsOptional, Max, Min } from "class-validator";

export class CreateShopMedicineDto {
  @ApiProperty({
    description: "ID of the existing Master Medicine to add to the Shop Catalog",
    example: 2278,
  })
  @IsInt()
  medicineId: number;

  @ApiProperty({
    description: "Shop-specific selling price (independent of Master MRP)",
    example: 19.0,
  })
  @IsNumber()
  @Min(0)
  sellingPrice: number;

  @ApiPropertyOptional({
    description: "Optional discount percentage (0–100). Final price is computed server-side.",
    example: 5.0,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent?: number;
}
