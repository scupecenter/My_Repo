import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** Custom metric widgets of the dashboard (contract 0.15.594, migration 0886): a register, a filter, a measure and an optional chart. */
type S = components["schemas"];
export type CustomWidget = S["CustomWidget"];
export type CustomWidgets = S["CustomWidgets"];
export type CustomWidgetValue = S["CustomWidgetValue"];

export const useCustomWidgets = () =>
  useQuery({ queryKey: ["customWidgets"], queryFn: () => api.get<CustomWidgets>("/settings/dashboard/custom-widgets") });

export const useCustomWidgetValue = (code: string) =>
  useQuery({ queryKey: ["customWidgetValue", code], staleTime: 30_000, queryFn: () => api.get<CustomWidgetValue>(`/dashboard/custom-widgets/${code}`) });

export function useSetCustomWidgets() {
  const qc = useQueryClient();
  return useMutation<CustomWidgets, ApiError, { version: number; body: { items: CustomWidget[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/dashboard/custom-widgets", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["customWidgets"] });
      void qc.invalidateQueries({ queryKey: ["customWidgetValue"] });
      void qc.invalidateQueries({ queryKey: ["dashboardSettings"] });
    },
  });
}

/** The next free code `custom_<n>` of a list. */
export const nextCustomCode = (items: { code: string }[]): string =>
  `custom_${items.reduce((m, x) => Math.max(m, Number(x.code.replace("custom_", "")) || 0), 0) + 1}`;
