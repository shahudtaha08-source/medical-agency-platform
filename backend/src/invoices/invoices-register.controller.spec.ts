import { InvoicesRegisterController } from "./invoices-register.controller";
import { InvoiceService } from "./invoice.service";

/**
 * InvoicesRegisterController — GET /api/invoices (Phase 5.11 register).
 *
 * Read-only, STAFF/ADMIN-only register, deliberately separate from the
 * order-scoped InvoicesController. These tests pin the authorization surface
 * (guards at controller level, STAFF+ADMIN roles, no mutation handlers) and
 * the pure delegation to InvoiceService.findAllRegister.
 */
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
    const controller = new InvoicesRegisterController({} as InvoiceService);
    const roles = Reflect.getMetadata("roles", controller.findAll) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
  });

  it("exposes READ ONLY — no create/patch/delete handlers exist on the register", () => {
    const controller = new InvoicesRegisterController({} as InvoiceService);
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
    const svc = { findAllRegister } as unknown as InvoiceService;
    const ctrl = new InvoicesRegisterController(svc);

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
    const ctrl = new InvoicesRegisterController({ findAllRegister } as unknown as InvoiceService);

    await ctrl.findAll({} as Parameters<typeof ctrl.findAll>[0]);

    expect(findAllRegister).toHaveBeenCalledWith({});
  });
});