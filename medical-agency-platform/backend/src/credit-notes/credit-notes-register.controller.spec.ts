import { CreditNotesRegisterController } from "./credit-notes-register.controller";
import { CreditNotesService } from "./credit-notes.service";

/**
 * CreditNotesRegisterController — GET /api/credit-notes (Phase 5.11 register).
 *
 * Read-only, STAFF/ADMIN-only register, deliberately separate from the
 * order-scoped CreditNotesController. Tests pin the authorization surface
 * (guards, STAFF+ADMIN roles, no mutation handlers) and pure delegation.
 */
describe("CreditNotesRegisterController — GET /api/credit-notes register", () => {
  it("is mounted at the top-level 'credit-notes' path (register, not order-scoped)", () => {
    const path = Reflect.getMetadata("path", CreditNotesRegisterController) as string;
    expect(path).toBe("credit-notes");
  });

  it("is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (unauthenticated → 401)", () => {
    const guards = Reflect.getMetadata("__guards__", CreditNotesRegisterController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is STAFF + ADMIN only — CUSTOMER is rejected with 403 by the guard before the service", () => {
    const controller = new CreditNotesRegisterController({} as CreditNotesService);
    const roles = Reflect.getMetadata("roles", controller.findAll) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
  });

  it("exposes READ ONLY — no create/edit/void handlers exist on the register", () => {
    const controller = new CreditNotesRegisterController({} as CreditNotesService);
    const proto = Object.getPrototypeOf(controller) as object;
    const methods = Object.getOwnPropertyNames(proto);
    expect(methods).toContain("findAll");
    expect(methods).not.toContain("create");
    expect(methods).not.toContain("update");
    expect(methods).not.toContain("void");
    expect(methods).not.toContain("remove");
    expect(methods).not.toContain("delete");
    expect(methods).not.toContain("patch");
  });

  it("delegates the full query (CN number, invoice number, order, email, dates) unchanged to CreditNotesService.findAllRegister", async () => {
    const findAllRegister = jest
      .fn()
      .mockImplementation(async (q: { page?: number; pageSize?: number }) => ({
        data: [],
        meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total: 0, totalPages: 0 },
      }));
    const svc = { findAllRegister } as unknown as CreditNotesService;
    const ctrl = new CreditNotesRegisterController(svc);

    const query = {
      creditNoteNumber: "CN/2026",
      invoiceNumber: "INV/2026",
      orderId: 7,
      customerEmail: "alice@example.com",
      fromDate: "2026-09-01",
      toDate: "2026-09-30",
    } as Parameters<typeof ctrl.findAll>[0];

    const result = await ctrl.findAll(query);

    expect(findAllRegister).toHaveBeenCalledTimes(1);
    expect(findAllRegister).toHaveBeenCalledWith(query);
    expect(result.meta.page).toBe(1);
  });
});