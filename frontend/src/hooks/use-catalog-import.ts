import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  confirmCatalogImport,
  previewCatalogImport,
} from "@/services/catalog-import.service";
import type {
  CatalogImportConfirmResult,
  CatalogImportConfirmRow,
  CatalogImportPreview,
} from "@/types/catalog-import";

/**
 * Preview mutation: uploads the client catalog CSV and returns the server-
 * generated MATCHED / AMBIGUOUS / UNMATCHED / INVALID review.
 *
 * PREVIEW ONLY — the backend writes nothing. isPending guards duplicate
 * submissions while a request runs.
 */
export function useCatalogImportPreview() {
  return useMutation<CatalogImportPreview, unknown, File>({
    mutationFn: (file: File) => previewCatalogImport(file),
  });
}

/**
 * Confirm mutation: commits the human-reviewed rows to the Shop Catalog
 * (create-only) via POST /api/catalog-import/confirm. The backend is atomic
 * and authoritative.
 *
 * On success the Shop Catalog caches are invalidated so the Staff/Admin Shop
 * Catalog manager and the customer catalog both refetch — the newly created
 * entries become visible immediately. The preview/review is only cleared by
 * the caller AFTER the mutation reports success.
 */
export function useCatalogImportConfirm() {
  const queryClient = useQueryClient();
  return useMutation<CatalogImportConfirmResult, unknown, CatalogImportConfirmRow[]>({
    mutationFn: (rows: CatalogImportConfirmRow[]) => confirmCatalogImport(rows),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-medicines"] });
      queryClient.invalidateQueries({ queryKey: ["shop-catalog"] });
    },
  });
}