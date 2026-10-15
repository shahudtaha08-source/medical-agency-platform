import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsNumber, IsOptional, Max, Min } from "class-validator";

/**
 * Fields allowed to be updated on an existing Shop Catalog entry.
 * medicineId is intentionally excluded — it cannot be changed once the entry
 * is created. To reassign a shop entry to a different Master Medicine, delete
 * the existing entry and create a new one.
 */
export class UpdateShopMedicineDto {
  @ApiPropertyOptional({
    description: "Updated shop selling price. Must be >= 0.",
    example: 22.5,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;

  @ApiPropertyOptional({
    description: "Updated discount percentage (0–100). Pass null to remove existing discount.",
    example: 10.0,
    nullable: true,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent?: number | null;

  @ApiPropertyOptional({
    description: "Toggle Shop Catalog visibility for this medicine.",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
