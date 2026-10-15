import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from "class-validator";

export enum MedicineSortField {
  NAME = "name",
  MRP = "mrp",
  CREATED_AT = "createdAt",
}

export enum SortOrder {
  ASC = "asc",
  DESC = "desc",
}

export class QueryMedicinesDto {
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

  @ApiPropertyOptional({ description: "Full-text search on medicine name" })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "Filter by manufacturer id" })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  manufacturerId?: number;

  @ApiPropertyOptional({ description: "Filter by manufacturer name (partial match)" })
  @IsOptional()
  @IsString()
  manufacturer?: string;

  @ApiPropertyOptional({ description: "Filter by dosage form, e.g. Tablet, Syrup" })
  @IsOptional()
  @IsString()
  packForm?: string;

  @ApiPropertyOptional({ description: "Search within composition1 / composition2 (active ingredient)" })
  @IsOptional()
  @IsString()
  composition?: string;

  @ApiPropertyOptional({
    description: "Filter by discontinued status. Omit to return both; true = only discontinued; false = only active.",
  })
  @IsOptional()
  @Type(() => Boolean)
  discontinued?: boolean;

  @ApiPropertyOptional({ enum: MedicineSortField, default: MedicineSortField.NAME })
  @IsOptional()
  @IsIn(Object.values(MedicineSortField))
  sortBy: MedicineSortField = MedicineSortField.NAME;

  @ApiPropertyOptional({ enum: SortOrder, default: SortOrder.ASC })
  @IsOptional()
  @IsIn(Object.values(SortOrder))
  sortOrder: SortOrder = SortOrder.ASC;
}
