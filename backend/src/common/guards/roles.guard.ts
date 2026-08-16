import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@prisma/client";
import { ROLES_KEY } from "../decorators/roles.decorator";

/**
 * Must run AFTER JwtAuthGuard on the same route (Nest runs guards in the
 * order they're listed in @UseGuards) so `request.user` is already set.
 *
 * If a route has no @Roles(...) decorator, this guard allows the request
 * through (any authenticated user) — it only restricts routes that
 * explicitly opt in via @Roles(...). Routes with no guard at all remain
 * fully public, unaffected by this.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user || !requiredRoles.includes(user.role)) {
      // Deliberately generic message — never reveals which roles a route
      // requires, or confirms/denies whether the resource itself exists.
      throw new ForbiddenException("You do not have permission to access this resource");
    }

    return true;
  }
}
