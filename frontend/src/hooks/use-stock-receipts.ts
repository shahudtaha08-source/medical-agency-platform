import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  approveStockReceipt,
  confirmLineMedicine,
  createManualStockReceipt,
  fetchLineMedicines,
  fetchStockReceipt,
  fetchStockReceipts,
  rejectStockReceipt,
  reExtractStockReceipt,
  submitStockReceipt,
  updateStockReceipt,
  uploadStockReceipt,
} from "@/services/stock-receipts.service";
import type {
  CreateManualReceiptInput,
  StockReceiptQuery,
  UpdateReceiptInput,
} from "@/types/stock-receipt";

/** Every list and detail cache is keyed under this root. */
const RECEIPTS = "stock-receipts";

function useInvalidateReceipts() {
  const qc = useQueryClient();
  return (id?: number) => {
    qc.invalidateQueries({ queryKey: [RECEIPTS] });
    if (id != null) qc.invalidateQueries({ queryKey: [RECEIPTS, "detail", id] });
    // Approving a receipt writes real stock, so anything derived from
    // availability (the shop catalog, the staff inventory screen, carts) must be
    // refetched too. Without this, stock would visibly not appear until a manual
    // reload.
    qc.invalidateQueries({ queryKey: ["inventory"] });
    qc.invalidateQueries({ queryKey: ["shop-catalog"] });
    qc.invalidateQueries({ queryKey: ["shop-medicines"] });
    qc.invalidateQueries({ queryKey: ["stock-movements"] });
  };
}

export function useStockReceipts(query: StockReceiptQuery) {
  return useQuery({
    queryKey: [RECEIPTS, "list", query],
    queryFn: () => fetchStockReceipts(query),
    placeholderData: (prev) => prev,
  });
}

export function useStockReceipt(id: number | null) {
  return useQuery({
    queryKey: [RECEIPTS, "detail", id],
    queryFn: () => fetchStockReceipt(id as number),
    enabled: id != null,
  });
}

/**
 * The match engine's shortlist plus a catalogue search for one line. Kept as a
 * plain query (not a mutation) because it only reads.
 */
export function useLineMedicines(itemId: number | null, q: string) {
  return useQuery({
    queryKey: [RECEIPTS, "line-medicines", itemId, q],
    queryFn: () => fetchLineMedicines(itemId as number, q),
    enabled: itemId != null,
    retry: false,
  });
}

export function useUploadStockReceipt() {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: (file: File) => uploadStockReceipt(file),
    // The upload always answers with a receipt, including a FAILED one that
    // still needs a retry, so the cache is refreshed either way.
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useCreateManualStockReceipt() {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: (input: CreateManualReceiptInput) => createManualStockReceipt(input),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useUpdateStockReceipt(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: (input: UpdateReceiptInput) => updateStockReceipt(id, input),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useReExtractStockReceipt(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: () => reExtractStockReceipt(id),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useConfirmLineMedicine(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: ({ itemId, medicineId }: { itemId: number; medicineId: number }) =>
      confirmLineMedicine(itemId, medicineId),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useSubmitStockReceipt(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: () => submitStockReceipt(id),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}

export function useApproveStockReceipt(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: (reason?: string) => approveStockReceipt(id, reason),
    // An approval posts stock, so the receipt is refetched afterwards to show
    // the per-line batch and quantity results rather than the pre-approval view.
    onSuccess: () => invalidate(id),
  });
}

export function useRejectStockReceipt(id: number) {
  const invalidate = useInvalidateReceipts();
  return useMutation({
    mutationFn: (reason: string) => rejectStockReceipt(id, reason),
    onSuccess: (receipt) => invalidate(receipt.id),
  });
}
