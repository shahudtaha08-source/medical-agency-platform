import { SetMetadata } from "@nestjs/common";
import { Role } from "@prisma/client";

export const ROLES_KEY = "roles";

/** Marks a route (or whole controller) as requiring one of the given
 *  roles. Must be paired with JwtAuthGuard running first — RolesGuard
 *  reads `request.user.role`, which only JwtAuthGuard populates. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
