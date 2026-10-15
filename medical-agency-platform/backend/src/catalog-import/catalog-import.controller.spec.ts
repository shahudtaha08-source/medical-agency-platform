import "reflect-metadata";
import { BadRequestException, ExecutionContext, ForbiddenException, RequestMethod } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@prisma/client";
import { CatalogImportController, CATALOG_IMPORT_FILE_FIELD, CATALOG_IMPORT_MAX_BYTES, isSupportedCsvUpload } from "./catalog-import.controller";
import { CatalogImportService } from "./catalog-import.service";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { parseClientCatalogCsv, ClientCatalogParseError } from "./client-catalog-parser";
import type { MatchedClientCatalogImportResult } from "./import-preview";
import type { ConfirmCatalogImportDto } from "./dto/confirm-catalog-import.dto";

// Nest stores route metadata on the method function (descriptor.value) under
// these keys (see @nestjs/common/constants) — they are intentionally NOT
// re-exported from the public "@nestjs/common" barrel, so use the literals.
const PATH_METADATA = "path";
const METHOD_METADATA = "method";

const VALID_CSV =
  "Sku,Name,Manufacturer,Selling Price,Discount,Active,Pack Size\n" +
  "19,DLO650,Dolo 650 Tablet,Cipla,5,true,10 x 10\n";

function csvFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: CATALOG_IMPORT_FILE_FIELD,
    originalname: "catalog.csv",
    encoding: "7bit",
    mimetype: "text/csv",
    size: Buffer.byteLength(VALID_CSV),
    buffer: Buffer.from(VALID_CSV, "utf8"),
    ...overrides,
  } as Express.Multer.File;
}

function createServiceMock(): { previewCsv: jest.Mock; confirm: jest.Mock } {
  return { previewCsv: jest.fn(), confirm: jest.fn() };
}

describe("CatalogImportController authorization metadata", () => {
  it("exposes POST /catalog-import/preview", () => {
    const handler = CatalogImportController.prototype.preview;
    // Nest defines route metadata on the method function (mapping decorator).
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe("preview");
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, CatalogImportController)).toBe("catalog-import");
  });

  it("requires exactly the STAFF and ADMIN roles at the controller level", () => {
    const roles = Reflect.getMetadata("roles", CatalogImportController) as Role[] | undefined;
    expect(roles).toEqual([Role.STAFF, Role.ADMIN]);
  });

  it("is guarded by JwtAuthGuard + RolesGuard", () => {
    const guards = Reflect.getMetadata("__guards__", CatalogImportController) as Function[];
    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
  });

  it("applies a single file interceptor on the 'file' field with a 10 MB size limit", () => {
    const interceptors = Reflect.getMetadata("__interceptors__", CatalogImportController.prototype.preview) as unknown[];
    expect(interceptors).toHaveLength(1);
    const interceptorConstructor = interceptors[0] as { prototype?: { intercept?: unknown } };
    // FileInterceptor returns an implementation of Nest's CallHandler contract.
    expect(typeof interceptorConstructor).toBe("function");
    expect(typeof interceptorConstructor.prototype?.intercept).toBe("function");
    expect(CATALOG_IMPORT_FILE_FIELD).toBe("file");
    // Oversized uploads are rejected by multer (mapped to HTTP 413 by the
    // platform-express exception transformer) before the handler runs.
    expect(CATALOG_IMPORT_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("CatalogImportController RolesGuard enforcement on the preview route", () => {
  const guard = new RolesGuard(new Reflector());

  function contextForRole(role: Role | undefined): ExecutionContext {
    return {
      getHandler: () => CatalogImportController.prototype.preview,
      getClass: () => CatalogImportController,
      switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
    } as unknown as ExecutionContext;
  }

  it("allows STAFF", () => {
    expect(guard.canActivate(contextForRole(Role.STAFF))).toBe(true);
  });

  it("allows ADMIN", () => {
    expect(guard.canActivate(contextForRole(Role.ADMIN))).toBe(true);
  });

  it("rejects CUSTOMER with 403 (ForbiddenException)", () => {
    expect(() => guard.canActivate(contextForRole(Role.CUSTOMER))).toThrow(ForbiddenException);
  });

  it("rejects unauthenticated requests (no user) with 403", () => {
    expect(() => guard.canActivate(contextForRole(undefined))).toThrow(ForbiddenException);
  });
});

describe("isSupportedCsvUpload", () => {
  function file(originalname: string, mimetype: string): Express.Multer.File {
    return { originalname, mimetype, size: 10, buffer: Buffer.from("x") } as Express.Multer.File;
  }

  it("accepts a .csv name with text/csv", () => {
    expect(isSupportedCsvUpload(file("catalog.csv", "text/csv"))).toBe(true);
  });

  it("accepts a .csv name served as octet-stream", () => {
    expect(isSupportedCsvUpload(file("catalog.csv", "application/octet-stream"))).toBe(true);
  });

  it("accepts a text/plain upload without a .csv extension", () => {
    expect(isSupportedCsvUpload(file("catalog-2026-09-19", "text/plain"))).toBe(true);
  });

  it("rejects .xlsx (spreadsheet mimetype)", () => {
    expect(
      isSupportedCsvUpload(
        file("catalog.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
      ),
    ).toBe(false);
  });

  it("rejects .xls", () => {
    expect(isSupportedCsvUpload(file("catalog.xls", "application/vnd.ms-excel"))).toBe(false);
  });

  it("rejects PDF / images / archives even with a .csv-looking filename", () => {
    expect(isSupportedCsvUpload(file("catalog.csv", "application/pdf"))).toBe(false);
    expect(isSupportedCsvUpload(file("catalog.csv", "image/png"))).toBe(false);
    expect(isSupportedCsvUpload(file("catalog.csv", "application/zip"))).toBe(false);
  });

  it("rejects unknown non-CSV binaries", () => {
    expect(isSupportedCsvUpload(file("payload.dat", "application/x-foobar"))).toBe(false);
  });

  it("rejects an upload with neither filename nor mimetype", () => {
    expect(isSupportedCsvUpload(file("", ""))).toBe(false);
  });
});

describe("CatalogImportController preview behavior", () => {
  let controller: CatalogImportController;
  let service: { previewCsv: jest.Mock; confirm: jest.Mock };

  beforeEach(() => {
    service = createServiceMock();
    controller = new CatalogImportController(service as unknown as CatalogImportService);
  });

  it("decodes the multipart buffer to UTF-8 and returns the service preview unchanged", async () => {
    const expected: MatchedClientCatalogImportResult = {
      headers: ["Sku", "Name", "Manufacturer", "Selling Price", "Discount", "Active", "Pack Size"],
      totalRows: 1,
      validRows: 1,
      invalidRows: 0,
      matchedRows: 1,
      unmatchedRows: 0,
      ambiguousRows: 0,
      rows: [],
      errors: [],
    };
    service.previewCsv.mockResolvedValue(expected);

    await expect(controller.preview(csvFile())).resolves.toBe(expected);
    expect(service.previewCsv).toHaveBeenCalledTimes(1);
    // The exact decoded string (not a raw Buffer) reaches the parser.
    expect(service.previewCsv).toHaveBeenCalledWith(VALID_CSV);
  });

  it("propagates the UTF-8 decoding exactly (multi-byte content survives)", async () => {
    const csv = 'Name,Selling Price\n"Café 500","1.5"\n';
    service.previewCsv.mockResolvedValue(null);
    await controller.preview(
      csvFile({ originalname: "menu.csv", mimetype: "text/csv", buffer: Buffer.from(csv, "utf8"), size: Buffer.byteLength(csv) }),
    );
    expect(service.previewCsv).toHaveBeenCalledWith(csv);
  });

  it("rejects with 400 when no file is uploaded", async () => {
    await expect(controller.preview(undefined as unknown as Express.Multer.File)).rejects.toThrow(BadRequestException);
    expect(service.previewCsv).not.toHaveBeenCalled();
  });

  it("rejects with 400 when the file is empty", async () => {
    await expect(controller.preview(csvFile({ size: 0, buffer: Buffer.alloc(0) }))).rejects.toThrow(
      BadRequestException,
    );
    expect(service.previewCsv).not.toHaveBeenCalled();
  });

  it("rejects with 400 for an unsupported format (XLSX) before any parsing", async () => {
    const xlsx = csvFile({
      originalname: "catalog.xlsx",
      mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const error = await controller.preview(xlsx).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toContain("not yet available");
    expect(service.previewCsv).not.toHaveBeenCalled();
  });

  it("maps a malformed-CSV parse error to 400 with the parser's message", async () => {
    // Authentic CsvError from the parser itself (unterminated quote).
    let parseError: ClientCatalogParseError | undefined;
    try {
      parseClientCatalogCsv('Name,Selling Price\n"Dolo 650","1,000');
    } catch (err) {
      parseError = err as ClientCatalogParseError;
    }
    expect(parseError).toBeInstanceOf(ClientCatalogParseError);
    service.previewCsv.mockRejectedValue(parseError);

    const error = await controller.preview(csvFile()).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe((parseError as ClientCatalogParseError).message);
  });

  it("rethrows unexpected service errors without leaking a wrapped message", async () => {
    const boom = new Error("boom");
    service.previewCsv.mockRejectedValue(boom);

    const error = await controller.preview(csvFile()).catch((err: unknown) => err);
    expect(error).toBe(boom);
    expect(error).not.toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe("boom");
  });

  it("exposes no write surface at the preview boundary", async () => {
    service.previewCsv.mockResolvedValue(null);
    await controller.preview(csvFile());
    // Preview routes ONLY through the read-only method — never to confirm.
    expect(service.previewCsv).toHaveBeenCalledTimes(1);
    expect(service.confirm).not.toHaveBeenCalled();
  });
});

describe("CatalogImportController confirm route", () => {
  it("exposes POST /catalog-import/confirm", () => {
    const handler = CatalogImportController.prototype.confirm;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe("confirm");
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
  });

  it("takes a JSON body (no multipart file interceptor)", () => {
    const interceptors = Reflect.getMetadata(
      "__interceptors__",
      CatalogImportController.prototype.confirm,
    );
    expect(interceptors).toBeUndefined();
  });

  it("is restricted to STAFF/ADMIN through the inherited controller metadata", () => {
    const guard = new RolesGuard(new Reflector());

    function contextForRole(role: Role | undefined): ExecutionContext {
      return {
        getHandler: () => CatalogImportController.prototype.confirm,
        getClass: () => CatalogImportController,
        switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
      } as unknown as ExecutionContext;
    }

    expect(guard.canActivate(contextForRole(Role.STAFF))).toBe(true);
    expect(guard.canActivate(contextForRole(Role.ADMIN))).toBe(true);
    expect(() => guard.canActivate(contextForRole(Role.CUSTOMER))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextForRole(undefined))).toThrow(ForbiddenException);
  });

  it("delegates the JSON body to the service and returns its result unchanged", async () => {
    const service = createServiceMock();
    const controller = new CatalogImportController(service as unknown as CatalogImportService);

    const body = {
      rows: [{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 }],
    } as ConfirmCatalogImportDto;
    const expected = { requestedRows: 1, createdRows: 1, created: [] };
    service.confirm.mockResolvedValue(expected);

    await expect(controller.confirm(body)).resolves.toBe(expected);
    expect(service.confirm).toHaveBeenCalledTimes(1);
    expect(service.confirm).toHaveBeenCalledWith(body);
    expect(service.previewCsv).not.toHaveBeenCalled();
  });
});
