import { useMutation } from "@tanstack/react-query";
import { previewCatalogImport } from "@/services/catalog-import.service";
import type { CatalogImportPreview } from "@/types/catalog-import";

/**
 * Preview mutation: uploads the client catalog CSV and returns the server-
 * generated MATCHED / AMBIGUOUS / UNMATCHED / INVALID review.
 *
 * PREVIEW ONLY — the backend writes nothing, and this phase ships no commit/
 * import step. isPending guards duplicate submissions while a request runs.
 */
export function useCatalogImportPreview() {
  return useMutation<CatalogImportPreview, unknown, File>({
    mutationFn: (file: File) => previewCatalogImport(file),
  });
}