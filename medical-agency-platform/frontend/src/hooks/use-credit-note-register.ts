import { useQuery } from "@tanstack/react-query";
import { fetchCreditNoteRegister } from "@/services/credit-note.service";
import type { CreditNoteRegisterQuery } from "@/types/credit-note";

/**
 * The STAFF/ADMIN credit-note register (Phase 5.11). Read-only; the query key
 * includes every filter so the list refetches whenever pagination or a filter
 * changes. 403/401 are surfaced by the apiClient interceptor (the register is
 * never rendered for customers because the route is staff/admin-only).
 */
export function useCreditNoteRegister(query: CreditNoteRegisterQuery) {
  return useQuery({
    queryKey: ["credit-note-register", query],
    queryFn: () => fetchCreditNoteRegister(query),
    retry: false,
  });
}