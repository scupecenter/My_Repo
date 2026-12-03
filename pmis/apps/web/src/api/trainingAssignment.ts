import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.2001 (G-8): the training check before a task is handed to a person. Kept in the setting training.assignment. */
export type TrainingAssignment = components["schemas"]["TrainingAssignment"];

export const useTrainingAssignment = () =>
  useQuery({
    queryKey: ["trainingAssignment"],
    queryFn: () => api.get<TrainingAssignment>("/settings/training-assignment"),
  });

export function useSetTrainingAssignment() {
  const qc = useQueryClient();
  return useMutation<
    TrainingAssignment,
    ApiError,
    { version: number; body: { warn: boolean; block: boolean; required_types: string[]; reason: string } }
  >({
    mutationFn: ({ version, body }) => api.put("/settings/training-assignment", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["trainingAssignment"] }),
  });
}
