import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

/**
 * SECURITY: deliberately has NO `role` field. Combined with the global
 * ValidationPipe's `whitelist: true, forbidNonWhitelisted: true` (see
 * main.ts), a request body containing `"role": "ADMIN"` is rejected with
 * 400 Bad Request before it ever reaches AuthController — there is no
 * code path in registration that can produce anything other than
 * Role.CUSTOMER (see auth.service.ts#register). Staff/admin accounts can
 * only be created via scripts/bootstrap-staff.ts, run locally, never over
 * HTTP.
 */
export class RegisterDto {
  @ApiProperty({ example: "customer@example.com" })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: "at-least-8-characters", minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72) // bcrypt silently ignores bytes beyond 72 — cap here so validation matches actual hashed behavior
  password: string;

  @ApiProperty({ example: "Asha Patil" })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName: string;

  @ApiProperty({ required: false, example: "+919876543210" })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, { message: "phone must be 7-15 digits, optionally prefixed with +" })
  phone?: string;
}
