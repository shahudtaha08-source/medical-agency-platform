import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchBusinessProfile,
  updateBusinessProfile,
} from "@/services/business-profile.service";
import type { UpdateBusinessProfileInput } from "@/types/business-profile";

/** The singleton seller configuration profile. */
export function useBusinessProfile() {
  return useQuery({
    queryKey: ["business-profile"],
    queryFn: fetchBusinessProfile,
    retry: false,
  });
}

export function useUpdateBusinessProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateBusinessProfileInput) => updateBusinessProfile(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["business-profile"] }),
  });
}