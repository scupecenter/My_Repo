import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** C1-3 (migration 10262): free calculated fields in reports. */
export interface CalculatedField {
  id: string;
  report_id: string;
  name: string;
  slug: string;
  code: string;
  formula: string;
  formula_ast: unknown;
  output_type: 'number' | 'text' | 'date' | 'boolean';
  format: string | null;
  position: number;
  row_version: number;
}

export interface FormulaColumnInput {
  code: string;
  type?: 'number' | 'text' | 'date' | 'boolean';
}

export const useCalculatedFields = (reportId: string | null) =>
  useQuery({
    queryKey: ['calculatedFields', reportId],
    enabled: !!reportId,
    queryFn: () =>
      api.get<CalculatedField[]>('/reports/calculated-fields', { query: { report_id: reportId as string } }),
  });

export const useValidateFormula = () =>
  useMutation<{ valid: boolean; errors: string[] }, ApiError, { report_id: string; formula: string; self_slug?: string; columns?: FormulaColumnInput[] }>(
    { mutationFn: (body) => api.post('/reports/calculated-fields/validate', { body }) },
  );

export const usePreviewFormula = () =>
  useMutation<{ valid: boolean; errors: string[]; values: unknown[] }, ApiError, { report_id: string; formula: string; self_slug?: string; columns?: FormulaColumnInput[]; rows: Record<string, unknown>[] }>(
    { mutationFn: (body) => api.post('/reports/calculated-fields/preview', { body }) },
  );

const useCalculatedFieldMutation = <TBody, TResult>(fn: (body: TBody) => Promise<TResult>) => {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: ['calculatedFields'] }),
  });
};

export const useSaveCalculatedField = () =>
  useCalculatedFieldMutation((body: {
    id?: string; report_id: string; name: string; slug: string; formula: string;
    output_type: 'number' | 'text' | 'date' | 'boolean'; format?: string; position?: number;
    row_version?: number; reason: string; columns?: FormulaColumnInput[];
  }) => api.post<CalculatedField>('/reports/calculated-fields/save', { body }));

export const useDeleteCalculatedField = () =>
  useCalculatedFieldMutation((body: { id: string; reason: string }) =>
    api.post<{ id: string; deleted: boolean }>(`/reports/calculated-fields/${body.id}/delete`, { body: { reason: body.reason } }));
