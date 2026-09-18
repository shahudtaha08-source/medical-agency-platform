import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, Min } from "class-validator";
import { Type } from "class-transformer";

/** Query params for GET /api/orders — pagination shared by the customer's
 *  own-order list and the staff/admin all-orders list. */
export class QueryOrdersDto {
  @ApiPropertyOptional({ description: "Page number, 1-indexed", default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: "Rows per page (max 100)", default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number = 10;
}
