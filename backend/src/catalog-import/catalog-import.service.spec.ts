import { CatalogImportService } from "./catalog-import.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Phase 3.8B — matching preview integration tests.
 *
 * Prisma is mocked with a Proxy that ONLY implements medicine.findMany;
 * every other accessor is a write-spy that throws if invoked. After each
 * preview run we assert:
 *   - only read methods ran (no create/update/upsert/delete anywhere)
 *   - candidate queries were targeted and bounded (never a full-catalog scan)
 */

const CSV = (rows: string[]): string =>
  ["Selling Price,Client SKU,Name,Manufacturer,Discount,Active,Pack Size", ...rows].join("\n");

interface DbRow {
  id: number;
  name: string;
  manufacturerId: number;
  packSizeRaw: string;
  packForm: string | null;
  ingredientName: string | null;
  strengthValue: number | null;
  strengthUnit: string | null;
  productFamily: string | null;
  compositionParsed: boolean;
  manufacturer: { name: string };
}

let nextRowId = 1;
const mkRow = (over: Partial<DbRow> & { name: string }): DbRow => ({
  id: nextRowId++,
  manufacturerId: 1,
  packSizeRaw: "10 x 10",
  packForm: "Tablet",
  ingredientName: null,
  strengthValue: null,
  strengthUnit: null,
  productFamily: null,
  compositionParsed: false,
  manufacturer: { name: "Cipla" },
  ...over,
});

const doloRow = mkRow({ name: "Dolo 650 Tablet" });
const doloStripRow = mkRow({
  id: 2,
  name: "Dolo 650 Tablet (strip of 15)",
});
const doloMankindRow = mkRow({
  id: 3,
  name: "Dolo 650 Tablet",
  manufacturerId: 9,
  manufacturer: { name: "Mankind" },
});

/** Prisma mock that only supports medicine.findMany; everything else throws. */
function buildPrisma(fixtures: DbRow[]) {
  const findMany = jest.fn(
    async ({
      where,
      take,
      orderBy,
    }: {
      where: { OR: Array<{ name?: { contains?: string; equals?: string } }> };
      take?: number;
      orderBy?: { id: "asc" };
    }) => {
      const or = where.OR ?? [];
      let matches = fixtures.filter((row) =>
        or.some((filter) => {
          const name = row.name.toLowerCase();
          if (filter.name?.contains)
            return name.includes(filter.name.contains.toLowerCase());
          if (filter.name?.equals)
            return name === filter.name.equals.toLowerCase();
          return false;
        }),
      );
      if (orderBy?.id === "asc") matches = [...matches].sort((a, b) => a.id - b.id);
      return matches.slice(0, take);
    },
  );

  const writeSpies: jest.Mock[] = [];
  const modelHandler = (model: string) => ({
    get: (_t: unknown, prop: string) => {
      if (prop === "findMany") return findMany;
      const spy = jest.fn(() => {
        throw new Error(`write method ${model}.${String(prop)} must never be called`);
      });
      writeSpies.push(spy);
      return spy;
    },
  });
  const prisma = new Proxy({}, {
    get: (_t: unknown, prop: string) => new Proxy({}, modelHandler(String(prop))),
  });

  return {
    prisma: prisma as unknown as PrismaService,
    findMany,
    writeSpies,
  };
}

async function runPreview(fixtures: DbRow[], csv: string) {
  const { prisma, findMany, writeSpies } = buildPrisma(fixtures);
  const service = new CatalogImportService(prisma);
  const result = await service.previewCsv(csv);
  return { result, findMany, writeSpies };
}

function assertNoWrites(writeSpies: jest.Mock[]) {
  const touched = writeSpies
    .map((s, i) => [i, s.mock.calls.length] as const)
    .filter(([, n]) => n > 0);
  expect(touched).toEqual([]);
}

function assertBoundedTargetedQueries(findMany: jest.Mock) {
  expect(findMany.mock.calls.length).toBeGreaterThan(0);
  for (const call of findMany.mock.calls) {
    const args = call[0];
    expect(args.take).toBeDefined();
    expect(args.take).toBeLessThanOrEqual(250);
    expect(Array.isArray(args.where.OR)).toBe(true);
    expect(args.where.OR.length).toBeGreaterThan(0);
    expect(args.orderBy?.id).toBe("asc");
  }
}

describe("CatalogImportService.previewCsv — matching tiers via targeted reads", () => {
  it("MATCHED via exact SKU identity + manufacturer (tier 1)", async () => {
    const { result, findMany, writeSpies } = await runPreview(
      [doloRow],
      CSV(["19,Dolo 650 Tablet,Dolo 650,Cipla,,,10 x 10"]),
    );
    const row = result.rows[0];
    expect(row.importable).toBe(true);
    expect(row.match?.status).toBe("MATCHED");
    expect(row.match?.tier).toBe(1);
    expect(row.match?.medicineId).toBe(doloRow.id);
    expect(row.match?.medicineName).toBe("Dolo 650 Tablet");
    expect(row.match?.medicineId).not.toBeNull();
    expect(result.matchedRows).toBe(1);
    assertNoWrites(writeSpies);
    assertBoundedTargetedQueries(findMany);
  });

  it("MATCHED via exact normalized name + manufacturer (tier 2)", async () => {
    const { result } = await runPreview(
      [doloRow],
      CSV(["19,,Dolo 650 Tablet,Cipla,,,"]),
    );
    expect(result.rows[0].match?.status).toBe("MATCHED");
    expect(result.rows[0].match?.tier).toBe(2);
    expect(result.rows[0].match?.medicineId).toBe(doloRow.id);
  });

  it("MATCHED via manufacturer + family + equal numeric pack (tier 3)", async () => {
    const { result } = await runPreview(
      [doloStripRow],
      CSV(["19,,Dolo 650 Tablet,Cipla,,,10x10"]),
    );
    expect(result.rows[0].match?.status).toBe("MATCHED");
    expect(result.rows[0].match?.tier).toBe(3);
    expect(result.rows[0].match?.medicineId).toBe(doloStripRow.id);
  });

  it("MATCHED via manufacturer + family when exactly one candidate remains (tier 4)", async () => {
    const { result } = await runPreview(
      [doloStripRow],
      CSV(["19,,Dolo 650,Cipla,,,"]),
    );
    expect(result.rows[0].match?.status).toBe("MATCHED");
    expect(result.rows[0].match?.tier).toBe(4);
    expect(result.rows[0].match?.medicineId).toBe(doloStripRow.id);
  });

  it("AMBIGUOUS on name-only overlap across manufacturers (tier 5) with candidates", async () => {
    const { result } = await runPreview(
      [doloRow, doloMankindRow],
      CSV(["19,,Dolo 650 Tablet,Unknown Maker,,,"]),
    );
    const row = result.rows[0];
    expect(row.match?.status).toBe("AMBIGUOUS");
    expect(row.match?.tier).toBe(5);
    expect(row.match?.medicineId).toBeNull();
    expect(row.match?.candidates.length).toBeGreaterThan(1);
    expect(result.ambiguousRows).toBe(1);
  });

  it("AMBIGUOUS when manufacturer + family leaves multiple distinct medicines", async () => {
    const { result } = await runPreview(
      [doloRow, doloStripRow],
      CSV(["19,,Dolo 650,Cipla,,,"]),
    );
    const row = result.rows[0];
    expect(row.match?.status).toBe("AMBIGUOUS");
    expect(row.match?.medicineId).toBeNull();
    expect(row.match?.candidates.length).toBe(2);
    expect(result.ambiguousRows).toBe(1);
  });

  it("UNMATCHED with no fabricated medicine when there are no candidates", async () => {
    const { result } = await runPreview(
      [],
      CSV(["19,,Totallyunknown X 100,Cipla,,,"]),
    );
    const row = result.rows[0];
    expect(row.match?.status).toBe("UNMATCHED");
    expect(row.match?.medicineId).toBeNull();
    expect(row.match?.medicineName).toBeNull();
    expect(row.match?.candidates).toEqual([]);
    expect(result.unmatchedRows).toBe(1);
  });

  it("never matches invalid rows (they keep match=null and stay importable=false)", async () => {
    const { result, findMany } = await runPreview(
      [doloRow],
      CSV([
        "19,,Dolo 650 Tablet,Cipla,,,",
        ",,Dolo 650 Tablet,Cipla,,,",
      ]),
    );
    expect(result.validRows).toBe(1);
    expect(result.invalidRows).toBe(1);
    expect(result.rows[0].match?.status).toBe("MATCHED");
    expect(result.rows[1].importable).toBe(false);
    expect(result.rows[1].match).toBeNull();
    // Only the valid row triggered a candidate query.
    expect(findMany.mock.calls.length).toBe(1);
  });

  it("keeps counts consistent: matched + unmatched + ambiguous = validRows", async () => {
    const { result } = await runPreview(
      [doloRow, doloMankindRow],
      CSV([
        "19,,Dolo 650 Tablet,Cipla,,,",
        "19,,Dolo 650 Tablet,Unknown Maker,,,",
        "19,,Totallyunknown X 100,Cipla,,,",
      ]),
    );
    expect(result.validRows).toBe(3);
    expect(
      result.matchedRows + result.unmatchedRows + result.ambiguousRows,
    ).toBe(result.validRows);
    expect(result.totalRows).toBe(3);
  });

  it("is deterministic for the same input and catalog state", async () => {
    const csv = CSV(["19,,Dolo 650 Tablet,Cipla,,,", "19,,Totallyunknown X 100,Cipla,,,"]);
    const a = await runPreview([doloRow], csv);
    const b = await runPreview([doloRow], csv);
    expect(a.result).toEqual(b.result);
  });
});

describe("CatalogImportService.previewCsv — DB safety and performance shape", () => {
  it("performs zero database writes (only medicine.findMany reads)", async () => {
    const { result, findMany, writeSpies } = await runPreview(
      [doloRow],
      CSV(["19,,Dolo 650 Tablet,Cipla,,,"]),
    );
    expect(result.rows[0].match?.status).toBe("MATCHED");
    expect(findMany).toHaveBeenCalled();
    assertNoWrites(writeSpies);
  });

  it("issues one bounded targeted candidate query per valid row — never a full-catalog scan", async () => {
    const { findMany } = await runPreview(
      [doloRow, doloMankindRow],
      CSV([
        "19,,Dolo 650 Tablet,Cipla,,,",
        "19,,Dolo 650 Tablet,Unknown Maker,,,",
        "19,,Totallyunknown X 100,Cipla,,,",
      ]),
    );
    expect(findMany.mock.calls.length).toBe(3); // exactly one per valid row
    assertBoundedTargetedQueries(findMany);
  });

  it("classifies correctly against a catalog-sized candidate set without loading it all", async () => {
    const filler = Array.from({ length: 299 }, (_, i) =>
      mkRow({
        id: 200 + i,
        name: `Dolo Mix ${i + 1}`,
        manufacturerId: 1,
        manufacturer: { name: "Cipla" },
        packSizeRaw: "10 x 10",
      }),
    );
    const real = mkRow({ id: 100, name: "Dolo 650 Tablet" });
    const { result, findMany } = await runPreview(
      [real, ...filler],
      CSV(["19,,Dolo 650,Cipla,,,10x10"]),
    );
    const match = result.rows[0].match;
    expect(match?.status).toBe("MATCHED");
    expect(match?.tier).toBe(3);
    expect(match?.medicineId).toBe(100);
    // The query was bounded — only 250 candidates fetched, not all 300.
    for (const call of findMany.mock.calls) {
      expect(call[0].take).toBeLessThanOrEqual(250);
    }
  });

  it("never fabricates a match even when the candidate set is crowded", async () => {
    const crowded = Array.from({ length: 260 }, (_, i) =>
      mkRow({ id: 500 + i, name: `Dolo Mix ${i + 1}` }),
    );
    const { result } = await runPreview([...crowded], CSV(["19,,Dolo 650,Cipla,,,"]));
    // The candidate set is large and same-manufacturer, but its product
    // family ("dolo mix") never equals the client's family ("dolo 650") —
    // so the row must stay UNMATCHED, never a coerced pick.
    expect(result.rows[0].match?.status).toBe("UNMATCHED");
    expect(result.rows[0].match?.medicineId).toBeNull();
  });
});

describe("CatalogImportService.previewCsv — backward compatibility", () => {
  it("returns the base preview fields plus the new match summary", async () => {
    const { result } = await runPreview([doloRow], CSV(["19,,Dolo 650 Tablet,Cipla,,,"]));
    expect(result.headers).toContain("name");
    expect(result.headers).toContain("sellingPrice");
    expect(result.totalRows).toBe(1);
    expect(result.validRows).toBe(1);
    expect(result.invalidRows).toBe(0);
    expect(result.rows.length).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.matchedRows).toBe(1);
    expect(result.unmatchedRows).toBe(0);
    expect(result.ambiguousRows).toBe(0);
    // Valid rows keep the normalized form the future human-review UI needs.
    expect(result.rows[0].normalized.name).toBe("Dolo 650 Tablet");
    expect(result.rows[0].normalized.clientSku).toBeNull();
    expect(result.rows[0].raw.name).toBe("Dolo 650 Tablet");
  });
});