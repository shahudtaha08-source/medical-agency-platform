import { Role } from "@prisma/client";

/** What we sign into the JWT. Deliberately minimal — role is included so
 *  RolesGuard never has to hit the database on every request, but it is
 *  ALWAYS set from the database user at login time (see auth.service.ts),
 *  never from anything the client sends. */
export interface JwtPayload {
  sub: number; // user id
  email: string;
  role: Role;
}

/**
 * Shape of `request.user` after JwtAuthGuard runs (see jwt.strategy.ts).
 * Deliberately excludes `passwordHash` at the TYPE level, not just by
 * convention — jwt.strategy.ts's Prisma `select` only ever fetches these
 * fields, so passwordHash never exists in memory here to leak.
 */
export interface AuthenticatedUser {
  id: number;
  email: string;
  role: Role;
  fullName: string;
  phone: string | null;
  isActive: boolean;
}
