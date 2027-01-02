import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import { sortTemplates, templateViewBody, type TemplateDefinition, type TemplateDto } from '@/reports/report-template';

/** C1-2 (migration 10261): report definition templates. */
export type { TemplateDefinition, TemplateDto };

export const useReportTemplates = () =>
  useQuery({
    queryKey: ['reportTemplates'],
    queryFn: () => api.get<{ items: TemplateDto[] }>('/reports/templates').then((r) => sortTemplates(r.items)),
  });

export const useReportTemplate = (id: string | null) =>
  useQuery({
    queryKey: ['reportTemplate', id],
    enabled: !!id,
    queryFn: () => api.get<TemplateDto>(`/reports/templates/${id as string}`),
  });

export const useReportTemplateVersions = (id: string | null) =>
  useQuery({
    queryKey: ['reportTemplateVersions', id],
    enabled: !!id,
    queryFn: () =>
      api.get<{ items: { version: number; definition: TemplateDefinition; changed_by: string | null; changed_at: string; reason: string | null }[] }>(`/reports/templates/${id as string}/versions`).then((r) => r.items),
  });

export const useReportTemplateUses = (id: string | null) =>
  useQuery({
    queryKey: ['reportTemplateUses', id],
    enabled: !!id,
    queryFn: () =>
      api.get<{ items: { report_id: string; report_name: string; template_version: number; used_by: string | null; used_at: string }[] }>(`/reports/templates/${id as string}/uses`).then((r) => r.items),
  });

const useTemplatesMutation = <TBody, TResult>(fn: (body: TBody) => Promise<TResult>) => {
  const qc = useQueryClient();
  return useMutation<TResult, ApiError, TBody>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['reportTemplates'] });
      void qc.invalidateQueries({ queryKey: ['reportTemplate'] });
      void qc.invalidateQueries({ queryKey: ['reportTemplateVersions'] });
    },
  });
};

export const useSaveTemplate = () =>
  useTemplatesMutation((body: { id?: string; name: string; scope_type: 'organisation' | 'team' | 'project'; scope_key: string; definition: TemplateDefinition; version?: number; reason: string }) =>
    api.post('/reports/templates', { body }));
export const usePublishTemplate = () =>
  useTemplatesMutation((body: { id: string; reason: string }) => api.post(`/reports/templates/${body.id}/publish`, { body: { reason: body.reason } }));
export const useArchiveTemplate = () =>
  useTemplatesMutation((body: { id: string; reason: string }) => api.post(`/reports/templates/${body.id}/archive`, { body: { reason: body.reason } }));
export const useInstantiateTemplate = () =>
  useMutation<{ report: { id: string; name: string }; template_id: string; template_version: number; schedule: TemplateDefinition['schedule'] | null; default_recipients: string[] | null; default_format: string | null; view_body: Record<string, unknown> | null }, ApiError, { id: string; name?: string; reason: string; definition?: TemplateDefinition }>({
    mutationFn: async (body) => {
      const r = await api.post<{ report: { id: string; name: string }; template_id: string; template_version: number; schedule: TemplateDefinition['schedule'] | null; default_recipients: string[] | null; default_format: string | null }>(
        `/reports/templates/${body.id}/instantiate`, { body: { name: body.name, reason: body.reason } });
      return { ...r, view_body: body.definition ? templateViewBody(body.definition, body.name ?? r.report.name) : null };
    },
  });
export const useReapplyTemplate = () =>
  useTemplatesMutation((body: { id: string; version: number; report_id: string; reason: string }) => api.post(`/reports/templates/${body.id}/reapply`, { body }));
export const useSetTemplateDefault = () =>
  useTemplatesMutation((body: { scope_type: 'team' | 'project'; scope_key: string; template_id: string | null; reason: string }) =>
    api.post('/reports/templates/default', { body }));
