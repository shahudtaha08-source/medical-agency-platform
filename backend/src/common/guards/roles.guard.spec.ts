import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@prisma/client";
import { RolesGuard } from "./roles.guard";

function buildContext(user: { role: Role } | undefined) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as any;
}

describe("RolesGuard", () => {
  it("allows a route with no @Roles() decorator through for any authenticated user", () => {
    const reflector = { getAllAndOverride: jest.fn(() => undefined) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(buildContext({ role: Role.CUSTOMER }))).toBe(true);
  });

  it("allows STAFF through a route requiring STAFF or ADMIN", () => {
    const reflector = { getAllAndOverride: jest.fn(() => [Role.STAFF, Role.ADMIN]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(buildContext({ role: Role.STAFF }))).toBe(true);
  });

  it("blocks CUSTOMER from a route requiring STAFF or ADMIN", () => {
    const reflector = { getAllAndOverride: jest.fn(() => [Role.STAFF, Role.ADMIN]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(buildContext({ role: Role.CUSTOMER }))).toThrow(ForbiddenException);
  });

  it("blocks a request with no authenticated user at all from a role-restricted route", () => {
    const reflector = { getAllAndOverride: jest.fn(() => [Role.ADMIN]) } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(buildContext(undefined))).toThrow(ForbiddenException);
  });
});
