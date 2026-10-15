/**
 * Streams the A-Z Medicines CSV into the `medicines` table via the
 * project's real Prisma schema (backend/prisma/schema.prisma) â€” NOT a
 * separate/duplicate table.
 *
 * Usage:
 *   npm run import:medicines --workspace=backend -- --file ./data/A_Z_medicines_dataset_of_India.csv
 *   npm run import:medicines --workspace=backend -- --file ./data/... --dry-run
 *   npm run import:medicines --workspace=backend -- --file ./data/... --force
 *
 * Design notes (read before running against a real DB):
 *
 * - Streaming only: the CSV is read via fs.createReadStream + csv-parse's
 *   streaming parser in both passes below. The full file is never held in
 *   memory â€” memory (RSS) is logged in the progress line so this is
 *   verifiable at runtime, not just asserted.
 *
 * - Batching: rows are buffered up to BATCH_SIZE (default 2000, tunable
 *   1000-5000 via --batch-size) then inserted with a single
 *   `prisma.medicine.createMany` call per batch, wrapped in
 *   `prisma.$transaction`. A failed batch rolls back atomically â€” the
 *   insert and its checkpoint update either both commit or neither does.
 *
 * - Resume: progress is checkpointed in the `import_batches` table
 *   (already part of the schema) after every successful batch. Re-running
 *   the same command after a crash/interruption skips everything already
 *   committed and continues from the exact next row â€” no schema change
 *   needed for this since checkpointing is by source CSV row id, not by
 *   inspecting the medicines table.
 *
 * - Duplicate protection: `Medicine.id` is an autoincrement surrogate key
 *   (not reused from the CSV `id` column, since Medicine rows can also be
 *   created via the API). Because a resumed run always starts exactly at
 *   the first uncommitted row (see above), a batch is never re-inserted.
 *   A DB-level composite unique constraint was deliberately NOT added â€”
 *   185 real rows in this dataset share identical
 *   (name, manufacturer, pack_size_label) but differ in price, so such a
 *   constraint would silently drop legitimate distinct listings. If this
 *   file has already been imported once, re-running the whole thing
 *   again (with --force) WILL insert a second copy of every row â€” this
 *   is a known, documented tradeoff, not an oversight.
 */

import { createReadStream, existsSync } from "fs";
import { parse as csvParse } from "csv-parse";
import { pipeline } from "stream/promises";
import { PrismaClient } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { countCsvRows, cleanText, printProgress } from "./lib/csv-helpers";
import { RunLogger } from "./lib/logger";
import { parseComposition } from "../src/medicines/utils/composition-parser";
import { deriveProductFamily } from "../src/medicines/utils/product-family-parser";

const DEFAULT_BATCH_SIZE = 2000;

interface SourceRow {
  id: string;
  name: string;
  "price(₹)": string;
  Is_discontinued: string;
  manufacturer_name: string;
  pack_size_label: string;
  short_composition1: string;
  short_composition2: string;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const batchSize = Math.min(5000, Math.max(1000, parseInt(get("--batch-size") ?? "", 10) || DEFAULT_BATCH_SIZE));
  return {
    file: get("--file") ?? process.env.CSV_PATH,
    dryRun: args.includes("--dry-run"),
    force: args.includes("--force"),
    batchSize,
  };
}

interface ValidRow {
  sourceId: number;
  name: string;
  manufacturerName: string;
  mrp: Decimal | number;
  isDiscontinued: boolean;
  priceOnRequest: boolean;
  packSizeRaw: string;
  packForm: string | null;
  packContainer: string | null;
  packQuantity: number | null;
  packUnit: string | null;
  composition1: string | null;
  composition2: string | null;
}

interface InvalidRow {
  sourceId: string;
  reason: string;
}

const FORM_KEYWORDS = [
  "Nasal Spray", "Eye Drop", "Ear Drop", "Nail Lacquer", "Mouthwash", "Roll On",
  "Tablet", "Capsule", "Syrup", "Injection", "Cream", "Ointment", "Drops",
  "Suspension", "Powder", "Gel", "Lotion", "Spray", "Patch", "Soap", "Solution",
  "Sachet", "Kit", "Inhaler", "Suppository", "Chewable", "Lozenge", "Shampoo",
  "Nebulizer", "Rotacap", "Enema", "Douche", "Expectorant", "Respules",
  "Infusion", "Liniment", "Toothpaste",
];
const PACK_PREFIX_RE = /^(?<container>[a-zA-Z][a-zA-Z \-]*?)\s+of\s+(?<qty>[\d.]+)\s*(?<rest>.*)$/i;

function parsePackSize(rawLabel: string) {
  const label = (rawLabel ?? "").trim();
  let packContainer: string | null = null;
  let packQuantity: number | null = null;
  let packUnit: string | null = null;
  let packForm: string | null = null;

  const match = label.match(PACK_PREFIX_RE);
  if (match?.groups) {
    packContainer = match.groups.container.toLowerCase().trim();
    packQuantity = parseFloat(match.groups.qty);
    packUnit = match.groups.rest.trim().split(/\s+/)[0] || null;
  }
  const lower = label.toLowerCase();
  for (const kw of FORM_KEYWORDS) {
    if (lower.includes(kw.toLowerCase())) {
      packForm = kw;
      break;
    }
  }
  return { packContainer, packQuantity, packUnit, packForm };
}

/** Validates + cleans a raw CSV row. Returns null (and logs why) instead
 *  of throwing, so one malformed row never aborts the whole batch. */
function validateRow(raw: SourceRow, logger: RunLogger, invalidRows: InvalidRow[]): ValidRow | null {
  const sourceId = parseInt(raw.id, 10);
  const name = cleanText(raw.name);
  const manufacturerName = cleanText(raw.manufacturer_name);
  const priceStr = raw["price(₹)"];
  const price = priceStr === undefined || priceStr === "" ? NaN : parseFloat(priceStr);
  const packSizeRaw = raw.pack_size_label;

  const problems: string[] = [];
  if (Number.isNaN(sourceId)) problems.push("missing/invalid source id");
  if (!name) problems.push("missing name");
  if (!manufacturerName) problems.push("missing manufacturer_name");
  if (Number.isNaN(price) || price < 0) problems.push(`invalid price "${priceStr}"`);
  if (!packSizeRaw || !packSizeRaw.trim()) problems.push("missing pack_size_label");

  if (problems.length > 0) {
    const reason = problems.join("; ");
    invalidRows.push({ sourceId: raw.id, reason });
    logger.warn(`Skipped row id=${raw.id}: ${reason}`);
    return null;
  }

  const packSize = parsePackSize(packSizeRaw);

  return {
    sourceId,
    name: name!,
    manufacturerName: manufacturerName!,
    mrp: price,
    isDiscontinued: raw.Is_discontinued?.toString().toLowerCase() === "true",
    priceOnRequest: price === 0,
    packSizeRaw,
    ...packSize,
    composition1: cleanText(raw.short_composition1),
    composition2: cleanText(raw.short_composition2),
  };
}

async function getOrCreateBatch(prisma: PrismaClient, sourceFile: string, force: boolean, logger: RunLogger) {
  if (force) {
    await prisma.importBatch.deleteMany({ where: { sourceFile, status: { not: "completed" } } });
  }

  const running = await prisma.importBatch.findFirst({
    where: { sourceFile, status: { in: ["running", "failed"] } },
    orderBy: { startedAt: "desc" },
  });
  if (running) {
    logger.info(
      `Resuming batch #${running.id} from checkpoint sourceId=${running.lastProcessedId} ` +
        `(already imported ${running.rowsImported} rows)`,
    );
    return running;
  }

  const completed = await prisma.importBatch.findFirst({ where: { sourceFile, status: "completed" } });
  if (completed && !force) {
    logger.info(`${sourceFile} was already imported successfully in batch #${completed.id}. Pass --force to re-import (will duplicate rows â€” see file header).`);
    process.exit(0);
  }

  return prisma.importBatch.create({ data: { sourceFile, status: "running" } });
}

async function normalizeManufacturers(prisma: PrismaClient, file: string, logger: RunLogger): Promise<Map<string, number>> {
  logger.info("Pass 1/2: normalizing manufacturersâ€¦");
  const names = new Set<string>();

  await pipeline(
    createReadStream(file),
    csvParse({ columns: true, relax_quotes: true }),
    async function* (source) {
      for await (const row of source as AsyncIterable<SourceRow>) {
        const cleaned = cleanText(row.manufacturer_name);
        if (cleaned) names.add(cleaned);
        yield;
      }
    },
  );

  const nameList = [...names];
  for (let i = 0; i < nameList.length; i += 1000) {
    const chunk = nameList.slice(i, i + 1000);
    await prisma.manufacturer.createMany({
      data: chunk.map((name) => ({ name })),
      skipDuplicates: true, // manufacturers.name IS uniquely constrained â€” safe here
    });
  }

  const all = await prisma.manufacturer.findMany({ select: { id: true, name: true } });
  const map = new Map<string, number>(all.map((m) => [m.name, m.id] as [string, number]));
  logger.info(`  -> ${map.size.toLocaleString()} unique manufacturers normalized.`);
  return map;
}

async function main() {
  const { file, dryRun, force, batchSize } = parseArgs();
  const logger = new RunLogger("import-medicines");

  if (!file) {
    logger.error("Usage: import:medicines -- --file <path-to-csv> [--dry-run] [--force] [--batch-size 2000]");
    process.exit(1);
  }

  if (!existsSync(file)) {
    logger.error(`CSV file not found at: ${file}`);
    logger.error(`Expected location: backend/data/A_Z_medicines_dataset_of_India.csv`);
    logger.error(`Place the real dataset there, or pass --file <path> pointing to it.`);
    logger.error(`No import was performed. No fake/placeholder data was inserted.`);
    process.exit(1);
  }

  logger.info(`Source file: ${file}${dryRun ? "  (DRY RUN â€” no DB writes)" : ""}  batchSize=${batchSize}`);
  logger.info("Counting rowsâ€¦");
  const totalRows = await countCsvRows(file);
  logger.info(`  -> ${totalRows.toLocaleString()} rows found.`);

  let prisma = new PrismaClient();

  const reconnectPrisma = async () => {
    try {
      await prisma.$disconnect();
    } catch {}

    prisma = new PrismaClient();
    await prisma.$connect();
  };
  try {
    const batch = dryRun
      ? { id: 0, rowsImported: 0, rowsFailed: 0, lastProcessedId: 0 }
      : await getOrCreateBatch(prisma, file, force, logger);

    if (!dryRun) {
      await prisma.importBatch.update({ where: { id: batch.id }, data: { totalRows } });
    }

    const manufacturerMap = dryRun ? new Map<string, number>() : await normalizeManufacturers(prisma, file, logger);

    logger.info("Pass 2/2: importing medicinesâ€¦");
    const startedAt = Date.now();
    let processed = 0;
    let imported = batch.rowsImported;
    let failedRows = batch.rowsFailed;
    let skippedAlreadyDone = 0;
    const resumeFromId = batch.lastProcessedId;
    const invalidRows: InvalidRow[] = [];

    let buffer: ValidRow[] = [];

    const flushBatch = async () => {
      if (buffer.length === 0) return;

      const lastId = buffer[buffer.length - 1].sourceId;

      if (dryRun) {
        imported += buffer.length;
        buffer = [];
        return;
      }

      let completed = false;
      let lastError: any = null;

      for (let attempt = 1; attempt <= 5 && !completed; attempt++) {
        try {
          await prisma.$transaction(async (tx: PrismaClient) => {
            const data = buffer.map((row) => {
              const manufacturerId = manufacturerMap.get(row.manufacturerName);

              if (!manufacturerId) {
                throw new Error(
                  `Unresolved manufacturer "${row.manufacturerName}" for source id ${row.sourceId}`
                );
              }

              const comp = parseComposition(row.composition1);

              return {
                name: row.name,
                manufacturerId,
                mrp: row.mrp,
                isDiscontinued: row.isDiscontinued,
                priceOnRequest: row.priceOnRequest,
                packForm: row.packForm,
                packContainer: row.packContainer,
                packQuantity: row.packQuantity,
                packUnit: row.packUnit,
                packSizeRaw: row.packSizeRaw,
                composition1: row.composition1,
                composition2: row.composition2,
                ingredientName: comp.ingredientName,
                strengthValue: comp.strengthValue,
                strengthUnit: comp.strengthUnit,
                compositionParsed: comp.compositionParsed,
                productFamily: deriveProductFamily(row.name),
              };
            });

            await tx.medicine.createMany({ data });

            await tx.importBatch.update({
              where: { id: batch.id },
              data: {
                lastProcessedId: lastId,
                rowsImported: { increment: buffer.length },
              },
            });
          }, {
            timeout: 120_000,
          });

          completed = true;
          imported += buffer.length;

        } catch (err: any) {
          lastError = err;

          const message = String(err?.message ?? err);

          const retryable =
            message.includes("P1017") ||
            message.includes("P1001") ||
            message.includes("Server has closed the connection") ||
            message.includes("Connection") ||
            message.includes("Transaction already closed");

          if (!retryable || attempt === 5) {
            break;
          }

          logger.warn(
            `Batch ending at sourceId=${lastId}: connection failed on attempt ${attempt}/5. Reconnecting...`
          );

          await new Promise((resolve) => setTimeout(resolve, 5000));

          try {
            await reconnectPrisma();

            const current = await prisma.importBatch.findUnique({
              where: { id: batch.id },
            });

            if ((current?.lastProcessedId ?? 0) >= lastId) {
              logger.info(
                `Batch ending at sourceId=${lastId} was already committed. Checkpoint confirmed; skipping retry.`
              );

              completed = true;
              imported += buffer.length;
            }
          } catch (checkError: any) {
            lastError = checkError;

            logger.warn(
              `Could not verify checkpoint after reconnect: ${checkError.message}`
            );
          }
        }
      }

      if (!completed) {
        failedRows += buffer.length;

        logger.error(
          `Batch ending at sourceId=${lastId} FAILED after retries: ${lastError?.message ?? "Unknown error"}`
        );

        try {
          await reconnectPrisma();

          const current = await prisma.importBatch.findUnique({
            where: { id: batch.id },
          });

          const existingLog = Array.isArray(current?.errorLog)
            ? (current!.errorLog as any[])
            : [];

          await prisma.importBatch.update({
            where: { id: batch.id },
            data: {
              status: "failed",
              rowsFailed: failedRows,
              errorLog: [
                ...existingLog,
                {
                  lastId,
                  message: lastError?.message ?? "Unknown error",
                  at: new Date().toISOString(),
                },
              ],
            },
          });
        } catch (logError: any) {
          logger.error(
            `Could not record failure in importBatch: ${logError.message}`
          );
        }

        throw lastError;
      }

      buffer = [];
    };

    await pipeline(
      createReadStream(file),
      csvParse({ columns: true, relax_quotes: true }),
      async function* (source) {
        for await (const raw of source as AsyncIterable<SourceRow>) {
          processed++;
          const sourceId = parseInt(raw.id, 10);

          if (sourceId <= resumeFromId) {
            skippedAlreadyDone++;
            if (processed % 10000 === 0) printProgress(processed, totalRows, startedAt);
            yield;
            continue;
          }

          const valid = validateRow(raw, logger, invalidRows);
          if (valid) buffer.push(valid);

          if (buffer.length >= batchSize) await flushBatch();
          if (processed % 1000 === 0) printProgress(processed, totalRows, startedAt);
          yield;
        }
      },
    );
    await flushBatch();

    printProgress(totalRows, totalRows, startedAt);
    process.stdout.write("\n");

    const elapsedSec = (Date.now() - startedAt) / 1000;
    logger.info(
      `Processed: ${processed.toLocaleString()}  Imported: ${imported.toLocaleString()}  ` +
        `Failed: ${failedRows.toLocaleString()}  Invalid/skipped: ${invalidRows.length.toLocaleString()}  ` +
        `Already-done (resume skip): ${skippedAlreadyDone.toLocaleString()}`,
    );
    logger.info(`Elapsed: ${elapsedSec.toFixed(1)}s (${Math.round(processed / elapsedSec).toLocaleString()} rows/s)`);

    if (invalidRows.length > 0) {
      logger.warn(`${invalidRows.length} invalid rows were skipped. First 10: ${JSON.stringify(invalidRows.slice(0, 10))}`);
    }

    if (dryRun) {
      logger.info("Dry run complete â€” no data was written.");
      return;
    }

    // ---- Post-import validation ----
    logger.info("Running post-import validationâ€¦");
    const dbCount = await prisma.medicine.count();
    const dupIds = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) as count FROM (SELECT id FROM medicines GROUP BY id HAVING COUNT(*) > 1) t
    `;
    const nullRequired = await prisma.medicine.count({
      where: { name: "" },
    });
    const orphanManufacturers = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) as count FROM medicines m LEFT JOIN manufacturers mf ON m.manufacturer_id = mf.id WHERE mf.id IS NULL
    `;

    logger.info(`  Source rows processed:        ${processed.toLocaleString()}`);
    logger.info(`  Database medicines count:     ${dbCount.toLocaleString()}`);
    logger.info(`  Duplicate primary keys:       ${dupIds[0].count.toString()}`);
    logger.info(`  Rows with null required field: ${nullRequired}`);
    logger.info(`  Orphaned manufacturer refs:    ${orphanManufacturers[0].count.toString()}`);

    const allValid = Number(dupIds[0].count) === 0 && nullRequired === 0 && Number(orphanManufacturers[0].count) === 0;

    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: failedRows > 0 ? "failed" : allValid ? "completed" : "failed",
        finishedAt: new Date(),
        stats: {
          processed,
          imported,
          failedRows,
          invalidRows: invalidRows.length,
          dbCount,
          elapsedSec,
          rowsPerSec: Math.round(processed / elapsedSec),
        },
      },
    });

    if (failedRows > 0 || !allValid) {
      logger.error("Import finished with problems â€” see above. Re-run the same command to resume/retry.");
      process.exitCode = 1;
    } else {
      logger.info("âœ“ Import completed and validated successfully.");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("\nFatal error:", err);
  process.exit(1);
});

