import { PaymentsRegisterController } from "./payments-register.controller";
import { PaymentsService } from "./payments.service";

/**
 * PaymentsRegisterController — GET /api/payments (Phase 5.11 reconciliation
 * register). Read-only, STAFF/ADMIN-only, separate from the order-scoped
 * PaymentsController and the unauthenticated Razorpay webhook.
 */
describe("PaymentsRegisterController — GET /api/payments register", () => {
  it("is mounted at the top-level 'payments' path (register, not order-scoped)", () => {
    const path = Reflect.getMetadata("path", PaymentsRegisterController) as string;
    expect(path).toBe("payments");
  });

  it("is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (unauthenticated → 401)", () => {
    const guards = Reflect.getMetadata("__guards__", PaymentsRegisterController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is STAFF + ADMIN only — CUSTOMER is rejected with 403 by the guard before the service", () => {
    const controller = new PaymentsRegisterController({} as PaymentsService);
    const roles = Reflect.getMetadata("roles", controller.findAll) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
  });

  it("exposes READ ONLY — no payment-creation/mutation handlers exist on the register", () => {
    const controller = new PaymentsRegisterController({} as PaymentsService);
    const proto = Object.getPrototypeOf(controller) as object;
    const methods = Object.getOwnPropertyNames(proto);
    expect(methods).toContain("findAll");
    expect(methods).not.toContain("create");
    expect(methods).not.toContain("initiate");
    expect(methods).not.toContain("verify");
    expect(methods).not.toContain("refund");
    expect(methods).not.toContain("webhook");
    expect(methods).not.toContain("update");
    expect(methods).not.toContain("delete");
    expect(methods).not.toContain("patch");
  });

  it("delegates the full query (status, provider, order id, payment id, dates) unchanged to PaymentsService.findAllRegister", async () => {
    const findAllRegister = jest
      .fn()
      .mockImplementation(async (q: { page?: number; pageSize?: number }) => ({
        data: [],
        meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total: 0, totalPages: 0 },
      }));
    const svc = { findAllRegister } as unknown as PaymentsService;
    const ctrl = new PaymentsRegisterController(svc);

    const query = {
      status: "SUCCEEDED",
      provider: "RAZORPAY",
      orderId: 7,
      paymentId: 33,
      fromDate: "2026-09-01",
      toDate: "2026-09-30",
    } as Parameters<typeof ctrl.findAll>[0];

    const result = await ctrl.findAll(query);

    expect(findAllRegister).toHaveBeenCalledTimes(1);
    expect(findAllRegister).toHaveBeenCalledWith(query);
    expect(result.meta.page).toBe(1);
  });
});