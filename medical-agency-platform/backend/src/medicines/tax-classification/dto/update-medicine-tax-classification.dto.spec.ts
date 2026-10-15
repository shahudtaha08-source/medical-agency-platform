import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { UpdateMedicineTaxClassificationDto } from "./update-medicine-tax-classification.dto";

/**
 * UpdateMedicineTaxClassificationDto — structural validation for the
 * STAFF/ADMIN medicine tax-classification update (Phase 5.4).
 *
 * Validated SHAPE ONLY. There is deliberately NO rate rule ("everything is
 * 5%" / "everything is 18%"), NO HSN assignment, NO government-master check,
 * and NO assumption that any specific HSN is legally correct — authoritative
 * classification comes from the client/CA, never from this system.
 *
 * Semantics:
 *   - absent field  → leave unchanged
 *   - null          → clear back to UNKNOWN (valid for hsnCode/gstRate/cessRate)
 *   - hsnCode       → 4, 6, or 8 digits, structural only
 *   - gstRate       → 0..100 with ≤2 decimals, structural only
 *   - taxability    → one of the five enum states, exact match required
 *
 * OWNERSHIP: there is no medicineId field here — the medicine is addressed by
 * the route :id. medicineId / sellingPrice / inventory / payment / order keys
 * are unknown → 400 under forbidNonWhitelisted.
 */
const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

function errors(payload: Record<string, unknown>) {
  return validate(plainToInstance(UpdateMedicineTaxClassificationDto, payload), PIPE);
}

describe("UpdateMedicineTaxClassificationDto — valid payloads", () => {
  it("accepts a complete structured classification", async () => {
    const errs = await errors({ hsnCode: "30049099", gstRate: 12, taxability: "TAXABLE", cessRate: 0 });
    expect(errs).toHaveLength(0);
  });

  it("accepts all HSN digit-count shapes — 4/6/8 are structurally fine", async () => {
    for (const hsnCode of ["3004", "300490", "30049099"]) {
      const errs = await errors({ hsnCode });
      expect(errs).toHaveLength(0);
    }
  });

  it("accepts NULL for every nullable field — the distinct UNKNOWN / clear state", async () => {
    const errs = await errors({ hsnCode: null, gstRate: null, cessRate: null });
    expect(errs).toHaveLength(0);
  });

  it("accepts the explicit UNKNOWN decision states (PENDING taxability, null HSN)", async () => {
    for (const taxability of ["PENDING", "TAXABLE", "EXEMPT", "NIL_RATED", "NON_TAXABLE"]) {
      const errs = await errors({ taxability });
      expect(errs).toHaveLength(0);
    }
    const errs2 = await errors({ hsnCode: null, gstRate: null, taxability: "PENDING", cessRate: null });
    expect(errs2).toHaveLength(0);
  });

  it("accepts a partial update — each field is optional", async () => {
    expect((await errors({ hsnCode: "3004" }))).toHaveLength(0);
    expect((await errors({ gstRate: 0 }))).toHaveLength(0);
    expect((await errors({ cessRate: 5 }))).toHaveLength(0);
  });

  it("accepts 0 as a rate — an explicit, authoritative zero is different from UNKNOWN", async () => {
    const errs = await errors({ gstRate: 0, cessRate: 0 });
    expect(errs).toHaveLength(0);
  });

  it("an empty payload is valid at the DTO layer (the service rejects it as a no-op)", async () => {
    expect((await errors({}))).toHaveLength(0);
  });
});

describe("UpdateMedicineTaxClassificationDto — rejected malformed values", () => {
  it("rejects HSN shapes that are not 4/6/8 digits — and never coerces", async () => {
    for (const hsnCode of [
      "300", // 3 digits
      "30049", // 5 digits
      "3004909", // 7 digits
      "300490123", // 9 digits
      "3004A", // letter
      "3004 90", // space
      "abd", // letters
      "30049099a", // trailing letter
      "", // empty
      3004 as unknown as string, // number, not string
    ]) {
      const errs = await errors({ hsnCode });
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects GST/cess rates outside the 0–100 structural range", async () => {
    for (const gstRate of [-1, 100.01, 120, 999]) {
      const errs = await errors({ gstRate });
      expect(errs.length).toBeGreaterThan(0);
    }
    for (const cessRate of [-1, 100.01, 200]) {
      const errs = await errors({ cessRate });
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects rates with more than 2 decimal places", async () => {
    for (const gstRate of [12.345, 0.001, 18.999]) {
      const errs = await errors({ gstRate });
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects taxability values outside the enum — no invented categories", async () => {
    for (const taxability of ["REGISTERED", "INCLUSIVE", "MIXED", "ZERO_RATED", "unknown", ""]) {
      const errs = await errors({ taxability });
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects values that are not the right primitive type", async () => {
    for (const payload of [
      { hsnCode: 3004 }, // number where digits-as-string is required
      { gstRate: "12" }, // string, not number — no implicit coercion
      { cessRate: "0" },
      { taxability: 5 },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects unknown fields via forbidNonWhitelisted — ownership is the route :id alone", async () => {
    for (const payload of [
      { medicineId: 7 }, // addressed by route :id, never by body
      { sellingPrice: 100 },
      { mrp: 223.4 },
      { manufacturerId: 1 },
      { priceOnRequest: true },
      { inventoryQuantity: 10 },
      { orderId: 4 },
      { userId: 3 },
      { taxableValue: 500 },
      { cgst: 5 },
      { invoiceId: 2 },
      { isSaved: true },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("the DTO never invents values — no defaults are declared on any field", () => {
    const dto = new UpdateMedicineTaxClassificationDto();
    const declared = Object.entries(dto as unknown as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    expect(declared).toHaveLength(0);
  });

  it("no rate rule exists in the DTO — 'all medicines = X%' is impossible to express", () => {
    // The only validators on rates are structural (0–100, ≤2 decimals). There
    // is no constant/rule that bakes a specific legal rate into the model.
    const source = UpdateMedicineTaxClassificationDto.toString();
    expect(source).not.toMatch(/\b5%/);
    expect(source).not.toMatch(/\b18%/);
    expect(source).not.toMatch(/\b28%/);
  });
});