import { MedicineTaxClassificationController } from "./medicine-tax-classification.controller";
import { MedicineTaxClassificationService } from "./medicine-tax-classification.service";

describe("MedicineTaxClassificationController — authorization metadata", () => {
  const controller = new MedicineTaxClassificationController({} as MedicineTaxClassificationService);

  it("both routes are guarded at the CONTROLLER level by JwtAuthGuard + RolesGuard (no public variant)", () => {
    const guards = Reflect.getMetadata("__guards__", MedicineTaxClassificationController) as Function[];
    expect(guards).toHaveLength(2);
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");

    // No per-route guard overrides that could accidentally open one route.
    for (const method of ["find", "update"]) {
      const routeGuards = Reflect.getMetadata("__guards__", controller[method as keyof MedicineTaxClassificationController]) as Function[] | undefined;
      expect(routeGuards ?? []).toHaveLength(0);
    }
  });

  it("GET is STAFF/ADMIN only — CUSTOMER is blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", controller.find) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("PATCH is STAFF/ADMIN only — CUSTOMER is blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", controller.update) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("the controller is a sub-resource of /api/medicines/:id — not a top-level route", () => {
    const path = Reflect.getMetadata("path", MedicineTaxClassificationController) as string;
    expect(path).toBe("medicines/:id/tax-classification");
    expect(path).not.toBe("medicines");
  });
});