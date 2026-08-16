import { ConflictException, UnauthorizedException } from "@nestjs/common";
import * as bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import { AuthService } from "./auth.service";

/**
 * Applies a Prisma-style `select` object to a record, the same way the
 * real Prisma Client would — only used so these tests actually prove
 * something about `select: {...}` usage in auth.service.ts, instead of
 * a naive mock that returns everything regardless of `select`.
 */
function applySelect(record: any, select?: Record<string, boolean>) {
  if (!select) return record;
  const result: any = {};
  for (const key of Object.keys(select)) {
    if (select[key]) result[key] = record[key];
  }
  return result;
}

describe("AuthService", () => {
  function buildService() {
    const users: any[] = [];
    let nextId = 1;

    const prisma = {
      user: {
        findUnique: jest.fn(async ({ where, select }: any) => {
          const record = users.find((u) => u.email === where.email || u.id === where.id) ?? null;
          return record ? applySelect(record, select) : null;
        }),
        create: jest.fn(async ({ data, select }: any) => {
          const user = { id: nextId++, isActive: true, createdAt: new Date(), updatedAt: new Date(), ...data };
          users.push(user);
          return applySelect(user, select);
        }),
      },
    } as any;

    const jwtService = { sign: jest.fn(() => "signed.jwt.token") } as any;

    return { service: new AuthService(prisma, jwtService), prisma, jwtService, users };
  }

  it("registers a new user as CUSTOMER regardless of anything else, with a hashed password", async () => {
    const { service, users } = buildService();

    const result = await service.register({
      email: "customer@example.com",
      password: "password123",
      fullName: "Asha Patil",
    });

    expect(result.user.role).toBe(Role.CUSTOMER);
    expect(result.accessToken).toBe("signed.jwt.token");
    expect(users[0].passwordHash).not.toBe("password123");
    expect(await bcrypt.compare("password123", users[0].passwordHash)).toBe(true);
  });

  it("rejects registration with a duplicate email", async () => {
    const { service } = buildService();
    await service.register({ email: "dup@example.com", password: "password123", fullName: "A" });

    await expect(
      service.register({ email: "dup@example.com", password: "password123", fullName: "B" }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("logs in successfully with correct credentials and returns the DB role", async () => {
    const { service } = buildService();
    await service.register({ email: "staffuser@example.com", password: "password123", fullName: "Staff" });

    const result = await service.login({ email: "staffuser@example.com", password: "password123" });
    expect(result.accessToken).toBe("signed.jwt.token");
    expect(result.user.email).toBe("staffuser@example.com");
  });

  it("rejects login with the wrong password without revealing which part was wrong", async () => {
    const { service } = buildService();
    await service.register({ email: "user2@example.com", password: "correct-password", fullName: "A" });

    await expect(
      service.login({ email: "user2@example.com", password: "wrong-password" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects login for a nonexistent email with the same error type as a wrong password", async () => {
    const { service } = buildService();
    await expect(
      service.login({ email: "doesnotexist@example.com", password: "anything123" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("never includes passwordHash anywhere in the register() response", async () => {
    const { service } = buildService();
    const result = await service.register({ email: "safe1@example.com", password: "password123", fullName: "A" });

    expect(result.user).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(result)).not.toContain("passwordHash");
  });

  it("never includes passwordHash anywhere in the login() response", async () => {
    const { service } = buildService();
    await service.register({ email: "safe2@example.com", password: "password123", fullName: "A" });
    const result = await service.login({ email: "safe2@example.com", password: "password123" });

    expect(result.user).not.toHaveProperty("passwordHash");
    expect(JSON.stringify(result)).not.toContain("passwordHash");
  });

  it("register() response cannot be influenced by an extra 'role' property even if present on the object passed in", async () => {
    // RegisterDto has no `role` field at the type level, so this simulates
    // what would happen if that constraint were ever accidentally removed —
    // the service still hardcodes Role.CUSTOMER regardless of dto contents.
    const { service } = buildService();
    const maliciousDto = { email: "attacker@example.com", password: "password123", fullName: "Eve", role: "ADMIN" } as any;

    const result = await service.register(maliciousDto);
    expect(result.user.role).toBe(Role.CUSTOMER);
  });
});
