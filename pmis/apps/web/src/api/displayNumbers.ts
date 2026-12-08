import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.4732 (settings deep review item 22): the organization number format, setting `display.numbers`; the defaults are the former screen behavior. */
export type DisplayNumbers = S["DisplayNumbers"];
export type DisplayNumbersInput = S["DisplayNumbersInput"];

export const useDisplayNumbers = () =>
  useQuery({ queryKey: ["displayNumbers"], queryFn: () => api.get<DisplayNumbers>("/settings/display-numbers") });

export function useSetDisplayNumbers() {
  const qc = useQueryClient();
  return useMutation<DisplayNumbers, ApiError, { version: number; body: DisplayNumbersInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/display-numbers", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["displayNumbers"] }); },
  });
}
