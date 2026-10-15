import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Min } from "class-validator";

export class CreateMedicineDto {
  @ApiProperty({ example: "Augmentin 625 Duo Tablet" })
  @IsString()
  name: string;

  @ApiProperty({ description: "Existing manufacturer id", example: 1 })
  @IsInt()
  manufacturerId: number;

  @ApiProperty({ example: 223.4 })
  @IsNumber()
  @Min(0)
  mrp: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDiscontinued?: boolean;

  @ApiPropertyOptional({ example: "Tablet" })
  @IsOptional()
  @IsString()
  packForm?: string;

  @ApiPropertyOptional({ example: "strip" })
  @IsOptional()
  @IsString()
  packContainer?: string;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsNumber()
  packQuantity?: number;

  @ApiPropertyOptional({ example: "tablets" })
  @IsOptional()
  @IsString()
  packUnit?: string;

  @ApiProperty({ example: "strip of 10 tablets" })
  @IsString()
  packSizeRaw: string;

  @ApiPropertyOptional({ example: "Amoxycillin (500mg) + Clavulanic Acid (125mg)" })
  @IsOptional()
  @IsString()
  composition1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  composition2?: string;
}
