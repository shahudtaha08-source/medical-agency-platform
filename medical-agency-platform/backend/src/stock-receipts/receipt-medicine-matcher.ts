import { Prisma, ReceiptItemMatchStatus } from "@prisma/client";
import {
  matchMasterMedicine,
  type MatchResult,
  type MasterCandidate,
} from "../catalog-import/match-master-medicine";

/**
 * Master-medicine matching for supplier bill lines (Phase 6, Phase 2).
 *
 * This is a thin ADAPTER, not a second matching engine. It deliberately reuses
 * `matchMasterMedicine` from the catalog-import module so that a bill line and
 * a client catalog row are matched by exactly the same proven, conservative,
 * five-tier rules -- one codebase, one set of rules, one set of tests, and no
 * chance of the two paths drifting apart and disagreeing about which medicine a
 * given product name refers to.
 *
 * TWO DELIBERATE DIFFERENCES from the catalog-import caller:
 *
 *   1. A bill line is a PURCHASE, not a shop listing, so the paid quantity and
 *      free quantity are summed into the "pack count" only for the purpose of
 *      `lineTotal` sanity-checking. They never become shop pricing.
 *   2. A bill carries NO client SKU and usually NO manufacturer name, so the
 *      matcher runs from the product name alone. That is why tiers 1-3 (which
 *      need a SKU, manufacturer or pack size) are usually unavailable and most
 *      lines legitimately land in tier 5 AMBIGUOUS or UNMATCHED -- which is
 *      exactly the intended outcome: a human picks the medicine from the
 *      catalogue. The system never invents a match.
 *
 * The adapter also splits the engine's AMBIGUOUS result into the schema's
 * NEEDS_REVIEW, and records the candidate list so the review screen can offer
 * the reviewer the shortlist instead of a blank search box.
 */

/** The extraction output for one bill line, as far as matching is concerned. */
export type BillLineForMatching = {
  lineNumber: number;
  productName: string | null;
  /** Optional manufacturer hint if staff recorded one on the review screen. */
  manufacturerName?: string | null;
  packSize?: string | null;
};

export type BillLineMatch = {
  matchStatus: ReceiptItemMatchStatus;
  medicineId: number | null;
  reason: string;
  tier: number;
  candidates: MatchResult["candidates"];
};

/**
 * A purchase bill prints a product name and nothing else, so the only field
 * guaranteed to be meaningful is the name. `clientSku` and `manufacturerName`
 * stay null unless a human supplied them -- the engine treats a null
 * manufacturer as "no manufacturer information", never as a wildcard that
 * could match every product of that name.
 */
function toEngineRow(line: BillLineForMatching) {
  const name = line.productName?.trim() || null;
  const manufacturerName = line.manufacturerName?.trim() || null;
  const packSize = line.packSize?.trim() || null;
  return {
    clientSku: null,
    name,
    manufacturerName,
    composition: null,
    strength: null,
    packSize,
    sellingPrice: null,
    discountPercent: null,
    isActive: true,
  };
}

/** Translate the shared engine's result into this workflow's vocabulary. */
export function toBillLineMatch(result: MatchResult): BillLineMatch {
  switch (result.status) {
    case "MATCHED":
      return {
        matchStatus: ReceiptItemMatchStatus.MATCHED,
        medicineId: result.medicineId,
        reason: result.reason,
        tier: result.tier,
        candidates: result.candidates,
      };
    case "AMBIGUOUS":
      return {
        matchStatus: ReceiptItemMatchStatus.NEEDS_REVIEW,
        // Deliberately null: the engine proved the match is NOT unique, so no
        // medicine id is proposed. A human must choose.
        medicineId: null,
        reason: result.reason,
        tier: result.tier,
        candidates: result.candidates,
      };
    default:
      return {
        matchStatus: ReceiptItemMatchStatus.UNMATCHED,
        medicineId: null,
        reason: result.reason,
        tier: result.tier,
        candidates: result.candidates,
      };
  }
}

/** Match one bill line against pre-fetched master candidates. Pure. */
export function matchBillLine(
  line: BillLineForMatching,
  candidates: MasterCandidate[],
): BillLineMatch {
  return toBillLineMatch(matchMasterMedicine(toEngineRow(line), candidates));
}

/** The Prisma projection that fills a MasterCandidate, mirroring catalog-import. */
export const MASTER_CANDIDATE_SELECT = {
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

/**
 * Bounded per-line candidate search.
 *
 * The cap mirrors catalog-import's 250. It is SAFE to cap because the pure
 * matcher re-verifies every rule in memory: a truncated candidate set can only
 * cause a line to end up UNMATCHED or AMBIGUOUS, i.e. routed to a human -- it
 * can never manufacture a confident match. Without a cap, one badly-read line
 * containing a very common first token ("A", "Dolo") would scan a large slice
 * of the 253,973-row catalogue.
 */
export const BILL_LINE_CANDIDATE_LIMIT = 250;

export function candidatesFromRows(
  rows: Array<{
    id: number;
    name: string;
    manufacturerId: number;
    packSizeRaw: string;
    packForm: string | null;
    ingredientName: string | null;
    strengthValue: Prisma.Decimal | null;
    strengthUnit: string | null;
    productFamily: string | null;
    compositionParsed: boolean;
    manufacturer: { name: string } | null;
  }>,
): MasterCandidate[] {
  return rows.map((r) => ({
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
  }));
}

/**
 * Build the search filters for a product name.
 *
 * Uses the first meaningful token, exactly as catalog-import does, because
 * medicine names lead with the brand ("Dolo 650", "Becosules", "Pan 40") and a
 * full-string `contains` on a 254k-row table is a sequential scan.
 */
export function candidateFiltersFor(productName: string | null): Prisma.MedicineWhereInput[] {
  const trimmed = productName?.trim();
  if (!trimmed) return [];
  const token = trimmed.split(/\s+/)[0];
  if (!token || token.length < 2) return [];
  return [{ name: { contains: token, mode: Prisma.QueryMode.insensitive } }];
}
