import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** The catalogue of record relation types (contract 0.15.4996): blocks, duplicates, relates and the ones added in Settings. */
type S = components["schemas"];
export type RelationTypes = S["RelationTypes"];
export type RelationTypeDef = S["RelationType"];

export const useRelationTypes = () =>
  useQuery({ queryKey: ["relationTypes"], queryFn: () => api.get<RelationTypes>("/settings/relation-types"), staleTime: 60_000 });

export function useSetRelationTypes() {
  const qc = useQueryClient();
  return useMutation<RelationTypes, ApiError, { version: number; body: { types: RelationTypeDef[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/relation-types", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["relationTypes"] }),
  });
}

/** The label of a relation as seen from this record: the forward label when this record is the source, the inverse label when it is the target. */
export function relationLabel(types: RelationTypeDef[] | undefined, key: string, direction: "to" | "from", ar: boolean): string {
  const t = types?.find((x) => x.key === key);
  if (!t) return key;
  return direction === "to" ? (ar ? t.label_ar : t.label_en) : ar ? t.inverse_label_ar : t.inverse_label_en;
}

/** A key from an English label: lower case, a-z 0-9 and underscore, starting with a letter, unique in the list. */
export function relationTypeKey(label: string, taken: string[]): string {
  const base = (label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[0-9]+/, "").slice(0, 24)) || "type";
  let k = base.length >= 2 ? base : `${base}_x`;
  for (let i = 2; taken.includes(k); i++) k = `${base}_${i}`.slice(0, 30);
  return k;
}
