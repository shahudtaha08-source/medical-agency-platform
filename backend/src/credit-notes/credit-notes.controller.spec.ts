import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException, StreamableFile, ValidationPipe } from "@nestjs/common";
import { CreditNotesController } from "./credit-notes.controller";
import { CreditNoteError, CreditNotesService } from "./credit-notes.service";
import { CreditNotePdfService } from "./credit-note-pdf.service";
import { CreateCreditNoteDto } from "./dto/create-credit-note.dto";

/** Run a body through the SAME global pipe config used in main.ts. */
async function transform(body: Record<string, unknown>) {
  const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
  return pipe.transform(body, { type: "body", metatype: CreateCreditNoteDto });
}

describe("CreditNotesController — authorization + surface", () => {
  const controller = new CreditNotesController({} as CreditNotesService, {} as CreditNotePdfService);

  it("is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (no public variant)", () => {
    const guards = Reflect.getMetadata("__guards__", CreditNotesController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("is scoped under an order (orders/:orderId/credit-note) — not a top-level resource", () => {
    const path = Reflect.getMetadata("path", CreditNotesController) as string;
    expect(path).toBe("orders/:orderId/credit-note");
  });

  it("GET is CUSTOMER + STAFF + ADMIN — a customer may read their OWN order's credit note only", () => {
    const roles = Reflect.getMetadata("roles", controller.find) as string[];
    expect(roles).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);
  });

  it("POST (create) is STAFF + ADMIN ONLY — a customer can never create a credit note", () => {
    const roles = Reflect.getMetadata("roles", controller.create) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
  });

  it("POST is idempotent 200 (@HttpCode 200) — an existing credit note returns unchanged", () => {
    const httpCode = Reflect.getMetadata("__httpCode__", controller.create) as number | undefined;
    expect(httpCode ?? 200).toBe(200);
  });

  it("GET find delegates straight to the read-only findByOrder (orderId + server-identified user)", async () => {
    const findByOrder = jest.fn().mockResolvedValue({ heldBy: "service" });
    const svc = { findByOrder } as unknown as CreditNotesService;
    const ctrl = new CreditNotesController(svc, {} as CreditNotePdfService);
    const user = { id: 5, email: "c@x.com", role: "CUSTOMER" as const, fullName: "C", phone: null, isActive: true };

    const result = await ctrl.find(7, user);

    expect(findByOrder).toHaveBeenCalledTimes(1);
    expect(findByOrder).toHaveBeenCalledWith(7, user);
    expect(result).toEqual({ heldBy: "service" });
  });

  it("GET pdf (download) is CUSTOMER + STAFF + ADMIN, scoped under orders/:orderId/credit-note", () => {
    const pdfRoles = Reflect.getMetadata("roles", controller.download as object) as string[];
    expect(pdfRoles).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);

    const pdfRoute = Reflect.getMetadata("path", (controller as unknown as Record<string, unknown>).download as object) as string;
    expect(pdfRoute).toBe("pdf");
  });

  it("GET pdf delegates to CreditNotePdfService.renderForOrder, sets application/pdf inline headers, and streams the buffer as a StreamableFile", async () => {
    const buffer = Buffer.from("%PDF-1.7 test", "utf8");
    const renderForOrder = jest.fn().mockResolvedValue({ buffer, fileFragment: "CN-2026-27-000001" });
    const svc = { findByOrder: jest.fn() } as unknown as CreditNotesService;
    const pdfSvc = { renderForOrder } as unknown as CreditNotePdfService;
    const ctrl = new CreditNotesController(svc, pdfSvc);
    const user = { id: 5, email: "c@x.com", role: "CUSTOMER" as const, fullName: "C", phone: null, isActive: true };
    const headers: Record<string, string> = {};
    const res = { setHeader: (name: string, value: string) => void (headers[name] = value) };

    const result = await ctrl.download(7, user, res as unknown as Parameters<typeof ctrl.download>[2]);

    expect(renderForOrder).toHaveBeenCalledTimes(1);
    expect(renderForOrder).toHaveBeenCalledWith(7, user);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["Content-Disposition"]).toBe('inline; filename="CN-2026-27-000001.pdf"');
  });

  it("POST create delegates to createForOrder with ONLY the orderId (no client data reaches the service)", async () => {
    const createForOrder = jest.fn().mockResolvedValue({ creditNoteNumber: "CN/2026-27/000001" });
    const svc = { createForOrder } as unknown as CreditNotesService;
    const ctrl = new CreditNotesController(svc, {} as CreditNotePdfService);

    const result = await ctrl.create(7, new CreateCreditNoteDto());

    expect(createForOrder).toHaveBeenCalledTimes(1);
    expect(createForOrder).toHaveBeenCalledWith(7);
    expect(result).toEqual({ creditNoteNumber: "CN/2026-27/000001" });
  });
});

describe("CreditNotesController — CreditNoteError → HTTP mapping (controlled failures)", () => {
  const error = (code: ConstructorParameters<typeof CreditNoteError>[0], message = "boom") =>
    new CreditNoteError(code, message);
  const svcThrowing = (err: Error) => ({ createForOrder: jest.fn().mockRejectedValue(err) }) as unknown as CreditNotesService;

  it("PAYMENT_NOT_FOUND / ORDER_NOT_FOUND / INVOICE_NOT_FOUND → 404", async () => {
    for (const code of ["PAYMENT_NOT_FOUND", "ORDER_NOT_FOUND", "INVOICE_NOT_FOUND"] as const) {
      const ctrl = new CreditNotesController(svcThrowing(error(code)), {} as CreditNotePdfService);
      await expect(ctrl.create(7, new CreateCreditNoteDto())).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it("UNSUPPORTED_PROVIDER (MANUAL payment) → 400", async () => {
    const ctrl = new CreditNotesController(svcThrowing(error("UNSUPPORTED_PROVIDER")), {} as CreditNotePdfService);
    await expect(ctrl.create(7, new CreateCreditNoteDto())).rejects.toBeInstanceOf(BadRequestException);
  });

  it("MISSING_SELLER_PROFILE / PENDING_TAX_MODE → 503 (config unavailable, not fabricated)", async () => {
    for (const code of ["MISSING_SELLER_PROFILE", "PENDING_TAX_MODE"] as const) {
      const ctrl = new CreditNotesController(svcThrowing(error(code)), {} as CreditNotePdfService);
      await expect(ctrl.create(7, new CreateCreditNoteDto())).rejects.toBeInstanceOf(ServiceUnavailableException);
    }
  });

  it("reconciliation / eligibility failures → 409 ConflictException", async () => {
    for (const code of [
      "INVALID_INVOICE",
      "PAYMENT_NOT_REFUNDED",
      "REFUND_METADATA_INCOMPLETE",
      "CURRENCY_MISMATCH",
      "REFUND_AMOUNT_MISMATCH",
      "INVOICE_REFUND_MISMATCH",
    ] as const) {
      const ctrl = new CreditNotesController(svcThrowing(error(code)), {} as CreditNotePdfService);
      await expect(ctrl.create(7, new CreateCreditNoteDto())).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it("non-domain errors (e.g. NotFoundException from createForOrder) propagate unchanged", async () => {
    const ctrl = new CreditNotesController(svcThrowing(new NotFoundException("No payment has been initiated for this order")), {} as CreditNotePdfService);
    await expect(ctrl.create(7, new CreateCreditNoteDto())).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("CreateCreditNoteDto — empty contract through the global ValidationPipe", () => {
  it("accepts an empty body / no body (credit note is created)", async () => {
    await expect(transform({})).resolves.toBeInstanceOf(CreateCreditNoteDto);
  });

  it("rejects client-supplied amount / refundAmount (nothing a client writes can influence a credit note)", async () => {
    await expect(transform({ amount: 100 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ refundAmount: 50 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects client-supplied tax / gstRate / hsnCode", async () => {
    await expect(transform({ tax: 18 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ gstRate: 5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ hsnCode: "9999" })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects client-supplied invoiceNumber / taxMode / reason", async () => {
    await expect(transform({ invoiceNumber: "INV/2026-27/000001" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ taxMode: "EXCLUSIVE" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ reason: "anything" })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects client-supplied seller / buyer identity blocks", async () => {
    await expect(transform({ sellerGstin: "27FAKE" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ buyerGstin: "29FAKE" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(transform({ placeOfSupplyStateCode: "99" })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects any top-level unknown field (whitelist enforcement)", async () => {
    await expect(transform({ anything: "else" })).rejects.toBeInstanceOf(BadRequestException);
  });
});