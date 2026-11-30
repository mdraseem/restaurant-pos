"use client";

import type { FloorLayoutDocumentDto, SaveFloorLayoutDto } from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RestaurantTable } from "@/hooks/use-tables";
import { api } from "@/lib/api";

export type FloorLayoutResponse = {
  floor: { id: string; name: string; sortOrder: number };
  revision: number;
  document: FloorLayoutDocumentDto;
  tables: RestaurantTable[];
};

export function useFloorLayout(branchId: string | null, floorId: string | null) {
  return useQuery({
    queryKey: ["floor-layout", branchId, floorId],
    queryFn: () => api.get<FloorLayoutResponse>(`/tables/floors/${floorId}/layout?branchId=${branchId}`),
    enabled: !!branchId && !!floorId,
  });
}

export function useSaveFloorLayout(branchId: string | null, floorId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ revision, payload }: { revision: number; payload: SaveFloorLayoutDto }) =>
      api.patch<FloorLayoutResponse>(`/tables/floors/${floorId}/layout?branchId=${branchId}`, payload, {
        headers: { "If-Match": `"floor-layout:${floorId}:${revision}"` },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["floor-layout", branchId, floorId] });
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
    },
  });
}
