import { Body, Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { AuthService } from "./auth.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { AuthenticatedUser } from "./jwt-payload.interface";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @ApiOperation({ summary: "Customer self-registration — always creates a CUSTOMER account" })
  @ApiResponse({ status: 409, description: "Email already registered" })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post("login")
  @HttpCode(200)
  @ApiOperation({ summary: "Login — works for any role; the role in the response/token comes from the database" })
  @ApiResponse({ status: 401, description: "Invalid email or password" })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Returns the authenticated user's id, email, fullName, phone, role, isActive — never passwordHash" })
  @ApiResponse({ status: 401, description: "Missing or invalid token" })
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  /**
   * Verification endpoint for RolesGuard, per the task's explicit request
   * ("Add a simple staff-only test endpoint if needed to verify
   * RolesGuard"). Not a real business endpoint — safe to delete once a
   * real staff-only route exists to prove the same thing.
   */
  @Get("staff-only-check")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Test endpoint — 200 for STAFF/ADMIN, 403 for CUSTOMER, 401 unauthenticated" })
  @ApiResponse({ status: 403, description: "Authenticated but not STAFF/ADMIN" })
  staffOnlyCheck(@CurrentUser() user: AuthenticatedUser) {
    return { message: `Access granted to ${user.role}`, userId: user.id };
  }
}
