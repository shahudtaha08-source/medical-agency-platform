import { buildImportPreview } from "./import-preview";
import {
  MasterCandidate,
  matchMasterMedicine,
} from "./match-master-medicine";
import { parseClientCatalogCsv } from "./client-catalog-parser";

const CSV = (rows: string[]): string =>
  ["Selling Price,Client SKU,Name,Manufacturer,Discount,Active,Pack Size", ...rows].join("\n");

const VALID_ROW = "19,DLO650,Dolo 650 Tablet,Cipla,5,true,10 x 10";
const CANONICAL_VALID = CSV([VALID_ROW]);

describe("buildImportPreview — summary and classification", () => {
  it("classifies valid and invalid rows with correct totals", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(
        CSV([
          VALID_ROW,
          ",DLO501,Dolo 500,Cipla,,true,",
          "5,,,,,,",
        ]),
      ),
    );
    expect(result.totalRows).toBe(3);
    expect(result.validRows).toBe(1);
    expect(result.invalidRows).toBe(2);
    expect(result.rows.map((r) => r.importable)).toEqual([true, false, false]);
  });

  it("reports row-level errors with source line numbers for invalid rows", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(CSV([VALID_ROW, ",DLO500,Dolo 500,Cipla,,,"])),
    );
    expect(result.errors).toEqual([
      { rowNumber: 3, field: "sellingPrice", reason: "Selling price is required" },
    ]);
    expect(result.rows[1].issues).toEqual(["MISSING_PRICE"]);
  });

  it("flags a negative selling price", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(CSV(["-1,DLO650,Dolo 650 Tablet,Cipla,,,"])),
    );
    expect(result.rows[0].issues).toEqual(["NEGATIVE_PRICE"]);
    expect(result.rows[0].errors).toEqual([
      { rowNumber: 2, field: "sellingPrice", reason: "Selling price must be 0 or greater" },
    ]);
    expect(result.rows[0].importable).toBe(false);
  });

  it("flags a discount outside 0-100", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(CSV(["19,DLO650,Dolo 650 Tablet,Cipla,150,,"])),
    );
    expect(result.rows[0].issues).toEqual(["INVALID_DISCOUNT"]);
    expect(result.rows[0].errors).toEqual([
      { rowNumber: 2, field: "discountPercent", reason: "Discount must be between 0 and 100" },
    ]);
  });

  it("accepts discounts at the 0 and 100 boundaries", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(
        CSV([
          "19,DLO650,Dolo 650 Tablet,Cipla,0,,",
          "19,DLO651,Dolo 650 Tablet,Cipla,100,,",
        ]),
      ),
    );
    expect(result.validRows).toBe(2);
    expect(result.rows.flatMap((r) => r.issues)).toEqual([]);
  });

  it("flags rows with no matching fields", () => {
    const result = buildImportPreview(parseClientCatalogCsv(CSV(["5,,,,,,"])));
    expect(result.rows[0].issues).toEqual(["NO_MATCHING_FIELDS"]);
    expect(result.rows[0].importable).toBe(false);
  });

  it("does not double-report an unparseable price as missing", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(["Name,Selling Price", "Dolo 650,abc"].join("\n")),
    );
    expect(result.rows[0].errors).toEqual([
      { rowNumber: 2, field: "sellingPrice", reason: "Selling price must be a number" },
    ]);
    expect(result.rows[0].issues).toEqual([]);
    expect(result.rows[0].importable).toBe(false);
  });

  it("never lets invalid rows count as valid", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(
        CSV([VALID_ROW, "abc,DLO651,Dolo 650 Tablet,Cipla,5,,"]),
      ),
    );
    expect(result.validRows).toBe(1);
    expect(result.invalidRows).toBe(1);
    expect(result.rows[1].importable).toBe(false);
    expect(result.rows[1].errors[0]).toEqual({
      rowNumber: 3,
      field: "sellingPrice",
      reason: "Selling price must be a number",
    });
  });
});

describe("buildImportPreview — normalized output for the matching phase", () => {
  it("defaults isActive to true when the column is absent", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(["Selling Price,Name", "19,Dolo 650"].join("\n")),
    );
    expect(result.rows[0].normalized.isActive).toBe(true);
  });

  it("maps an explicit false isActive", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(CSV(["19,DLO650,Dolo 650 Tablet,Cipla,,false,"])),
    );
    expect(result.rows[0].normalized.isActive).toBe(false);
  });

  it("exposes normalized values for a valid full row", () => {
    const result = buildImportPreview(parseClientCatalogCsv(CANONICAL_VALID));
    const n = result.rows[0].normalized;
    expect(n.clientSku).toBe("DLO650");
    expect(n.name).toBe("Dolo 650 Tablet");
    expect(n.manufacturerName).toBe("Cipla");
    expect(n.packSize).toBe("10 x 10");
    expect(n.sellingPrice).toBe(19);
    expect(n.discountPercent).toBe(5);
    expect(n.isActive).toBe(true);
    expect(n.composition).toBeNull();
    expect(n.strength).toBeNull();
  });

  it("keeps valid rows usable by the matching phase", () => {
    const result = buildImportPreview(parseClientCatalogCsv(CANONICAL_VALID));
    const row = result.rows[0];
    expect(row.importable).toBe(true);
    expect(row.issues).toEqual([]);

    const dolo = mkCandidate({ id: 2278, name: "Dolo 650 Tablet" });
    // The normalized row is exactly what the pure matcher consumes.
    const match = matchMasterMedicine(row.normalized, [dolo]);
    expect(match.status).toBe("MATCHED");
    expect(match.medicineId).toBe(2278);
    expect(match.tier).toBe(2);
  });

  it("keeps composition/strength available for human confirmation", () => {
    const result = buildImportPreview(
      parseClientCatalogCsv(
        ["Selling Price,Name,Composition,Strength", "19,Dolo 650,Paracetamol (650mg),650mg"].join("\n"),
      ),
    );
    const n = result.rows[0].normalized;
    expect(n.composition).toBe("Paracetamol (650mg)");
    expect(n.strength).toBe("650mg");
  });

  it("preserves the original raw string cells untouched", () => {
    const result = buildImportPreview(parseClientCatalogCsv(CANONICAL_VALID));
    expect(result.rows[0].raw).toEqual({
      sellingPrice: "19",
      clientSku: "DLO650",
      name: "Dolo 650 Tablet",
      manufacturerName: "Cipla",
      discountPercent: "5",
      isActive: "true",
      packSize: "10 x 10",
    });
  });

  it("leaves matching entirely to the later phase (no premature guess)", () => {
    const result = buildImportPreview(parseClientCatalogCsv(CANONICAL_VALID));
    expect(result.rows[0]).not.toHaveProperty("medicineId");
    expect(result.rows[0]).not.toHaveProperty("matchStatus");
  });
});

const mkCandidate = (over: Partial<MasterCandidate> & { id: number; name: string }): MasterCandidate => ({
  manufacturerId: 1,
  manufacturerName: "Cipla",
  packSizeRaw: "10 x 10",
  packForm: "Tablet",
  ingredientName: "paracetamol",
  strengthValue: 650,
  strengthUnit: "mg",
  productFamily: "dolo",
  compositionParsed: true,
  ...over,
});