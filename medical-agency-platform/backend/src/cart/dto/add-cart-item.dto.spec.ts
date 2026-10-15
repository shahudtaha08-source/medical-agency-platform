import { ValidationPipe, BadRequestException } from "@nestjs/common";
import { AddCartItemDto } from "./add-cart-item.dto";

/**
 * Exercises the DTO through the SAME global pipe configuration used in
 * main.ts (whitelist + transform + forbidNonWhitelisted), so these tests
 * prove the actual request-time behavior:
 *   - only shopMedicineId + quantity are accepted
 *   - any client-supplied price/identity field is REJECTED, not stripped
 */
function transform(body: Record<string, unknown>) {
  const pipe = new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
  });
  return pipe.transform(body, {
    type: "body",
    metatype: AddCartItemDto,
  });
}

describe("AddCartItemDto through the global ValidationPipe", () => {
  it("accepts a valid JSON body (real numbers, as a client would send)", async () => {
    // No implicit conversion exists in this project — JSON number types are
    // the contract; string "10" would correctly be rejected by @IsInt().
    const dto = await transform({ shopMedicineId: 10, quantity: 2 });
    expect(dto).toEqual({ shopMedicineId: 10, quantity: 2 });
  });

  it("rejects string-typed numbers (no implicit conversion in this project)", async () => {
    await expect(transform({ shopMedicineId: "10", quantity: 2 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("rejects a client-supplied price field outright", async () => {
    await expect(
      transform({ shopMedicineId: 10, quantity: 2, sellingPrice: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a client-supplied finalPrice field outright", async () => {
    await expect(
      transform({ shopMedicineId: 10, quantity: 2, finalPrice: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a client-supplied lineTotal field outright", async () => {
    await expect(
      transform({ shopMedicineId: 10, quantity: 2, lineTotal: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a client-supplied userId (ownership always comes from the JWT)", async () => {
    await expect(
      transform({ shopMedicineId: 10, quantity: 2, userId: 999 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a client-supplied medicineId (commercial identity is ShopMedicine)", async () => {
    await expect(
      transform({ shopMedicineId: 10, quantity: 2, medicineId: 5 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects quantity 0", async () => {
    await expect(transform({ shopMedicineId: 10, quantity: 0 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("rejects a decimal quantity", async () => {
    await expect(transform({ shopMedicineId: 10, quantity: 1.5 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("rejects a decimal shopMedicineId", async () => {
    await expect(transform({ shopMedicineId: 1.5, quantity: 2 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("rejects a missing shopMedicineId", async () => {
    await expect(transform({ quantity: 2 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a missing quantity", async () => {
    await expect(transform({ shopMedicineId: 10 })).rejects.toBeInstanceOf(BadRequestException);
  });
});
