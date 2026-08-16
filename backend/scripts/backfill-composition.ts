/**
 * Backfills the structured composition/product-family fields
 * (ingredientName, strengthValue, strengthUnit, compositionParsed,
 * productFamily) on medicines rows that were imported BEFORE the
 * 20260808000000_add_composition_structure migration existed, or that
 * otherwise have compositionParsed = false.
 *
 * Safe to re-run: only touches rows where compositionParsed = false,
 * so already-backfilled rows are skipped automatically.
 *
 * Usage:
 *   npm run backfill:composition --workspace=backend
 */

import { PrismaClient } from "@prisma/client";
import { RunLogger } from "./lib/logger";
import { parseComposition } from "../src/medicines/utils/composition-parser";
import { deriveProductFamily } from "../src/medicines/utils/product-family-parser";

const BATCH_SIZE = 2000;

async function main() {
  const logger = new RunLogger("backfill-composition");
  const prisma = new PrismaClient();

  try {
    const total = await prisma.medicine.count({ where: { compositionParsed: false } });
    logger.info(`${total.toLocaleString()} rows need backfill.`);
    if (total === 0) {
      logger.info("Nothing to do.");
      return;
    }

    let processed = 0;
    let parsedCount = 0;
    const startedAt = Date.now();

    // Cursor-paginate rather than OFFSET, so this stays fast even at 250k+
    // rows and never loads more than one batch into memory at a time.
    let cursor: number | undefined;

    while (true) {
      const rows = await prisma.medicine.findMany({
        where: { compositionParsed: false },
        select: { id: true, name: true, composition1: true },
        orderBy: { id: "asc" },
        take: BATCH_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });

      if (rows.length === 0) break;

      type BackfillRow = { id: number; name: string; composition1: string | null };

      await prisma.$transaction(
        rows.map((row: BackfillRow) => {
          const comp = parseComposition(row.composition1);
          if (comp.compositionParsed) parsedCount++;
          return prisma.medicine.update({
            where: { id: row.id },
            data: {
              ingredientName: comp.ingredientName,
              strengthValue: comp.strengthValue,
              strengthUnit: comp.strengthUnit,
              compositionParsed: true, // mark attempted even if unparseable — never retried as "pending" forever
              productFamily: deriveProductFamily(row.name),
            },
          });
        }),
      );

      processed += rows.length;
      cursor = rows[rows.length - 1].id;

      const elapsedSec = (Date.now() - startedAt) / 1000;
      const rowsPerSec = elapsedSec > 0 ? Math.round(processed / elapsedSec) : 0;
      process.stdout.write(
        `\rBackfilled ${processed.toLocaleString()}/${total.toLocaleString()} ` +
          `(${((processed / total) * 100).toFixed(1)}%)  ${rowsPerSec.toLocaleString()} rows/s   `,
      );
    }

    process.stdout.write("\n");
    logger.info(`Done. ${processed.toLocaleString()} rows processed, ${parsedCount.toLocaleString()} had a parseable composition (${((parsedCount / processed) * 100).toFixed(1)}%).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("Fatal error:", err);
  process.exit(1);
});
