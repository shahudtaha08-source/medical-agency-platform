const { PrismaClient } = require('@prisma/client');
(async () => {
  const prisma = new PrismaClient();
  const users = await prisma.user.findMany({
    select: { id: true, email: true, role: true, fullName: true, isActive: true, createdAt: true }
  });
  console.log(JSON.stringify(users, null, 2));
  await prisma.$disconnect();
})();
