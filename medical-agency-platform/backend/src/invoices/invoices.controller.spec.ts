import { StreamableFile } from "@nestjs/common";
import { InvoicesController } from "./invoices.controller";
import { InvoiceService } from "./invoice.service";
import { InvoicePdfService } from "./invoice-pdf.service";

describe("InvoicesController — authorization + read-only surface", () => {
  const controller = new InvoicesController({} as InvoiceService, {} as InvoicePdfService);

  it("5. is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (no public variant)", () => {
    const guards = Reflect.getMetadata("__guards__", InvoicesController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("6. GET is CUSTOMER + STAFF + ADMIN — a customer may read their OWN order's invoice only (ownership enforced under the hood)", () => {
    const roles = Reflect.getMetadata("roles", controller.find) as string[];
    expect(roles).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);

    const routeGuards = Reflect.getMetadata("__guards__", controller.find) as Function[] | undefined;
    expect(routeGuards ?? []).toHaveLength(0);
  });

  it("7. is scoped under an order (orders/:orderId/invoice) — the invoice belongs to ONE order forever, not a top-level resource", () => {
    const path = Reflect.getMetadata("path", InvoicesController) as string;
    expect(path).toBe("orders/:orderId/invoice");
  });

  it("8. exposes READ ONLY — no create/patch/delete handlers, so no mutation surface exists at all (creation is internal-only)", () => {
    const proto = Object.getPrototypeOf(controller) as object;
    const methods = Object.getOwnPropertyNames(proto);
    expect(methods).toContain("find");
    expect(methods).not.toContain("create");
    expect(methods).not.toContain("update");
    expect(methods).not.toContain("remove");
    expect(methods).not.toContain("delete");
    expect(methods).not.toContain("patch");

    const findRoute = Reflect.getMetadata("path", controller.find as object) as string;
    expect(findRoute).toBeDefined();
  });

  it("8c. GET pdf (download) is CUSTOMER + STAFF + ADMIN and is scoped under the same order route", () => {
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(controller)) as string[];
    expect(methods).toContain("download");

    const roles = Reflect.getMetadata("roles", controller.download as object) as string[];
    expect(roles).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);

    const pdfRoute = Reflect.getMetadata("path", (controller as unknown as Record<string, unknown>).download as object) as string;
    expect(pdfRoute).toBe("pdf");
  });

  it("8d. pdf download delegates to InvoicePdfService.renderForOrder, sets application/pdf inline headers, and streams the buffer as a StreamableFile", async () => {
    const buffer = Buffer.from("%PDF-1.7 test", "utf8");
    const renderForOrder = jest.fn().mockResolvedValue({ buffer, fileFragment: "INV-2026-27-000001" });
    const svc = { findByOrder: jest.fn() } as unknown as InvoiceService;
    const pdfSvc = { renderForOrder } as unknown as InvoicePdfService;
    const ctrl = new InvoicesController(svc, pdfSvc);
    const user = { id: 5, email: "c@x.com", role: "CUSTOMER" as const, fullName: "C", phone: null, isActive: true };
    const headers: Record<string, string> = {};
    const res = { setHeader: (name: string, value: string) => void (headers[name] = value) };

    const result = await ctrl.download(7, user, res as unknown as Parameters<typeof ctrl.download>[2]);

    expect(renderForOrder).toHaveBeenCalledTimes(1);
    expect(renderForOrder).toHaveBeenCalledWith(7, user);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["Content-Disposition"]).toBe('inline; filename="INV-2026-27-000001.pdf"');
  });

  it("8b. find delegates straight to the read-only findByOrder (orderId + server-identified user)", async () => {
    const findByOrder = jest.fn().mockResolvedValue({ heldBy: "service" });
    const svc = { findByOrder } as unknown as InvoiceService;
    const ctrl = new InvoicesController(svc, {} as InvoicePdfService);
    const user = { id: 5, email: "c@x.com", role: "CUSTOMER" as const, fullName: "C", phone: null, isActive: true };

    const result = await ctrl.find(7, user);

    expect(findByOrder).toHaveBeenCalledTimes(1);
    expect(findByOrder).toHaveBeenCalledWith(7, user);
    expect(result).toEqual({ heldBy: "service" });
  });
});