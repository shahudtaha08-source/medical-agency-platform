import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class CreateSupplierDto {
  @ApiProperty({ description: "Supplier name — must be unique", example: "Sun Pharma Distributors" })
  @IsString()
  @MinLength(2, { message: "name must be at least 2 characters" })
  @MaxLength(200, { message: "name must not exceed 200 characters" })
  name: string;
}
