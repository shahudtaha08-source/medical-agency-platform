import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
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
import {
  ConfirmCatalogImportResult,
  assertConfirmRowsValid,
} from "./import-confirm";
import { ConfirmCatalogImportDto } from "./dto/confirm-catalog-import.dto";
import { computeFinalPrice } from "../shop-catalog/pricing";

/**
 * Client catalog import foundation.
 *
 * PREVIEW (read-only): parse → normalize → validate → master match. Nothing
 * is written by previewCsv/buildPreview/matchOne.
 *
 * CONFIRM (write path, Phase 3.8E): the reviewed preview is turned into
 * ShopMedicine entries in ONE atomic, create-only transaction. The Master
 * Medicine catalog is NEVER written — only existing Master Medicines may be
 * referenced, and no client-supplied name/manufacturer/pack/price/match
 * status is ever trusted (every medicine is re-read authoritatively).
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

  /**
   * POST /api/catalog-import/confirm — commit reviewed rows to the Shop
   * Catalog. STAFF/ADMIN only (enforced by the route guards).
   *
   * CONTRACT (all enforced server-side, nothing trusted from the preview):
   *   - CREATE-ONLY: a medicine already in the Shop Catalog is never
   *     overwritten (409). No ShopMedicine update/delete ever happens here.
   *   - The Master Medicine catalog is NEVER written (medicine.create /
   *     createMany are never called); medicineId must reference an existing
   *     Medicine (404 otherwise).
   *   - The whole request is validated BEFORE any row is created: duplicate
   *     medicineId within the request (409) and any missing/existing medicine
   *     abort the batch with zero writes.
   *   - Then every row is created inside ONE Prisma $transaction. Any failure
   *     rolls the whole batch back — no partial imports.
   *   - A concurrent insert that collides on the unique medicineId constraint
   *     (Prisma P2002) is mapped to 409; the transaction rolls back.
   *   - No inventory, stock movement, cart, order, supplier or batch writes.
   *
   * Pricing is re-derived from the request's shop-specific fields only;
   * Master MRP is never read or stored as a shop price.
   */
  async confirm(dto: ConfirmCatalogImportDto): Promise<ConfirmCatalogImportResult> {
    const rows = dto?.rows ?? [];

    // 1. Structural/business guard — defensive even outside the HTTP pipe.
    assertConfirmRowsValid(rows);

    // 2. Duplicate medicineId within one request is rejected outright: the
    //    batch is create-only, so two rows for the same medicine is a
    //    contradiction, not something to merge.
    const firstRowByMedicineId = new Map<number, number>();
    for (const row of rows) {
      const first = firstRowByMedicineId.get(row.medicineId);
      if (first !== undefined) {
        throw new ConflictException(
          `Master Medicine id ${row.medicineId} appears more than once in the ` +
            `request (rows ${first} and ${row.sourceRowNumber}). Each medicine ` +
            `may be imported at most once.`,
        );
      }
      firstRowByMedicineId.set(row.medicineId, row.sourceRowNumber);
    }
    const medicineIds = [...firstRowByMedicineId.keys()];

    // 3. Authoritative existence check — one bounded query, never N+1 and
    //    never trusting any client-supplied medicine description.
    const medicines = await this.prisma.medicine.findMany({
      where: { id: { in: medicineIds } },
      select: {
        id: true,
        name: true,
        manufacturer: { select: { name: true } },
      },
    });
    const medicineById = new Map(medicines.map((m) => [m.id, m]));

    const missing = medicineIds.filter((id) => !medicineById.has(id));
    if (missing.length > 0) {
      throw new NotFoundException(
        `Master Medicine not found: ${missing.join(", ")}`,
      );
    }

    // 4. Create-only: reject anything already in the Shop Catalog (one query,
    //    entire batch validated before a single write).
    const existing = await this.prisma.shopMedicine.findMany({
      where: { medicineId: { in: medicineIds } },
      select: { id: true, medicineId: true },
    });
    if (existing.length > 0) {
      const detail = existing
        .map((e) => `medicine ${e.medicineId} (shop entry ${e.id})`)
        .join(", ");
      throw new ConflictException(
        `Already in the Shop Catalog: ${detail}. Import is create-only and ` +
          `never overwrites existing entries.`,
      );
    }

    // 5. Whole batch validated — create every row in ONE transaction.
    let created: Awaited<ReturnType<CatalogImportService["createShopEntries"]>>;
    try {
      created = await this.createShopEntries(rows);
    } catch (err) {
      // A concurrent confirmation inserted one of these medicines between the
      // pre-check and the write. The unique constraint is the source of truth;
      // the transaction has already rolled back.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new ConflictException(
          "One or more of these medicines were added to the Shop Catalog " +
            "concurrently. Nothing was imported — refresh the preview and try again.",
        );
      }
      throw err;
    }

    this.logger.log(
      `Catalog import confirmed: ${created.length} ShopMedicine row(s) created in one transaction`,
    );

    return {
      requestedRows: rows.length,
      createdRows: created.length,
      created: created.map(({ row, entry }) => {
        const medicine = medicineById.get(row.medicineId)!;
        return {
          sourceRowNumber: row.sourceRowNumber,
          medicineId: row.medicineId,
          shopMedicineId: entry.id,
          medicineName: medicine.name,
          manufacturerName: medicine.manufacturer?.name ?? "",
          sellingPrice: entry.sellingPrice.toFixed(2),
          discountPercent: entry.discountPercent
            ? entry.discountPercent.toFixed(2)
            : null,
          finalPrice: computeFinalPrice(entry.sellingPrice, entry.discountPercent),
          isActive: entry.isActive,
        };
      }),
    };
  }

  /**
   * The single atomic write of a confirmation: one ShopMedicine.create per
   * reviewed row, all inside one Prisma transaction. Any throw (including a
   * P2002 unique-constraint race) rolls the entire batch back.
   */
  private createShopEntries(rows: ConfirmCatalogImportDto["rows"]) {
    return this.prisma.$transaction(async (tx) => {
      const results = [];
      for (const row of rows) {
        const entry = await tx.shopMedicine.create({
          data: {
            medicineId: row.medicineId,
            sellingPrice: row.sellingPrice,
            // Store null explicitly when absent — avoids 0 vs null ambiguity.
            discountPercent: row.discountPercent ?? null,
            // Respect the reviewer's choice; fall back to the schema default.
            isActive: row.isActive ?? true,
          },
        });
        results.push({ row, entry });
      }
      return results;
    });
  }
}
