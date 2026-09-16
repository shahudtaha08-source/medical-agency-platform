import { NormalizedClientRow } from "./client-catalog-row";

/**
 * Pure matching engine — decides MATCHED / UNMATCHED / AMBIGUOUS for a
 * normalized client row against Master Medicine candidate rows.
 *
 * CONSERVATIVE BY DESIGN:
 *   Tier 1 — exact clientSku match on a stable master identity (exact
 *            name + manufacturer): fully automatic.
 *   Tier 2 — exact normalized name + manufacturer: fully automatic.
 *   Tier 3 — same manufacturer + same product family (name minus pack
 *            qualifiers) + same normalized pack size: fully automatic.
 *   Tier 4 — manufacturer + product family only: AMBIGUOUS unless the
 *            candidate set narrows to exactly one distinct medicine.
 *   Tier 5 — name-only overlap: never automatic; presence here alone
 *            means AMBIGUOUS when other tiers were inconclusive.
 *
 * NOTHING IS EVER GUESSED: no fuzzy/similarity scoring, no automatic
 * Medicine creation, no silent AMBIGUOUS → arbitrary pick. If the engine
 * cannot prove ONE medicine, the row goes to a human.
 *
 * DB-free by design — callers pass in candidate arrays (the future
 * importer queries candidates, then calls this). Unit-testable with
 * static fixtures, no PostgreSQL.
 */

/** Candidate shape the caller (future importer) supplies from the DB. */
export interface MasterCandidate {
  id: number;
  name: string;
  manufacturerId: number;
  manufacturerName: string;
  packSizeRaw: string;
  packForm: string | null;
  ingredientName: string | null;
  strengthValue: number | null;
  strengthUnit: string | null;
  productFamily: string | null;
  compositionParsed: boolean;
}

export interface MatchCandidateRef {
  medicineId: number;
  name: string;
  manufacturerName: string;
  packSizeRaw: string;
}

export interface MatchResult {
  status: "MATCHED" | "UNMATCHED" | "AMBIGUOUS";
  /** Set only when status = MATCHED. */
  medicineId: null | number;
  reason: string;
  /** Tier that produced the decision (1–5; 0 when no candidates at all). */
  tier: number;
  candidates: MatchCandidateRef[];
}

/** Name normalization shared by all tiers. Deterministic, DB-free. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Strip pack-form qualifiers so "Dolo 650 Tablet" ≈ "Dolo 650 Tab" and
 * "Dolo 650 Tablet (strip of 15)" also reduces to the same product family
 * "dolo 650". Parenthetical PACK declarations ((strip of…)/(bottle of…)/etc.)
 * are pack metadata, not identity, so they are removed too — but arbitrary
 * parentheticals are NOT stripped, keeping the engine conservative.
 */
export function stripPackQualifiers(name: string): string {
  return name
    .replace(
      /\((?:strip|bottle|box|pack|vial|kit|tube|unit|units| blister|packet)\b[^)]*\)/gi,
      " ",
    )
    .replace(
      /\b(tablets?|tabs?|capsules?|caps?|syrup|suspension|susp|injection|inj|drops?|cream|gel|ointment|lotion|sachets?|vial|ampoule)\b/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

/** Numeric-token pack-size normalization: "10x10", "10 x 10" → "10 10". */
function normalizePackSize(packSize: string): string {
  return packSize.toLowerCase().replace(/[^0-9.]+/g, " ").trim();
}

/** Compare a client row's manufacturer to a master candidate's. */
function manufacturerMatches(n: NormalizedClientRow, c: MasterCandidate): boolean {
  if (!n.manufacturerName) return false;
  return normalizeName(n.manufacturerName) === normalizeName(c.manufacturerName);
}

/**
 * Product family = name minus pack-form qualifiers and pack declarations.
 * Runs on the NORMALIZED name, so parenthetical pack declarations like
 * "(strip of 15)" arrive as "strip of 15" and must be removed textually:
 * "dolo 650 tablet strip of 15" → "dolo 650 tablet" → "dolo 650".
 */
function familyOf(name: string): string {
  const normalized = normalizeName(name).replace(
    /\b(strip|bottle|box|pack|blister|packet|vial|kit|tube)(\s+of)?\s+\d+(\.\d+)?\b/g,
    " ",
  );
  return stripPackQualifiers(normalized);
}

function toRef(c: MasterCandidate): MatchCandidateRef {
  return {
    medicineId: c.id,
    name: c.name,
    manufacturerName: c.manufacturerName,
    packSizeRaw: c.packSizeRaw,
  };
}

/**
 * Decide a match for one normalized client row.
 *
 * @param row        normalized client row
 * @param candidates Master Medicine candidates pre-queried by the caller
 *                   (e.g. by normalized name prefix/sku); pass [] when none.
 */
export function matchMasterMedicine(
  row: NormalizedClientRow,
  candidates: MasterCandidate[],
): MatchResult {
  if (candidates.length === 0) {
    return {
      status: "UNMATCHED",
      medicineId: null,
      reason: "No Master Medicine candidates found for this row",
      tier: 0,
      candidates: [],
    };
  }

  // ---- Tier 1: client SKU against exact name+manufacturer identity ----
  if (row.clientSku) {
    const skuHits = candidates.filter(
      (c) => normalizeName(c.name) === normalizeName(row.clientSku as string),
    );
    if (skuHits.length === 1) {
      const c = skuHits[0];
      if (manufacturerMatches(row, c)) {
        return {
          status: "MATCHED",
          medicineId: c.id,
          reason: `SKU identity: exact name "${c.name}" + manufacturer "${c.manufacturerName}"`,
          tier: 1,
          candidates: [toRef(c)],
        };
      }
    }
  }

  // ---- Tier 2: exact normalized name + manufacturer ----
  if (row.name && row.manufacturerName) {
    const exact = candidates.filter(
      (c) =>
        normalizeName(c.name) === normalizeName(row.name as string) &&
        manufacturerMatches(row, c),
    );
    if (exact.length === 1) {
      return {
        status: "MATCHED",
        medicineId: exact[0].id,
        reason: `Exact normalized name "${exact[0].name}" + manufacturer "${exact[0].manufacturerName}"`,
        tier: 2,
        candidates: exact.map(toRef),
      };
    }
    if (exact.length > 1) {
      return {
        status: "AMBIGUOUS",
        medicineId: null,
        reason: "Multiple Master Medicines share this exact name + manufacturer",
        tier: 2,
        candidates: exact.map(toRef),
      };
    }
  }

  // ---- Tier 3: manufacturer + product family + same pack size ----
  if (row.name && row.manufacturerName && row.packSize) {
    const family = familyOf(row.name);
    if (family) {
      const famHits = candidates.filter(
        (c) =>
          manufacturerMatches(row, c) &&
          familyOf(c.name) === family &&
          normalizePackSize(c.packSizeRaw) === normalizePackSize(row.packSize as string),
      );
      const distinct = new Set(famHits.map((c) => c.id));
      if (distinct.size === 1) {
        const c = famHits[0];
        return {
          status: "MATCHED",
          medicineId: c.id,
          reason: `Manufacturer + product family "${family}" + pack size "${c.packSizeRaw}"`,
          tier: 3,
          candidates: [toRef(c)],
        };
      }
      if (distinct.size > 1) {
        return {
          status: "AMBIGUOUS",
          medicineId: null,
          reason: "Manufacturer + family + pack size still matches multiple medicines",
          tier: 3,
          candidates: famHits.map(toRef),
        };
      }
    }
  }

  // ---- Tier 4: manufacturer + product family (pack size unknown/unused) ----
  if (row.name && row.manufacturerName) {
    const family = familyOf(row.name);
    if (family) {
      const famHits = candidates.filter(
        (c) => manufacturerMatches(row, c) && familyOf(c.name) === family,
      );
      const distinct = new Set(famHits.map((c) => c.id));
      if (distinct.size === 1) {
        const c = famHits[0];
        return {
          status: "MATCHED",
          medicineId: c.id,
          reason: `Manufacturer + product family "${family}" (single candidate)`,
          tier: 4,
          candidates: [toRef(c)],
        };
      }
      if (distinct.size > 1) {
        return {
          status: "AMBIGUOUS",
          medicineId: null,
          reason:
            "Manufacturer + product family matches multiple pack variants — human review needed",
          tier: 4,
          candidates: famHits.map(toRef),
        };
      }
    }
  }

  // ---- Tier 5: name-only overlap — never automatic ----
  if (row.name) {
    const nameHits = candidates.filter(
      (c) => familyOf(c.name) === familyOf(row.name as string),
    );
    if (nameHits.length > 0) {
      return {
        status: "AMBIGUOUS",
        medicineId: null,
        reason: "Name-only overlap across manufacturers — human review needed",
        tier: 5,
        candidates: nameHits.slice(0, 10).map(toRef),
      };
    }
  }

  return {
    status: "UNMATCHED",
    medicineId: null,
    reason: "No sufficiently confident Master Medicine match",
    tier: 0,
    candidates: [],
  };
}
