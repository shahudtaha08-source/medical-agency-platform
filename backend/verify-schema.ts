import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const bySource = await prisma.stockMovement.groupBy({
    by: ["source", "type"],
    _count: { _all: true },
    _sum: { delta: true },
  });
  console.log("--- movement backfill by source ---");
  for (const row of bySource) {
    console.log(
      `  ${String(row.source).padEnd(22)} ${String(row.type).padEnd(11)} count=${row._count._all} sum=${row._sum.delta}`,
    );
  }

  const nullSource = await prisma.stockMovement.count({ where: { source: null } });
  console.log(`\n  rows still NULL source: ${nullSource}`);

  const sales = await prisma.offlineSale.count();
  const items = await prisma.offlineSaleItem.count();
  const seq = await prisma.offlineSaleSequence.count();
  console.log(`  offline_sales=${sales} offline_sale_items=${items} offline_sale_sequences=${seq}`);

  const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'suppliers' ORDER BY column_name`;
  console.log(`  supplier columns: ${columns.map((c) => c.column_name).join(", ")}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
