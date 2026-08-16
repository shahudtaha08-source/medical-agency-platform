/**
 * Dev/test-only script to create or promote a known account to STAFF or
 * ADMIN. There is NO public HTTP endpoint for this — role escalation is
 * only possible by someone with direct database/shell access to the
 * machine this runs on, which is the intended boundary.
 *
 * Usage:
 *   npm run bootstrap:staff -- --email staff@example.com --password devpass123 --name "Dev Staff" --role STAFF
 *   npm run bootstrap:staff -- --email admin@example.com --password devpass123 --name "Dev Admin" --role ADMIN
 *
 * If the email already exists, this PROMOTES that account's role instead
 * of creating a duplicate (and does not touch its existing password
 * unless --password is also given).
 */

import { PrismaClient, Role } from "@prisma/client";
import * as bcrypt from "bcrypt";

const BCRYPT_ROUNDS = 12;

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  return {
    email: get("--email"),
    password: get("--password"),
    name: get("--name"),
    role: get("--role"),
  };
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run bootstrap-staff.ts with NODE_ENV=production. This script is for local dev/test only.");
    process.exit(1);
  }

  const { email, password, name, role } = parseArgs();

  if (!email || !name || !role) {
    console.error("Usage: bootstrap:staff -- --email <email> --password <password> --name <full name> --role STAFF|ADMIN");
    process.exit(1);
  }
  if (role !== Role.STAFF && role !== Role.ADMIN) {
    console.error(`--role must be STAFF or ADMIN, got "${role}"`);
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });

    if (existing) {
      const updated = await prisma.user.update({
        where: { email },
        data: {
          role,
          ...(password ? { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS) } : {}),
        },
        select: { id: true, email: true, role: true, fullName: true },
      });
      console.log(`Promoted existing user to ${role}:`, updated);
      return;
    }

    if (!password) {
      console.error("Creating a new user requires --password (existing users can be promoted without one).");
      process.exit(1);
    }

    const created = await prisma.user.create({
      data: {
        email,
        fullName: name,
        passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
        role: role as Role,
      },
      select: { id: true, email: true, role: true, fullName: true },
    });
    console.log(`Created new ${role} user:`, created);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
