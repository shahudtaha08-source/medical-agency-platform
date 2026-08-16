import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { JwtPayload } from "./jwt-payload.interface";

const BCRYPT_ROUNDS = 12;

export interface SafeUser {
  id: number;
  email: string;
  role: Role;
  fullName: string;
  phone: string | null;
  isActive: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Public registration ALWAYS creates a CUSTOMER — there is no `role`
   * field on RegisterDto, so there is nothing for a malicious client to
   * even attempt to set. Creating STAFF/ADMIN accounts is intentionally
   * NOT exposed here; that has to happen locally via
   * scripts/bootstrap-staff.ts, never over HTTP.
   */
  async register(dto: RegisterDto): Promise<{ accessToken: string; user: SafeUser }> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException("An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        fullName: dto.fullName,
        phone: dto.phone,
        role: Role.CUSTOMER, // hardcoded — never derived from dto, dto has no role field to begin with
      },
      select: { id: true, email: true, role: true, fullName: true, phone: true, isActive: true },
    });

    return this.buildAuthResponse(user);
  }

  async login(dto: LoginDto): Promise<{ accessToken: string; user: SafeUser }> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });

    // Same error for "no such user" and "wrong password" — never reveal
    // which one it was, that's an account-enumeration leak.
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const passwordMatches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedException("Invalid email or password");
    }

    // build the safe subset explicitly — `user` here still holds
    // passwordHash in memory (needed it for bcrypt.compare above), so we
    // never pass `user` itself onward, only these six named fields.
    return this.buildAuthResponse({
      id: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      phone: user.phone,
      isActive: user.isActive,
    });
  }

  private buildAuthResponse(user: SafeUser): { accessToken: string; user: SafeUser } {
    const payload: JwtPayload = { sub: user.id, email: user.email, role: user.role };
    return {
      accessToken: this.jwtService.sign(payload),
      user,
    };
  }
}
