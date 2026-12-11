// Portfolios (FT-02, contract 0.15.4253): named groupings of sites with a roll-up grid and portfolio-level status updates.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { PortfolioAddSite, PortfolioCreate, PortfolioDetail, PortfolioSetSite, PortfolioStatusPost, PortfolioSummary, PortfolioUpdate } from './types';

export const usePortfolios = (enabled = true) => useQuery({
  queryKey: ['portfolios'], enabled,
  queryFn: () => api.get<{ items: PortfolioSummary[] }>('/portfolios'),
});

export const usePortfolio = (id: string | undefined) => useQuery({
  queryKey: ['portfolio', id], enabled: !!id,
  queryFn: () => api.get<PortfolioDetail>(`/portfolios/${id}`),
});

const invalidate = (qc: ReturnType<typeof useQueryClient>, id?: string) => {
  void qc.invalidateQueries({ queryKey: ['portfolios'] });
  if (id) void qc.invalidateQueries({ queryKey: ['portfolio', id] });
};

export const useCreatePortfolio = () => {
  const qc = useQueryClient();
  return useMutation<PortfolioDetail, ApiError, PortfolioCreate>({
    mutationFn: (body) => api.post('/portfolios', { body }),
    onSettled: (d) => invalidate(qc, d?.id),
  });
};

export const useUpdatePortfolio = (id: string) => {
  const qc = useQueryClient();
  return useMutation<PortfolioDetail, ApiError, { body: PortfolioUpdate; version: number }>({
    mutationFn: ({ body, version }) => api.patch(`/portfolios/${id}`, { body, version }),
    onSettled: () => invalidate(qc, id),
  });
};

export const useDeletePortfolio = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del(`/portfolios/${id}`),
    onSettled: () => invalidate(qc),
  });
};

export const useAddPortfolioSite = (id: string) => {
  const qc = useQueryClient();
  return useMutation<PortfolioDetail, ApiError, PortfolioAddSite>({
    mutationFn: (body) => api.post(`/portfolios/${id}/sites`, { body }),
    onSettled: () => invalidate(qc, id),
  });
};

export const useSetPortfolioSite = (id: string) => {
  const qc = useQueryClient();
  return useMutation<PortfolioDetail, ApiError, { siteId: string; body: PortfolioSetSite }>({
    mutationFn: ({ siteId, body }) => api.patch(`/portfolios/${id}/sites/${siteId}`, { body }),
    onSettled: () => invalidate(qc, id),
  });
};

export const useRemovePortfolioSite = (id: string) => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (siteId) => api.del(`/portfolios/${id}/sites/${siteId}`),
    onSettled: () => invalidate(qc, id),
  });
};

export const usePostPortfolioStatus = (id: string) => {
  const qc = useQueryClient();
  return useMutation<PortfolioDetail, ApiError, PortfolioStatusPost>({
    mutationFn: (body) => api.post(`/portfolios/${id}/status-updates`, { body }),
    onSettled: () => invalidate(qc, id),
  });
};
