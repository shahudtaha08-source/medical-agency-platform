import "reflect-metadata";
import { Role } from "@prisma/client";
import { CartController } from "./cart.controller";
import { RolesGuard } from "../common/guards/roles.guard";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";

/**
 * Static authorization metadata assertions: the cart surface must be
 * reachable ONLY by CUSTOMER (staff/admin use their own APIs; the guard
 * itself is exercised in common/guards/roles.guard.spec.ts).
 */
describe("CartController authorization metadata", () => {
  it("requires exactly the CUSTOMER role at the controller level", () => {
    const roles = Reflect.getMetadata("roles", CartController) as Role[] | undefined;
    expect(roles).toEqual([Role.CUSTOMER]);
  });

  it("is guarded by JwtAuthGuard + RolesGuard", () => {
    const guards = Reflect.getMetadata("__guards__", CartController) as Function[];
    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
  });
});
