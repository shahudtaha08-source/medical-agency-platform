import { Module } from "@nestjs/common";
import { CatalogImportController } from "./catalog-import.controller";
import { CatalogImportService } from "./catalog-import.service";

/**
 * Client catalog import preview module.
 *
 * Exposes POST /api/catalog-import/preview (Staff/Admin only) which runs the
 * read-only Phase 3.8B pipeline: parse → normalize → validate → master
 * matching. Nothing is ever written during a preview. The eventual
 * confirmed-import endpoint(s) will also be Staff/Admin only and will be
 * added in a later phase with real client data.
 */
@Module({
  controllers: [CatalogImportController],
  providers: [CatalogImportService],
  exports: [CatalogImportService],
})
export class CatalogImportModule {}
