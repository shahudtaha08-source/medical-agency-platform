import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, Max, Min } from "class-validator";

/**
 * Query params for the customer-facing shop catalog.
 *
 * Deliberately minimal per phase scope: search by medicine name + pagination.
 * Filters that would leak internal data (manufacturer-derived, price ranges,
 * stock filtering, etc.) are intentionally NOT offered in this phase.
 */
export class QueryCustomerCatalogDto {
  @ApiPropertyOptional({ description: "Page number, 1-indexed", default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ description: "Rows per page (max 100)", default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  @ApiPropertyOptional({
    description: "Search by medicine name (case-insensitive, partial match)",
    example: "para",
  })
  @IsOptional()
  @Type(() => String)
  @IsString()
  search?: string;
}
