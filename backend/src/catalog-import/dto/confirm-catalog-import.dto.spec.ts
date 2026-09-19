import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { ConfirmCatalogImportDto } from "./confirm-catalog-import.dto";

/**
 * Exercises ConfirmCatalogImportDto through the SAME global pipe
 * configuration used in main.ts (whitelist + transform +
 * forbidNonWhitelisted), proving the real request-time behavior — including
 * nested-array validation via @ValidateNested + @Type.
 */
function transform(body: Record<string, unknown>) {
  const pipe = new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
  });
  return pipe.transform(body, {
    type: "body",
    metatype: ConfirmCatalogImportDto,
  });
}

const row = (over: Record<string, unknown> = {}) => ({
  sourceRowNumber: 1,
  medicineId: 10,
  sellingPrice: 100,
  ...over,
});

describe("ConfirmCatalogImportDto through the global ValidationPipe", () => {
  it("accepts a valid batch of reviewed rows", async () => {
    const dto = await transform({
      rows: [
        row(),
        row({ sourceRowNumber: 2, medicineId: 11, sellingPrice: 0, discountPercent: 100, isActive: false }),
      ],
    });
    expect(dto.rows).toHaveLength(2);
    expect(dto.rows[0]).toEqual({ sourceRowNumber: 1, medicineId: 10, sellingPrice: 100 });
    expect(dto.rows[1]).toEqual({
      sourceRowNumber: 2,
      medicineId: 11,
      sellingPrice: 0,
      discountPercent: 100,
      isActive: false,
    });
  });

  it("rejects a missing rows field", async () => {
    await expect(transform({})).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects an empty rows array", async () => {
    await expect(transform({ rows: [] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects rows that are not an array", async () => {
    await expect(transform({ rows: row() })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a missing sellingPrice (required)", async () => {
    await expect(
      transform({ rows: [{ sourceRowNumber: 1, medicineId: 10 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a missing medicineId (required)", async () => {
    await expect(
      transform({ rows: [{ sourceRowNumber: 1, sellingPrice: 10 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a missing sourceRowNumber (required for auditability)", async () => {
    await expect(
      transform({ rows: [{ medicineId: 10, sellingPrice: 10 }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a negative sellingPrice", async () => {
    await expect(transform({ rows: [row({ sellingPrice: -1 })] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("rejects discountPercent below 0 or above 100", async () => {
    await expect(
      transform({ rows: [row({ discountPercent: -1 })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      transform({ rows: [row({ discountPercent: 101 })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("accepts a discountPercent of exactly 0 or 100", async () => {
    await expect(transform({ rows: [row({ discountPercent: 0 })] })).resolves.toBeDefined();
    await expect(transform({ rows: [row({ discountPercent: 100 })] })).resolves.toBeDefined();
  });

  it("rejects non-integer medicineId / sourceRowNumber", async () => {
    await expect(
      transform({ rows: [row({ medicineId: 1.5 })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      transform({ rows: [row({ sourceRowNumber: 0 })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects string-typed numbers (no implicit conversion in this project)", async () => {
    await expect(
      transform({ rows: [row({ medicineId: "10" })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      transform({ rows: [row({ sellingPrice: "100" })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a non-boolean isActive", async () => {
    await expect(
      transform({ rows: [row({ isActive: "yes" })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects unknown fields inside a row (whitelist enforcement)", async () => {
    await expect(
      transform({ rows: [row({ finalPrice: 90 })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      transform({ rows: [row({ medicineName: "client-supplied name" })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      transform({ rows: [row({ matchStatus: "MATCHED" })] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a top-level unknown field", async () => {
    await expect(
      transform({ rows: [row()], confirmedBy: "someone" }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
