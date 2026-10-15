import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { UpdateCustomerBillingProfileDto } from "./update-customer-billing-profile.dto";

/**
 * UpdateCustomerBillingProfileDto — structural validation for the customer's
 * own billing profile (Phase 5.3).
 *
 * Validation is STRUCTURAL ONLY by design: a well-formed GSTIN is accepted
 * without any claim about ownership or registration status. NULL is always
 * accepted (UNKNOWN / clear-a-field). GSTIN and business details are OPTIONAL
 * — the DTO never requires them, so a B2C customer can save a plain address.
 *
 * OWNERSHIP: `userId` is deliberately NOT a declared field — an attempted
 * userId in the payload is an unknown property → 400 (whitelist).
 */
const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

function errors(payload: Record<string, unknown>) {
  return validate(plainToInstance(UpdateCustomerBillingProfileDto, payload), PIPE);
}

describe("UpdateCustomerBillingProfileDto — valid payloads", () => {
  it("accepts a complete customer billing update", async () => {
    const errs = await errors({
      fullName: "Rahul Sharma",
      businessName: "Rahul Traders",
      gstin: "27ABCDE1234F1Z5",
      addressLine1: "Flat 12, Sunrise Apartments",
      addressLine2: "Near City Mall",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "27",
      pincode: "411001",
      phone: "+919876543210",
      email: "rahul@example.com",
    });
    expect(errs).toHaveLength(0);
  });

  it("accepts NULL for every field — the distinct UNKNOWN / not-provided state", async () => {
    const errs = await errors({
      fullName: null,
      businessName: null,
      gstin: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      state: null,
      stateCode: null,
      pincode: null,
      phone: null,
      email: null,
    });
    expect(errs).toHaveLength(0);
  });

  it("accepts a billing payload WITHOUT GSTIN or businessName — B2C/optional is never forced", async () => {
    const errs = await errors({
      fullName: "Rahul Sharma",
      addressLine1: "Flat 12, Sunrise Apartments",
      city: "Pune",
      pincode: "411001",
    });
    expect(errs).toHaveLength(0);
  });

  it("accepts both GST state-code forms — 2-digit numeric and 2-letter ISO", async () => {
    for (const stateCode of ["27", "MH", "KA", "01"]) {
      const errs = await errors({ stateCode });
      expect(errs).toHaveLength(0);
    }
  });

  it("accepts a structurally-valid GSTIN — a valid shape is never proof of ownership/registration", async () => {
    for (const gstin of ["27ABCDE1234F1Z5", "29ABCPM1234F1Z7", "33GSTIN9874F1Z8"]) {
      const errs = await errors({ gstin });
      expect(errs).toHaveLength(0);
    }
  });

  it("an empty payload is valid at the DTO layer (the service rejects it as a no-op)", async () => {
    const errs = await errors({});
    expect(errs).toHaveLength(0);
  });
});

describe("UpdateCustomerBillingProfileDto — rejected malformed values", () => {
  it("rejects GSTINs that are structurally invalid", async () => {
    for (const gstin of [
      "2712345", // too short
      "27ABCDE1234", // wrong length
      "27ABCDE1234F1X5", // 14th char is not Z
      "27ABCDE1234F1ZZ5", // 16 chars
      "27  ABC1234F1Z5", // embedded space
      "27abcde1234f1z5", // lowercase
    ]) {
      const errs = await errors({ gstin });
      expect(errs).toHaveLength(1);
      expect(errs[0].constraints?.matches).toBeDefined();
    }
  });

  it("rejects a pincode that is not a valid Indian pincode shape", async () => {
    for (const pincode of ["41100", "4110011", "011001", "Pune 1", "4110A1"]) {
      const errs = await errors({ pincode });
      expect(errs).toHaveLength(1);
    }
  });

  it("rejects state codes outside the basic 2-char structural shape", async () => {
    for (const stateCode of ["", "M", "MAH", "MH!", "mh"]) {
      const errs = await errors({ stateCode });
      expect(errs).toHaveLength(1);
    }
  });

  it("rejects phones that are not a reasonable shape", async () => {
    for (const phone of ["12345", "1234567890123456", "91-9876543210", "abc", "98765 43210x"]) {
      const errs = await errors({ phone });
      expect(errs).toHaveLength(1);
    }
  });

  it("rejects an invalid email", async () => {
    for (const email of ["not-an-email", "a@b", "", "a @b.com"]) {
      const errs = await errors({ email });
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects empty and whitespace-only text fields", async () => {
    for (const field of ["fullName", "businessName", "addressLine1", "addressLine2", "city", "state"]) {
      for (const value of ["", "   "]) {
        const errs = await errors({ [field]: value });
        expect(errs).toHaveLength(1);
      }
    }
  });

  it("rejects values that are not the right primitive type", async () => {
    for (const payload of [
      { fullName: 123 },
      { gstin: 27 },
      { email: 42 },
      { pincode: 411001 }, // a number, not a string — no implicit coercion
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects unknown fields via forbidNonWhitelisted — no userId, no billing-engine, no snapshot keys", async () => {
    for (const payload of [
      { userId: 1 }, // ownership is derived from the JWT, never client-supplied
      { hsn: "3004" },
      { gstRate: 12 },
      { taxMode: "PENDING" },
      { gstRegistrationStatus: "REGISTERED" },
      { pricingTaxMode: "INCLUSIVE" },
      { orderId: 4 },
      { isSaved: true },
      { createdAt: "2026-01-01T00:00:00Z" },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("the DTO never invents values — no defaults are declared on any field", () => {
    const dto = new UpdateCustomerBillingProfileDto();
    const declared = Object.entries(dto as unknown as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    expect(declared).toHaveLength(0);
  });
});