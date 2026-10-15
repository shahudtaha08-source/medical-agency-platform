import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Min } from "class-validator";

/**
 * Body for POST /api/cart/items.
 *
 * SECURITY/PRICING: these are the ONLY accepted fields. The global
 * ValidationPipe runs with whitelist + forbidNonWhitelisted, so a client
 * attempting to send price/sellingPrice/finalPrice/lineTotal/userId/
 * medicineId is rejected outright — customer pricing is always derived
 * server-side from the current ShopMedicine record.
 */
export class AddCartItemDto {
  @ApiProperty({
    description: "Shop Catalog entry id (ShopMedicine), not the Master Medicine id",
    example: 1,
  })
  @IsInt()
  @Min(1, { message: "shopMedicineId must be a positive integer" })
  shopMedicineId: number;

  @ApiProperty({ description: "Units to add (positive integer)", example: 2 })
  @IsInt()
  @Min(1, { message: "quantity must be at least 1" })
  quantity: number;
}
