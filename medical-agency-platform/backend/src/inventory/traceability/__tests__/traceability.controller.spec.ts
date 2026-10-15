import { ExecutionContext, INestApplication, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { Role } from "@prisma/client";
import request from "supertest";
import { ROLES_KEY } from "../../../common/decorators/roles.decorator";
import { JwtAuthGuard } from "../../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../../common/guards/roles.guard";
import { SupplierTraceabilityController } from "../supplier-traceability.controller";
import { TraceabilityController } from "../traceability.controller";
import { TraceabilityService } from "../traceability.service";

/**
 * The traceability API is the most sensitive read surface in the system: it
 * returns supplier phone numbers, addresses, emails and GSTIN, the identity of
 * the admin who approved each bill, and the full purchase history.
 *
 * These tests go over real HTTP against a booted Nest app so they exercise the
 * actual guard chain and the actual decorator metadata, rather than asserting
 * in isolation that a guard works. A hidden nav link proves nothing here; what
 * matters is that a STAFF member holding a valid JWT still gets 403.
 */

const EMPTY_META = { page: 1, pageSize: 25, total: 0, totalPages: 1 };

function makeServiceStub() {
  return {
    findAll: jest.fn().mockResolvedValue({ data: [], meta: EMPTY_META }),
    findOne: jest.fn().mockResolvedValue({ id: 1 }),
    findMovements: jest.fn().mockResolvedValue({ data: [], meta: EMPTY_META }),
    findSupplierReceipts: jest.fn().mockResolvedValue({ supplier: {}, data: [], meta: EMPTY_META }),
  };
}

type ServiceStub = ReturnType<typeof makeServiceStub>;

describe("traceability API authorization", () => {
  const service: ServiceStub = makeServiceStub();
  const apps: INestApplication[] = [];

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
  });

  /**
   * `role === null` models an anonymous caller. The stand-in for
   * `JwtAuthGuard` throws a real `UnauthorizedException`, which Nest's own
   * exception layer turns into a 401 — so this test needs no custom filter and
   * `RolesGuard`'s 403 keeps flowing through the normal path.
   */
  async function boot(role: Role | null): Promise<INestApplication> {
    const builder = Test.createTestingModule({
      controllers: [TraceabilityController, SupplierTraceabilityController],
      providers: [Reflector, RolesGuard, { provide: TraceabilityService, useValue: service }],
    });

    // `@UseGuards(JwtAuthGuard)` resolves the guard by CLASS reference, not
    // through DI, so the real passport-backed guard has to be swapped out with
    // `overrideGuard` rather than by providing a token.
    builder
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          if (role === null) throw new UnauthorizedException();
          context.switchToHttp().getRequest().user = { id: 1, role, email: "u@e.com" };
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useClass(RolesGuard);

    const app = (await builder.compile()).createNestApplication();
    await app.init();
    apps.push(app);
    return app;
  }

  let adminApp: INestApplication;
  let staffApp: INestApplication;
  let customerApp: INestApplication;
  let anonApp: INestApplication;

  beforeAll(async () => {
    [adminApp, staffApp, customerApp, anonApp] = await Promise.all([
      boot(Role.ADMIN),
      boot(Role.STAFF),
      boot(Role.CUSTOMER),
      boot(null),
    ]);
  });

  const ROUTES = [
    "/inventory/traceability",
    "/inventory/traceability/1",
    "/inventory/traceability/1/movements",
    "/suppliers/1/receipts",
  ];

  describe("ADMIN", () => {
    it.each(ROUTES)("is allowed %s and reaches the service", async (url) => {
      const expected =
        url.endsWith("/receipts") ? service.findSupplierReceipts
        : url.endsWith("/movements") ? service.findMovements
        : url === "/inventory/traceability" ? service.findAll
        : service.findOne;
      jest.clearAllMocks();
      await request(adminApp.getHttpServer()).get(url).expect(200);
      expect(expected).toHaveBeenCalledTimes(1);
    });
  });

  describe("STAFF", () => {
    it.each(ROUTES)("is denied %s with 403", async (url) => {
      await request(staffApp.getHttpServer()).get(url).expect(403);
    });
  });

  describe("CUSTOMER", () => {
    it.each(ROUTES)("is denied %s with 403", async (url) => {
      await request(customerApp.getHttpServer()).get(url).expect(403);
    });
  });

  describe("anonymous", () => {
    it.each(ROUTES)("is denied %s with 401", async (url) => {
      await request(anonApp.getHttpServer()).get(url).expect(401);
    });
  });

  it("never reaches the service for a denied request", async () => {
    await request(staffApp.getHttpServer()).get("/inventory/traceability").expect(403);
    await request(customerApp.getHttpServer()).get("/suppliers/1/receipts").expect(403);
    expect(service.findAll).not.toHaveBeenCalled();
    expect(service.findSupplierReceipts).not.toHaveBeenCalled();
  });

  describe("decorator metadata", () => {
    it("marks the traceability controller ADMIN-only at the class level", () => {
      expect(Reflect.getMetadata(ROLES_KEY, TraceabilityController)).toEqual([Role.ADMIN]);
    });

    it("marks the supplier receipt controller ADMIN-only at the class level", () => {
      expect(Reflect.getMetadata(ROLES_KEY, SupplierTraceabilityController)).toEqual([Role.ADMIN]);
    });

    it("does not depend on a method-level override for the sensitive supplier route", () => {
      // The route is admin-only because of the CLASS decorator, so refactoring
      // or reordering any single handler cannot silently re-open it.
      expect(
        Reflect.getMetadata(ROLES_KEY, SupplierTraceabilityController.prototype.findSupplierReceipts),
      ).toBeUndefined();
    });
  });
});
