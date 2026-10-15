import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { PrismaService } from "../prisma/prisma.service";
import { AuthenticatedUser, JwtPayload } from "./jwt-payload.interface";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>("jwt.secret") ?? "change-me-in-production",
    });
  }

  /**
   * Runs on every authenticated request. Re-checks the user still exists
   * and is active on every request rather than trusting the token's role
   * claim blindly forever — a deactivated/deleted user's existing tokens
   * stop working immediately instead of staying valid until expiry.
   *
   * SECURITY: the Prisma `select` below is the actual enforcement of
   * "never expose passwordHash" for every authenticated request —
   * passwordHash is never fetched here in the first place, so there is
   * no value to accidentally leak downstream (in @auth/me, logs, etc.).
   */
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, fullName: true, phone: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException("User not found or inactive");
    }
    // role always comes from the database record just fetched, never from
    // the token payload directly — closes the gap if a role changes
    // between token issuance and this request.
    return user;
  }
}
