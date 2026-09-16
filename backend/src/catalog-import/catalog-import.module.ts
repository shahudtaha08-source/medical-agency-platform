import { Module } from "@nestjs/common";
import { CatalogImportService } from "./catalog-import.service";

/**
 * Future-ready client catalog import foundation.
 *
 * Preview/matching logic only — no controller exists yet, so no routes are
 * exposed. The eventual confirmed-import endpoint(s) will be Staff/Admin
 * only and will be added in a later phase with real client data.
 */
@Module({
  providers: [CatalogImportService],
  exports: [CatalogImportService],
})
export class CatalogImportModule {}
