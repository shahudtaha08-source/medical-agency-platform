import { createReadStream } from "fs";
import { parse as csvParse } from "csv-parse";

/** Streams the file once just to count rows — needed for accurate % / ETA
 *  without ever holding the full file in memory. */
export async function countCsvRows(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    let count = 0;
    createReadStream(file)
      .pipe(csvParse({ columns: true, relax_quotes: true }))
      .on("data", () => count++)
      .on("end", () => resolve(count))
      .on("error", reject);
  });
}

export function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function printProgress(done: number, total: number, startedAt: number) {
  const pct = total > 0 ? ((done / total) * 100).toFixed(1) : "0.0";
  const elapsedSec = (Date.now() - startedAt) / 1000;
  const rowsPerSec = elapsedSec > 0 ? Math.round(done / elapsedSec) : 0;
  const etaSec = rowsPerSec > 0 ? Math.round((total - done) / rowsPerSec) : 0;
  const barWidth = 30;
  const filled = Math.round((barWidth * done) / Math.max(total, 1));
  const bar = "█".repeat(filled) + "░".repeat(barWidth - filled);
  const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  process.stdout.write(
    `\r[${bar}] ${pct}%  ${done.toLocaleString()}/${total.toLocaleString()}  ` +
      `${rowsPerSec.toLocaleString()} rows/s  ETA ${etaSec}s  mem ${rssMb}MB   `,
  );
}
