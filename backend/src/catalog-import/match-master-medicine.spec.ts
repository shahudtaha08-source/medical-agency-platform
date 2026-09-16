import { normalizeRow, ClientCatalogRow } from "./client-catalog-row";
import { matchMasterMedicine, MasterCandidate, normalizeName, stripPackQualifiers } from "./match-master-medicine";
import { validateRow } from "./row-validation";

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

const dolo = mkCandidate({ id: 2278, name: "Dolo 650 Tablet" });
const doloStrip = mkCandidate({ id: 2279, name: "Dolo 650 Tablet (strip of 15)" });

describe("normalizeName / stripPackQualifiers", () => {
  it("normalizes case and punctuation", () => {
    expect(normalizeName("Dolo-650 Tablet")).toBe("dolo 650 tablet");
  });

  it("strips pack-form qualifiers (case preserved; familyOf lowercases)", () => {
    expect(stripPackQualifiers("Dolo 650 Tablet")).toBe("Dolo 650");
    expect(stripPackQualifiers("Augmentin 625 Duo Capsule")).toBe("Augmentin 625 Duo");
    expect(stripPackQualifiers("Dolo 650 Tablet (Strip of 15)")).toBe("Dolo 650");
  });
});

describe("validateRow (shop-field rules)", () => {
  it("flags missing price", () => {
    expect(validateRow({ name: "Dolo 650" })).toContain("MISSING_PRICE");
  });

  it("flags negative price", () => {
    expect(validateRow({ name: "Dolo 650", sellingPrice: -1 })).toContain("NEGATIVE_PRICE");
  });

  it("flags discount out of 0-100", () => {
    expect(validateRow({ name: "Dolo 650", sellingPrice: 10, discountPercent: 150 })).toContain("INVALID_DISCOUNT");
  });

  it("flags rows with no matching fields", () => {
    expect(validateRow({ sellingPrice: 10 })).toContain("NO_MATCHING_FIELDS");
  });

  it("accepts a fully valid row", () => {
    expect(validateRow({ name: "Dolo 650", manufacturerName: "Cipla", sellingPrice: 19, discountPercent: 5 })).toEqual([]);
  });
});

describe("matchMasterMedicine (conservative tiered engine)", () => {
  it("UNMATCHED when no candidates", () => {
    const r = matchMasterMedicine(normalizeRow({ name: "Unknownex 500" }), []);
    expect(r.status).toBe("UNMATCHED");
    expect(r.medicineId).toBeNull();
    expect(r.tier).toBe(0);
  });

  it("MATCHED via exact name + manufacturer (tier 2)", () => {
    const r = matchMasterMedicine(
      normalizeRow({ name: "dolo 650 tablet", manufacturerName: "cipla", sellingPrice: 19 }),
      [dolo],
    );
    expect(r.status).toBe("MATCHED");
    expect(r.medicineId).toBe(2278);
    expect(r.tier).toBe(2);
  });

  it("MATCHED via sku identity (tier 1) only when manufacturer confirms", () => {
    const r = matchMasterMedicine(
      normalizeRow({ clientSku: "Dolo 650 Tablet", name: "Dolo 650", manufacturerName: "Cipla", sellingPrice: 19 }),
      [dolo],
    );
    expect(r.status).toBe("MATCHED");
    expect(r.tier).toBe(1);
  });

  it("AMBIGUOUS when exact name+manufacturer matches several (tier 2)", () => {
    const r = matchMasterMedicine(
      normalizeRow({ name: "dolo 650 tablet", manufacturerName: "cipla", sellingPrice: 19 }),
      [dolo, mkCandidate({ id: 2299, name: "Dolo 650 Tablet" })],
    );
    expect(r.status).toBe("AMBIGUOUS");
    expect(r.candidates.length).toBe(2);
  });

  it("MATCHED via manufacturer + family + pack size (tier 3)", () => {
    const r = matchMasterMedicine(
      normalizeRow({ name: "Dolo 650 Tablet", manufacturerName: "Cipla", packSize: "10x10", sellingPrice: 19 }),
      [doloStrip],
    );
    expect(r.status).toBe("MATCHED");
    expect(r.medicineId).toBe(2279);
    expect(r.tier).toBe(3);
  });

  it("AMBIGUOUS at tier 4 when family matches multiple pack variants", () => {
    // Row name deliberately omits the exact "Tablet" suffix so tier 2's
    // exact-name rule can't fire — isolating the family-level ambiguity.
    const r = matchMasterMedicine(
      normalizeRow({ name: "Dolo 650", manufacturerName: "Cipla", sellingPrice: 19 }),
      [dolo, doloStrip],
    );
    expect(r.status).toBe("AMBIGUOUS");
    expect(r.tier).toBe(4);
  });

  it("never converts AMBIGUOUS to an arbitrary pick", () => {
    const r = matchMasterMedicine(
      normalizeRow({ name: "Dolo 650 Tablet", manufacturerName: "Cipla", sellingPrice: 19 }),
      [dolo, mkCandidate({ id: 3001, name: "Dolo 650 Tablet", packSizeRaw: "strip of 15" })],
    );
    expect(r.status).toBe("AMBIGUOUS");
    expect(r.medicineId).toBeNull();
  });

  it("AMBIGUOUS on name-only overlap across manufacturers (tier 5)", () => {
    const other = mkCandidate({ id: 4001, name: "Dolo 650 Tablet", manufacturerName: "Mankind", manufacturerId: 9 });
    const r = matchMasterMedicine(
      normalizeRow({ name: "Dolo 650 Tablet", manufacturerName: "Unknown Maker", sellingPrice: 19 }),
      [dolo, other],
    );
    expect(r.status).toBe("AMBIGUOUS");
    expect(r.tier).toBe(5);
  });

  it("UNMATCHED when candidate name family differs entirely", () => {
    const r = matchMasterMedicine(
      normalizeRow({ name: "Totallydifferent 100", manufacturerName: "Cipla", sellingPrice: 19 }),
      [dolo],
    );
    expect(r.status).toBe("UNMATCHED");
  });
});
