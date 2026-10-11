import { StreamableFile } from "@nestjs/common";
import { InvoicesRegisterController } from "./invoices-register.controller";
import { InvoiceService } from "./invoice.service";
import { InvoicePdfService } from "./invoice-pdf.service";
import { UnifiedInvoiceRegisterService } from "./unified-invoice-register.service";

/**
 * InvoicesRegisterController — the STAFF/ADMIN invoice register.
 *
 *   GET /api/invoices              (Phase 5.11 — frozen invoices only)
 *   GET /api/invoices/unified      (Phase 1.2 — online + offline + purchase)
 *   GET /api/invoices/:id          (frozen invoice by id)
 *   GET /api/invoices/:id/pdf      (retrieve / reprint)
 *
 * These tests pin the authorization surface (controller guards, STAFF+ADMIN
 * roles, no mutation handlers), the pure delegation to the three services, and
 * the static-before-parameterized route order (so `unified` is never captured
 * by `:id`).
 */

function buildController(
  invoiceService: Partial<InvoiceService> = {},
  pdfService: Partial<InvoicePdfService> = {},
  unifiedService: Partial<UnifiedInvoiceRegisterService> = {},
): InvoicesRegisterController {
  return new InvoicesRegisterController(
    invoiceService as InvoiceService,
    pdfService as InvoicePdfService,
    unifiedService as UnifiedInvoiceRegisterService,
  );
}

describe("InvoicesRegisterController — GET /api/invoices register", () => {
  it("is mounted at the top-level 'invoices' path (register, not order-scoped)", () => {
    const path = Reflect.getMetadata("path", InvoicesRegisterController) as string;
    expect(path).toBe("invoices");
  });

  it("is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (unauthenticated → 401)", () => {
    const guards = Reflect.getMetadata("__guards__", InvoicesRegisterController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is STAFF + ADMIN only — CUSTOMER is rejected with 403 by the guard before the service", () => {
    const controller = buildController();
    const roles = Reflect.getMetadata("roles", controller.findAll) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
  });

  it("exposes READ ONLY — no create/patch/delete handlers exist on the register", () => {
    const controller = buildController();
    const proto = Object.getPrototypeOf(controller) as object;
    const methods = Object.getOwnPropertyNames(proto);
    expect(methods).toContain("findAll");
    expect(methods).not.toContain("create");
    expect(methods).not.toContain("update");
    expect(methods).not.toContain("remove");
    expect(methods).not.toContain("delete");
    expect(methods).not.toContain("patch");
  });

  it("filters arrive through a QueryInvoicesDto and are delegated unchanged to InvoiceService.findAllRegister", async () => {
    const findAllRegister = jest
      .fn()
      .mockImplementation(async (q: { page?: number; pageSize?: number }) => ({
        data: [],
        meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total: 0, totalPages: 0 },
      }));
    const ctrl = buildController({ findAllRegister } as unknown as Partial<InvoiceService>);

    const query = {
      page: 2,
      pageSize: 50,
      invoiceNumber: "INV/2026",
      orderId: 7,
      customerEmail: "alice@example.com",
      fromDate: "2026-09-01",
      toDate: "2026-09-30",
    } as Parameters<typeof ctrl.findAll>[0];

    const result = await ctrl.findAll(query);

    expect(findAllRegister).toHaveBeenCalledTimes(1);
    expect(findAllRegister).toHaveBeenCalledWith(query);
    expect(result.meta.page).toBe(2);
  });

  it("delegates with empty query defaults for an unfiltered first page", async () => {
    const findAllRegister = jest.fn().mockResolvedValue({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
    const ctrl = buildController({ findAllRegister } as unknown as Partial<InvoiceService>);

    await ctrl.findAll({} as Parameters<typeof ctrl.findAll>[0]);

    expect(findAllRegister).toHaveBeenCalledWith({});
  });

  it("findAllUnified (GET unified) is STAFF + ADMIN only and delegates the query to UnifiedInvoiceRegisterService", async () => {
    const findAll = jest.fn().mockResolvedValue({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
    const ctrl = buildController({}, {}, { findAll } as unknown as Partial<UnifiedInvoiceRegisterService>);

    const roles = Reflect.getMetadata("roles", ctrl.findAllUnified) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);

    const query = { page: 3, pageSize: 25, source: "PURCHASE", search: "acme" } as Parameters<typeof ctrl.findAllUnified>[0];
    const result = await ctrl.findAllUnified(query);

    expect(findAll).toHaveBeenCalledWith(query);
    expect(result.meta.page).toBe(1);
  });

  it("declares the static 'unified' route BEFORE the parameterized ':id' route (unified is never parsed as an id)", () => {
    const unifiedPath = Reflect.getMetadata("path", InvoicesRegisterController.prototype.findAllUnified) as string;
    const idPath = Reflect.getMetadata("path", InvoicesRegisterController.prototype.findOne) as string;
    expect(unifiedPath).toBe("unified");
    expect(idPath).toBe(":id");
    const methods = Object.getOwnPropertyNames(InvoicesRegisterController.prototype);
    expect(methods.indexOf("findAllUnified")).toBeLessThan(methods.indexOf("findOne"));
  });

  it("findOne (GET :id) is STAFF + ADMIN only and delegates the id to InvoiceService.findById", async () => {
    const findById = jest.fn().mockResolvedValue({ id: 42, invoiceNumber: "INV-2026-27-000042" });
    const ctrl = buildController({ findById } as unknown as Partial<InvoiceService>);

    const roles = Reflect.getMetadata("roles", ctrl.findOne) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);

    const result = await ctrl.findOne(42);
    expect(findById).toHaveBeenCalledWith(42);
    expect(result).toEqual({ id: 42, invoiceNumber: "INV-2026-27-000042" });
  });

  it("downloadPdf (GET :id/pdf) is STAFF + ADMIN only, renders by id, sets inline application/pdf headers, and streams the buffer", async () => {
    const buffer = Buffer.from("%PDF-1.7 frozen", "utf8");
    const renderById = jest.fn().mockResolvedValue({ buffer, fileFragment: "INV-2026-27-000042" });
    const ctrl = buildController({}, { renderById } as unknown as Partial<InvoicePdfService>);

    const roles = Reflect.getMetadata("roles", ctrl.downloadPdf) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);

    const headers: Record<string, string> = {};
    const res = { setHeader: (name: string, value: string) => void (headers[name] = value) };

    const result = await ctrl.downloadPdf(42, res as unknown as Parameters<typeof ctrl.downloadPdf>[1]);

    expect(renderById).toHaveBeenCalledTimes(1);
    expect(renderById).toHaveBeenCalledWith(42);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["Content-Disposition"]).toBe('inline; filename="INV-2026-27-000042.pdf"');
  });
});
