import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Min } from "class-validator";

/**
 * Body for PATCH /api/cart/items/:itemId.
 *
 * quantity 0 is intentionally invalid: removal is done via DELETE, never
 * by setting quantity to zero (the DTO is the first layer enforcing this;
 * the service re-validates independent of pipe behavior).
 */
export class UpdateCartItemDto {
  @ApiProperty({ description: "New absolute quantity (positive integer)", example: 3 })
  @IsInt()
  @Min(1, { message: "quantity must be at least 1 — use DELETE to remove an item" })
  quantity: number;
}
