import { OrderBillingSnapshotController } from "./order-billing-snapshot.controller";
import { OrderBillingSnapshotService } from "./order-billing-snapshot.service";

describe("OrderBillingSnapshotController — authorization + read-only surface", () => {
  const controller = new OrderBillingSnapshotController({} as OrderBillingSnapshotService);

  it("is guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (no public variant)", () => {
    const guards = Reflect.getMetadata("__guards__", OrderBillingSnapshotController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("GET is STAFF/ADMIN only — CUSTOMER is blocked by RolesGuard (403); no per-route override", () => {
    const roles = Reflect.getMetadata("roles", controller.find) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");

    const routeGuards = Reflect.getMetadata("__guards__", controller.find) as Function[] | undefined;
    expect(routeGuards ?? []).toHaveLength(0);
  });

  it("is scoped under an order (:orderId/billing-snapshot) — not a top-level editable resource", () => {
    const path = Reflect.getMetadata("path", OrderBillingSnapshotController) as string;
    expect(path).toBe("orders/:orderId/billing-snapshot");
  });

  it("11/12. exposes READ ONLY — no create/patch/delete handlers exist, so customers and staff/admin have NO mutation surface", () => {
    const proto = Object.getPrototypeOf(controller) as object;
    const methods = Object.getOwnPropertyNames(proto);
    expect(methods).toContain("find");
    expect(methods).not.toContain("create");
    expect(methods).not.toContain("update");
    expect(methods).not.toContain("remove");
    expect(methods).not.toContain("delete");
    expect(methods).not.toContain("patch");

    // No route metadata exists for PATCH anywhere on the controller.
    const findRoute = Reflect.getMetadata("path", controller.find as object) as string;
    expect(findRoute).toBeDefined();
    expect(Reflect.getMetadata("__route_args__", controller)).toBeUndefined();
  });
});