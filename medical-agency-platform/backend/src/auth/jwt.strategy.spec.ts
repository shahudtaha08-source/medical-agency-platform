import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Role } from "@prisma/client";
import { JwtStrategy } from "./jwt.strategy";

describe("JwtStrategy", () => {
  function buildStrategy(dbUser: any) {
    const prisma = {
      user: {
        findUnique: jest.fn(async ({ select }: any) => {
          if (!dbUser) return null;
          const result: any = {};
          for (const key of Object.keys(select)) result[key] = dbUser[key];
          return result;
        }),
      },
    } as any;

    const config = { get: jest.fn(() => "test-secret") } as unknown as ConfigService;
    return { strategy: new JwtStrategy(config, prisma), prisma };
  }

  const activeUser = {
    id: 1,
    email: "staff@example.com",
    role: Role.STAFF,
    fullName: "Staff Member",
    phone: "+911234567890",
    isActive: true,
    passwordHash: "$2b$12$shouldneverbeselected",
  };

  it("returns the safe user fields for a valid, active user", async () => {
    const { strategy } = buildStrategy(activeUser);
    const result = await strategy.validate({ sub: 1, email: activeUser.email, role: Role.STAFF });

    expect(result).toEqual({
      id: 1,
      email: "staff@example.com",
      role: Role.STAFF,
      fullName: "Staff Member",
      phone: "+911234567890",
      isActive: true,
    });
  });

  it("never includes passwordHash in the returned user, even though the DB record has one", async () => {
    const { strategy } = buildStrategy(activeUser);
    const result = await strategy.validate({ sub: 1, email: activeUser.email, role: Role.STAFF });

    expect(result).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(result)).not.toContain("passwordHash");
  });

  it("only requests safe fields from Prisma's select clause (passwordHash never fetched)", async () => {
    const { strategy, prisma } = buildStrategy(activeUser);
    await strategy.validate({ sub: 1, email: activeUser.email, role: Role.STAFF });

    const callArgs = prisma.user.findUnique.mock.calls[0][0];
    expect(callArgs.select.passwordHash).toBeUndefined();
    expect(Object.keys(callArgs.select).sort()).toEqual(
      ["email", "fullName", "id", "isActive", "phone", "role"].sort(),
    );
  });

  it("rejects a token for a user that no longer exists", async () => {
    const { strategy } = buildStrategy(null);
    await expect(strategy.validate({ sub: 999, email: "gone@example.com", role: Role.CUSTOMER })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("rejects a token for a deactivated user", async () => {
    const { strategy } = buildStrategy({ ...activeUser, isActive: false });
    await expect(strategy.validate({ sub: 1, email: activeUser.email, role: Role.STAFF })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
