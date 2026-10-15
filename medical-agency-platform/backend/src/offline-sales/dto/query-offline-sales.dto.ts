import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from "class-validator";

export class QueryOfflineSalesDto {
  @ApiPropertyOptional({ description: "Page number (1-based)", example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: "Items per page (max 200)", example: 25, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number = 25;

  @ApiPropertyOptional({ description: "Search reference number, customer name or phone", example: "CS/2026-27/000001" })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "Filter by status", enum: ["RECORDED", "VOID"] })
  @IsOptional()
  @IsIn(["RECORDED", "VOID"])
  status?: "RECORDED" | "VOID";

  @ApiPropertyOptional({ description: "Only sales on/after this date (ISO 8601)", example: "2026-09-01" })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: "Only sales on/before this date (ISO 8601)", example: "2026-09-30" })
  @IsOptional()
  @IsISO8601()
  to?: string;
}
