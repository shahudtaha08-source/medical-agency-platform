import {
  ClientCatalogParseError,
  parseClientCatalogCsv,
} from "./client-catalog-parser";

const CANONICAL_CSV = [
  "Selling Price,Client SKU,Name,Manufacturer,Discount,isActive,Composition,Strength,Pack Size",
  "19,DLO650,Dolo 650 Tablet,Cipla,5,true,Paracetamol (650mg),650mg,10 x 10",
  "29.5,DLO650I,Dolo 650 Injection,Cipla,,false,,,10",
  "33,,Augmentin 625 Duo Capsule,Mankind,10,1,Amoxicillin+Clavulanate,625mg,100",
].join("\n");

describe("parseClientCatalogCsv — structure", () => {
  it("parses the header row into canonical contract fields in file order", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.headers).toEqual([
      "sellingPrice",
      "clientSku",
      "name",
      "manufacturerName",
      "discountPercent",
      "isActive",
      "composition",
      "strength",
      "packSize",
    ]);
  });

  it("maps header aliases to contract fields", () => {
    const csv = [
      "Price,Client SKU,Product Name,Discount %,Active",
      "19,S1,Dolo 650,5,true",
    ].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.headers).toEqual([
      "sellingPrice",
      "clientSku",
      "name",
      "discountPercent",
      "isActive",
    ]);
    expect(result.rows[0].row.name).toBe("Dolo 650");
  });

  it("preserves commas inside quoted values", () => {
    const csv = ['Name,Selling Price', '"Dolo, 650 Tablet",19'].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].row.name).toBe("Dolo, 650 Tablet");
    expect(result.rows[0].raw.name).toBe("Dolo, 650 Tablet");
  });

  it("handles escaped double quotes", () => {
    const csv = ['Name,Selling Price', '"Augmentin ""Duo"" 625",19'].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].row.name).toBe('Augmentin "Duo" 625');
  });

  it("treats empty optional cells as absent", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.rows[1].row.discountPercent).toBeUndefined();
    expect(result.rows[1].row.composition).toBeUndefined();
    expect(result.rows[1].row.strength).toBeUndefined();
    expect(result.rows[1].row.isActive).toBe(false);
    expect(result.rows[1].row.packSize).toBe("10");
  });

  it("keeps filled optional cells on the row", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.rows[0].row.discountPercent).toBe(5);
    expect(result.rows[0].row.packSize).toBe("10 x 10");
    expect(result.rows[0].row.isActive).toBe(true);
    expect(result.rows[0].row.strength).toBe("650mg");
  });

  it("keeps whitespace-only cells as absent", () => {
    const csv = ['Name,Selling Price,Pack Size', '"Dolo 650",   ,   '].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].row.packSize).toBeUndefined();
    expect(result.rows[0].row.sellingPrice).toBeUndefined();
    expect(result.rows[0].parseIssues).toEqual([]);
  });

  it("accepts CRLF and LF line endings identically", () => {
    const lf = parseClientCatalogCsv(CANONICAL_CSV);
    const crlf = parseClientCatalogCsv(CANONICAL_CSV.replace(/\n/g, "\r\n"));
    expect(crlf.rows.length).toBe(lf.rows.length);
    expect(crlf.rows.map((r) => r.rowNumber)).toEqual(
      lf.rows.map((r) => r.rowNumber),
    );
    expect(crlf.rows[1].row.clientSku).toBe(lf.rows[1].row.clientSku);
  });

  it("preserves source row numbers starting at 2", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
  });

  it("counts data rows excluding the header", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.rows.length).toBe(3);
  });

  it("throws a safe parse error on malformed CSV (unterminated quote)", () => {
    const bad = ['Name,Selling Price', '"Dolo 650,19'].join("\n");
    expect(() => parseClientCatalogCsv(bad)).toThrow(ClientCatalogParseError);
  });

  it("throws a safe parse error on ragged column counts", () => {
    const bad = ["Name,Selling Price", "Dolo 650,19,EXTRA"].join("\n");
    expect(() => parseClientCatalogCsv(bad)).toThrow(ClientCatalogParseError);
  });

  it("throws when the file is empty", () => {
    expect(() => parseClientCatalogCsv("")).toThrow(ClientCatalogParseError);
    expect(() => parseClientCatalogCsv("   \n  \n")).toThrow(
      ClientCatalogParseError,
    );
  });

  it("throws when the required sellingPrice column is missing", () => {
    const noPrice = ["Name,Manufacturer", "Dolo 650,Cipla"].join("\n");
    expect(() => parseClientCatalogCsv(noPrice)).toThrow(
      ClientCatalogParseError,
    );
  });

  it("ignores unknown header columns", () => {
    const csv = ["Name,Selling Price,Memo,Notes", "Dolo 650,19,hello,x"].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.headers).toEqual(["name", "sellingPrice"]);
    expect(result.rows[0].row.name).toBe("Dolo 650");
  });
});

describe("parseClientCatalogCsv — cell coercion", () => {
  it("materializes numbers and booleans from strings", () => {
    const result = parseClientCatalogCsv(CANONICAL_CSV);
    expect(result.rows[0].row.sellingPrice).toBe(19);
    expect(result.rows[0].row.discountPercent).toBe(5);
    expect(result.rows[1].row.sellingPrice).toBe(29.5);
  });

  it("flags an unparseable sellingPrice cell", () => {
    const csv = ['Name,Selling Price', '"Dolo 650","1,000"'].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].parseIssues).toEqual([
      { field: "sellingPrice", reason: "Selling price must be a number" },
    ]);
    expect(result.rows[0].row.sellingPrice).toBeUndefined();
  });

  it("flags an unparseable discount cell", () => {
    const csv = ["Name,Selling Price,Discount", '"Dolo 650",19,10%'].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].parseIssues).toEqual([
      { field: "discountPercent", reason: "Discount must be a number" },
    ]);
    expect(result.rows[0].row.discountPercent).toBeUndefined();
  });

  it("flags an unparseable isActive cell", () => {
    const csv = ["Name,Selling Price,Active", '"Dolo 650",19,maybe'].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].parseIssues).toEqual([
      { field: "isActive", reason: "isActive must be true/false (or 1/0)" },
    ]);
    expect(result.rows[0].row.isActive).toBeUndefined();
  });

  it("accepts isActive true/1/yes and false/0/no", () => {
    const csv = [
      "Name,Selling Price,Active",
      "a,1,true",
      "b,1,1",
      "c,1,yes",
      "d,1,false",
      "e,1,0",
      "f,1,no",
    ].join("\n");
    const result = parseClientCatalogCsv(csv);
    const actives = result.rows.map((r) => r.row.isActive);
    expect(actives).toEqual([true, true, true, false, false, false]);
  });

  it("accepts a negative price cell for the validation phase to reject", () => {
    const csv = ["Name,Selling Price", "Dolo 650,-1"].join("\n");
    const result = parseClientCatalogCsv(csv);
    expect(result.rows[0].row.sellingPrice).toBe(-1);
    expect(result.rows[0].parseIssues).toEqual([]);
  });
});