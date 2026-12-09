import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** R3-4 (contract 0.15.1721): the most cells one table paste or fill may write. Kept in the setting ui.paste_max_cells (50 to 5000, default 500). */
export type PasteLimit = components["schemas"]["PasteLimit"];
export const PASTE_LIMIT_DEFAULT = 500;

export const usePasteLimit = () =>
  useQuery({
    queryKey: ["pasteLimit"],
    queryFn: () => api.get<PasteLimit>("/settings/paste-limit"),
    staleTime: 5 * 60_000,
  });

/** The limit a table uses: the saved setting, the default until it is read. */
export const usePasteMaxCells = (): number => usePasteLimit().data?.max_cells ?? PASTE_LIMIT_DEFAULT;

export function useSetPasteLimit() {
  const qc = useQueryClient();
  return useMutation<PasteLimit, ApiError, { version: number; body: { max_cells: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/paste-limit", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["pasteLimit"] }),
  });
}
