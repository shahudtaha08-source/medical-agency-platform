import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

/**
 * One human-reviewed row to commit to the Shop Catalog.
 *
 * The reviewer has already inspected the preview; the client only sends the
 * decision (which existing Master Medicine, at what shop price). Client-side
 * names, manufacturers, pack sizes, match statuses and any computed price are
 * deliberately NOT part of this contract — they are re-read server-side.
 */
export class ConfirmCatalogImportRowDto {
  @ApiProperty({
    description: "1-based source row number from the reviewed preview (for auditability)",
    example: 57,
  })
  @IsInt()
  @Min(1)
  sourceRowNumber: number;

  @ApiProperty({
    description:
      "Id of an EXISTING Master Medicine explicitly selected by the reviewer " +
      "(human override of an AMBIGUOUS/UNMATCHED row is allowed)",
    example: 2278,
  })
  @IsInt()
  @Min(1)
  medicineId: number;

  @ApiProperty({
    description:
      "Shop selling price, independent of Master MRP. Must be a finite number >= 0.",
    example: 125,
  })
  @IsNumber()
  @Min(0)
  sellingPrice: number;

  @ApiPropertyOptional({
    description: "Optional discount percentage (0–100). Final price is computed server-side.",
    example: 10,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  discountPercent?: number;

  @ApiPropertyOptional({
    description: "Shop visibility for the new entry. Defaults to true when omitted.",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ConfirmCatalogImportDto {
  @ApiProperty({
    type: [ConfirmCatalogImportRowDto],
    description:
      "Reviewed rows to import. Create-only: existing Shop Catalog entries are never overwritten.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ConfirmCatalogImportRowDto)
  rows: ConfirmCatalogImportRowDto[];
}
