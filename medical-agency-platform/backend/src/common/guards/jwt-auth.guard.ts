import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/** Requires a valid JWT. Does not check role — combine with RolesGuard
 *  (and @Roles(...)) on routes that need more than "any logged-in user". */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {}
