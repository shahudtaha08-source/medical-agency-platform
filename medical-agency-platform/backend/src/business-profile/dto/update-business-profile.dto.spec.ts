import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { UpdateBusinessProfileDto } from "./update-business-profile.dto";

/**
 * UpdateBusinessProfileDto — structural validation for the seller profile
 * (Phase 5.2).
 *
 * Validation is STRUCTURAL ONLY by design: a well-formed GSTIN/PAN/pincode is
 * accepted without any claim about ownership or registration status. NULL is
 * always accepted (UNKNOWN/clear-a-field) and PENDING enum states are valid.
 */

const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

function errors(payload: Record<string, unknown>) {
  return validate(plainToInstance(UpdateBusinessProfileDto, payload), PIPE);
}

describe("UpdateBusinessProfileDto — valid payloads", () => {
  it("accepts a complete STAFF/ADMIN update", async () => {
    const errs = await errors({
      legalName: "Acme Chemists",
      tradeName: "Acme",
      gstin: "27ABCDE1234F1Z5",
      pan: "ABCDE1234F",
      addressLine1: "1 MG Road",
      addressLine2: "Sadar Bazaar",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "MH",
      pincode: "411001",
      phone: "+919876543210",
      email: "hello@acme.example",
      gstRegistrationStatus: "REGISTERED",
      pricingTaxMode: "EXCLUSIVE",
      b2bEnabled: true,
      eInvoicingEnabled: false,
      invoicePrintFormat: "THERMAL_80",
    });
    expect(errs).toHaveLength(0);
  });

  it("accepts every supported invoice print format", async () => {
    for (const invoicePrintFormat of ["A4", "THERMAL_80", "DOT_MATRIX"]) {
      const errs = await errors({ invoicePrintFormat });
      expect(errs).toHaveLength(0);
    }
  });

  it("accepts NULL for every client-data field — the distinct UNKNOWN state", async () => {
    const errs = await errors({
      legalName: null,
      tradeName: null,
      gstin: null,
      pan: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      state: null,
      stateCode: null,
      pincode: null,
      phone: null,
      email: null,
      b2bEnabled: null,
      eInvoicingEnabled: null,
    });
    expect(errs).toHaveLength(0);
  });

  it("accepts the PENDING enum states (decisions not yet made)", async () => {
    const errs = await errors({
      gstRegistrationStatus: "PENDING",
      pricingTaxMode: "PENDING",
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

  it("accepts a structurally-valid PAN", async () => {
    for (const pan of ["ABCDE1234F", "XYZTK9801L"]) {
      const errs = await errors({ pan });
      expect(errs).toHaveLength(0);
    }
  });

  it("an empty payload is valid at the DTO layer (the service rejects it as a no-op)", async () => {
    const errs = await errors({});
    expect(errs).toHaveLength(0);
  });
});

describe("UpdateBusinessProfileDto — rejected malformed values", () => {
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

  it("rejects PANs that are structurally invalid", async () => {
    for (const pan of [
      "ABCDE1234", // 9 chars
      "ABCDE1234F5", // 11 chars
      "ABCDE12345", // last char is a digit
      "abcde1234F", // lowercase
      "A1CDE1234F", // digit inside the letter block
    ]) {
      const errs = await errors({ pan });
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
    for (const field of ["legalName", "tradeName", "addressLine1", "addressLine2", "city", "state"]) {
      for (const value of ["", "   "]) {
        const errs = await errors({ [field]: value });
        expect(errs).toHaveLength(1);
      }
    }
  });

  it("rejects values that are not the right primitive type", async () => {
    for (const payload of [
      { legalName: 123 },
      { gstin: 27 },
      { email: 42 },
      { pincode: 411001 }, // a number, not a string — no implicit coercion
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects enum fields with values outside the declared enums", async () => {
    for (const payload of [
      { gstRegistrationStatus: "REGISTERING" },
      { gstRegistrationStatus: "registered" },
      { pricingTaxMode: "TEN_PERCENT" },
      { pricingTaxMode: "INCLUSIVE_PLUS" },
      { invoicePrintFormat: "A5" },
      { invoicePrintFormat: "thermal_80" },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects non-boolean values for the tri-state decision fields", async () => {
    for (const payload of [
      { b2bEnabled: "false" },
      { b2bEnabled: 0 },
      { eInvoicingEnabled: "true" },
      { eInvoicingEnabled: 1 },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
    }
  });

  it("rejects unknown fields via forbidNonWhitelisted — nothing undeclared gets through", async () => {
    for (const payload of [
      { hsn: "3004" },
      { gstRate: 12 },
      { gst: "cgst" },
      { isRegistered: true },
      { owner: "client" },
      { updatedAt: "2026-01-01T00:00:00Z" },
    ]) {
      const errs = await errors(payload);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("the DTO never invents decision values — no defaults are declared on enums or booleans", () => {
    const dto = new UpdateBusinessProfileDto();
    const declared = Object.entries(dto as unknown as Record<string, unknown>).filter(([, v]) => v !== undefined);
    expect(declared).toHaveLength(0);
  });
});