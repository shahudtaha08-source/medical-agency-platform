import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { parseClientCatalogCsv } from "./client-catalog-parser";
import {
  ClientCatalogRow,
  NormalizedClientRow,
  normalizeRow,
} from "./client-catalog-row";
import {
  ClientCatalogPreviewRow,
  MatchedClientCatalogImportResult,
  buildImportPreview,
  toClientCatalogPreviewMatch,
} from "./import-preview";
import {
  MasterCandidate,
  MatchResult,
  matchMasterMedicine,
} from "./match-master-medicine";
import { RowIssue, validateRow } from "./row-validation";

/**
 * PREVIEW-ONLY import foundation (data-independent).
 *
 * NO write methods exist here — on purpose. The future confirmed import
 * (client file → parse → normalize → match → PREVIEW → HUMAN REVIEW →
 * CONFIRM → create/update ShopMedicine) will build on these boundaries in
 * a later phase. Nothing in this service creates, updates, or deletes any
 * database record: only findMany reads against the Master Catalog.
 */
@Injectable()
export class CatalogImportService {
  private readonly logger = new Logger(CatalogImportService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Match one raw client row: normalize → validate shop fields → match. */
  async matchOne(row: ClientCatalogRow): Promise<{
    normalized: NormalizedClientRow;
    issues: RowIssue[];
    match: MatchResult;
  }> {
    const normalized = normalizeRow(row);
    const issues = validateRow(row);
    const match = await this.matchNormalized(normalized);
    return { normalized, issues, match };
  }

  /** Read-only candidate lookup + conservative tiered matching. */
  async matchNormalized(normalized: NormalizedClientRow): Promise<MatchResult> {
    const candidates = await this.findCandidates(normalized);
    return matchMasterMedicine(normalized, candidates);
  }

  /**
   * Full import preview pipeline for a CSV document: parse -> normalize ->
   * validate -> master match. READ-ONLY: matching looks up targeted Master
   * Medicine candidates (bounded, indexed-equality/prefix-friendly reads);
   * this method never creates, updates, or deletes anything.
   *
   * Invalid rows (Phase 3.8A validation failures) are NEVER matched — they
   * keep importable=false and match=null. Valid rows receive one of
   * MATCHED / UNMATCHED / AMBIGUOUS.
   *
   * @throws ClientCatalogParseError for structurally invalid CSV
   */
  async previewCsv(input: string): Promise<MatchedClientCatalogImportResult> {
    const base = buildImportPreview(parseClientCatalogCsv(input));
    let matchedRows = 0;
    let unmatchedRows = 0;
    let ambiguousRows = 0;

    const rows: ClientCatalogPreviewRow[] = [];
    for (const row of base.rows) {
      if (!row.importable) {
        rows.push({ ...row, match: null });
        continue;
      }

      const result = await this.matchNormalized(row.normalized);
      if (result.status === "MATCHED") matchedRows += 1;
      else if (result.status === "AMBIGUOUS") ambiguousRows += 1;
      else unmatchedRows += 1;

      rows.push({ ...row, match: toClientCatalogPreviewMatch(result) });
    }

    this.logger.log(
      `Import preview for ${base.totalRows} rows: ${matchedRows} matched, ` +
        `${ambiguousRows} ambiguous, ${unmatchedRows} unmatched (no writes performed)`,
    );

    return {
      ...base,
      rows,
      matchedRows,
      unmatchedRows,
      ambiguousRows,
    };
  }

  /**
   * Fetch possible Master Medicines for a row. Broad but bounded reads:
   * by clientSku-as-exact-name (some clients use the brand name as SKU)
   * and by first-token name search. Unioned and de-duplicated, capped.
   * orderBy id asc keeps the candidate array deterministic for review.
   */
  private async findCandidates(
    normalized: NormalizedClientRow,
  ): Promise<MasterCandidate[]> {
    const select = {
      id: true,
      name: true,
      manufacturerId: true,
      packSizeRaw: true,
      packForm: true,
      ingredientName: true,
      strengthValue: true,
      strengthUnit: true,
      productFamily: true,
      compositionParsed: true,
      manufacturer: { select: { name: true } },
    } satisfies Prisma.MedicineSelect;

    const nameToken = normalized.name?.split(/\s+/)[0] ?? null;
    const sku = normalized.clientSku;

    const filters: Prisma.MedicineWhereInput[] = [];
    if (sku) filters.push({ name: { equals: sku, mode: Prisma.QueryMode.insensitive } });
    if (nameToken) {
      filters.push({ name: { contains: nameToken, mode: Prisma.QueryMode.insensitive } });
    }
    if (filters.length === 0) return [];

    const rows = await this.prisma.medicine.findMany({
      where: { OR: filters },
      select,
      // Bounded on purpose: the pure matcher re-verifies every rule in
      // memory, so a capped candidate set can never fabricate a match.
      take: 250,
      orderBy: { id: "asc" },
    });

    const seen = new Set<number>();
    const candidates: MasterCandidate[] = [];
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      candidates.push({
        id: r.id,
        name: r.name,
        manufacturerId: r.manufacturerId,
        manufacturerName: r.manufacturer?.name ?? "",
        packSizeRaw: r.packSizeRaw,
        packForm: r.packForm,
        ingredientName: r.ingredientName,
        strengthValue: r.strengthValue === null ? null : Number(r.strengthValue),
        strengthUnit: r.strengthUnit,
        productFamily: r.productFamily,
        compositionParsed: r.compositionParsed,
      });
    }
    return candidates;
  }

  /**
   * Build a non-persisted preview for a batch of client rows.
   * Counts every phase-required bucket; per-row entries carry the proposed
   * shop mapping for MATCHED rows and reasons for everything else.
   * WRITES NOTHING.
   */
  async buildPreview(rows: ClientCatalogRow[]) {
    const summary = {
      totalRows: rows.length,
      matched: 0,
      unmatched: 0,
      ambiguous: 0,
      invalidPrice: 0,
      invalidDiscount: 0,
      missingPrice: 0,
      rowsRequiringReview: 0,
    };

    const results = [];
    for (const row of rows) {
      const { normalized, issues, match } = await this.matchOne(row);

      if (issues.includes("NEGATIVE_PRICE")) summary.invalidPrice += 1;
      if (issues.includes("MISSING_PRICE")) summary.missingPrice += 1;
      if (issues.includes("INVALID_DISCOUNT")) summary.invalidDiscount += 1;

      if (match.status === "MATCHED") summary.matched += 1;
      else if (match.status === "AMBIGUOUS") summary.ambiguous += 1;
      else summary.unmatched += 1;

      const needsReview = match.status !== "MATCHED" || issues.length > 0;
      if (needsReview) summary.rowsRequiringReview += 1;

      results.push({
        clientRow: normalized,
        matchStatus: match.status,
        medicineId: match.medicineId,
        reason: match.reason,
        tier: match.tier,
        candidates: match.candidates,
        issues,
        // Proposed shop mapping — for MATCHED rows only, straight from the
        // client row. NEVER Master MRP, NEVER InventoryBatch prices.
        proposedShopMedicine:
          match.status === "MATCHED" && issues.length === 0
            ? {
                medicineId: match.medicineId,
                sellingPrice: normalized.sellingPrice,
                discountPercent: normalized.discountPercent,
                isActive: normalized.isActive,
              }
            : null,
      });
    }

    this.logger.log(
      `Preview built for ${summary.totalRows} rows: ${summary.matched} matched, ` +
        `${summary.ambiguous} ambiguous, ${summary.unmatched} unmatched (no writes performed)`,
    );

    return { summary, results };
  }
}
