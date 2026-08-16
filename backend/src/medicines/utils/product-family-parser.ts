/**
 * Conservatively derives a "product family" from a medicine name by
 * truncating at the first strength token (a number) or the first known
 * dosage-form keyword — whichever comes first.
 *
 *   "Dolo 650 Tablet"          -> "Dolo"
 *   "Augmentin 625 Duo Tablet" -> "Augmentin"
 *   "Crocin Advance Tablet"    -> "Crocin Advance"
 *   "Betnovate"                -> null (no truncation point found — not
 *                                  guessed, left unset rather than assuming
 *                                  the whole name is the family)
 *
 * This is a deliberate heuristic, not a verified product taxonomy. It is
 * only used to group medicines from the SAME manufacturer (see
 * variants.service) — never across manufacturers, and never presented as
 * a confirmed brand relationship.
 */

const FORM_KEYWORDS = [
  "Tablet", "Capsule", "Syrup", "Injection", "Cream", "Ointment", "Drops",
  "Suspension", "Powder", "Gel", "Lotion", "Spray", "Patch", "Soap", "Solution",
  "Sachet", "Kit", "Inhaler", "Suppository", "Chewable", "Lozenge", "Shampoo",
  "Nebulizer", "Rotacap", "Respules", "Infusion",
];

const FORM_RE = new RegExp(`\\b(${FORM_KEYWORDS.join("|")})\\b`, "i");
const NUMBER_RE = /\d/;

export function deriveProductFamily(name: string): string | null {
  const trimmedName = name.trim();

  const numberIdx = trimmedName.search(NUMBER_RE);
  const formMatch = trimmedName.match(FORM_RE);
  const formIdx = formMatch ? formMatch.index! : -1;

  const candidates = [numberIdx, formIdx].filter((i) => i > 0);
  if (candidates.length === 0) return null;

  const cutAt = Math.min(...candidates);
  const family = trimmedName.slice(0, cutAt).trim();

  return family.length >= 2 ? family : null;
}
