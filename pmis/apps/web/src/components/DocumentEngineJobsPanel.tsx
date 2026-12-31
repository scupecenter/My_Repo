import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, downloadFile } from '@/api/client';

type Row = Record<string, unknown>;
type Action = 'preview' | 'submit' | 'approve' | 'reject' | 'rollback'
  | 'apply' | 'diffs' | 'download';

function actionsFor(kind: string, stage: string): Action[] {
  if (kind === 'export' || kind === 'scheduled_export') {
    return stage === 'exported' || stage === 'generated' ? ['download'] : [];
  }
  if (kind === 'master_import') {
    if (stage === 'preview') return ['preview', 'diffs', 'apply'];
    if (stage === 'awaiting_approval') return ['preview', 'diffs', 'apply', 'reject'];
    if (stage === 'applied') return ['preview', 'diffs'];
    return ['preview'];
  }
  if (kind === 'import') {
    if (stage === 'preview') return ['preview', 'submit', 'reject'];
    if (stage === 'awaiting_approval') return ['preview', 'approve', 'reject'];
    if (stage === 'applied') return ['preview', 'rollback'];
    return ['preview'];
  }
  return [];
}

/**
 * DOM-27 document engine job actions on Data hub > Document engine:
 * approval and rollback live in the job list (Submit, Approve, Reject,
 * Roll back, Download per state), with upload, preview, master diffs and
 * apply, export start and list, and mapping/cleanup preview, so no
 * engine route stays without a screen. Master data enters only through
 * the single master import (ADR 0019).
 */
export function DocumentEngineJobsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [exportKind, setExportKind] = useState('master');
  const [previewJson, setPreviewJson] = useState('');
  const [detail, setDetail] = useState('');
  const jobs = useQuery({
    queryKey: ['document-engine', 'jobs'], retry: false,
    queryFn: () => api.get<{ items: Row[] }>('/document-engine/jobs'),
  });
  const exportsList = useQuery({
    queryKey: ['document-engine', 'exports'], retry: false,
    queryFn: () => api.get<{ items: Row[] }>('/document-engine/exports'),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['document-engine'] });
  };
  const act = useMutation({
    mutationFn: async ({ job, action }: { job: Row; action: Action }) => {
      const ref = String(job.ref_id ?? job.id ?? '');
      const kind = String(job.kind ?? '');
      if (action === 'download') {
        return downloadFile(`/document-engine/exports/${ref}/download`);
      }
      if (action === 'preview') {
        const path = kind === 'master_import'
          ? `/document-engine/master-imports/${ref}`
          : `/document-engine/imports/${ref}`;
        const r = await api.get<Row>(path);
        setDetail(JSON.stringify(r).slice(0, 2000));
        return r;
      }
      if (action === 'diffs') {
        const r = await api.get<Row>(`/document-engine/master-imports/${ref}/diffs`);
        setDetail(JSON.stringify(r).slice(0, 2000));
        return r;
      }
      if (action === 'submit') {
        return api.post(`/document-engine/imports/${ref}/submit`, { body: {} });
      }
      if (action === 'approve' || action === 'reject') {
        return api.post(`/document-engine/imports/${ref}/decisions`, {
          body: { action, reason },
        });
      }
      if (action === 'rollback') {
        return api.post(`/document-engine/imports/${ref}/rollback`, {
          body: { reason },
        });
      }
      return api.post(`/document-engine/master-imports/${ref}/apply`, {
        body: { reason },
      });
    },
    onSettled: invalidate,
  });
  const upload = useMutation({
    mutationFn: ({ file, master }: { file: File; master: boolean }) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.post(master ? '/document-engine/master-imports'
        : '/document-engine/imports', { body: fd });
    },
    onSettled: invalidate,
  });
  const startExport = useMutation({
    mutationFn: () => api.post('/document-engine/exports', {
      body: { export_kind: exportKind, reason },
    }),
    onSettled: invalidate,
  });
  const previewTool = useMutation({
    mutationFn: async (tool: 'mapping-preview' | 'cleanup-preview') => {
      const body = previewJson.trim() ? JSON.parse(previewJson) as Row : {};
      const r = await api.post<Row>(`/document-engine/${tool}`, { body });
      setDetail(JSON.stringify(r).slice(0, 2000));
      return r;
    },
  });
  if (!jobs.data) return null;
  return (
    <section className="card mb-6 space-y-3 p-4" data-testid="dom27-job-actions">
      <h2 className="text-lg font-bold">{t('dom27.title')}</h2>
      <p className="text-sm text-mute">{t('dom27.single_import')}</p>
      <label className="block text-sm">
        {t('dom27.reason')}
        <input className="input mt-1 w-full" data-testid="dom27-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <ul className="space-y-1 text-sm" data-testid="dom27-jobs">
        {jobs.data.items.slice(0, 30).map((j) => (
          <li key={String(j.id)} className="flex flex-wrap items-center gap-2 border-b border-line py-1">
            <span className="font-semibold">{String(j.title ?? j.kind ?? '')}</span>
            <span className="text-mute">{String(j.kind)} · {String(j.stage)}</span>
            <span className="ms-auto flex gap-1">
              {actionsFor(String(j.kind), String(j.stage)).map((a) => (
                <button key={a} type="button" className="btn"
                  data-testid={`dom27-${a}-${String(j.id)}`}
                  disabled={act.isPending
                    || (['approve', 'reject', 'rollback', 'apply'].includes(a)
                      && reason.trim().length < 3)}
                  onClick={() => act.mutate({ job: j, action: a })}>
                  {t(`dom27.action_${a}`)}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          {t('dom27.upload_import')}
          <input type="file" className="input mt-1 block" data-testid="dom27-upload"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate({ file: f, master: false });
            }} />
        </label>
        <label className="block text-sm">
          {t('dom27.upload_master')}
          <input type="file" className="input mt-1 block" data-testid="dom27-upload-master"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate({ file: f, master: true });
            }} />
        </label>
        <label className="block text-sm">
          {t('dom27.export_kind')}
          <input className="input mt-1 block" data-testid="dom27-export-kind"
            value={exportKind} onChange={(e) => setExportKind(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="dom27-export-start"
          disabled={startExport.isPending}
          onClick={() => startExport.mutate()}>{t('dom27.export_start')}</button>
      </div>
      <p className="text-sm" data-testid="dom27-exports">
        {t('dom27.exports', { count: exportsList.data?.items.length ?? 0 })}
      </p>
      <label className="block text-sm">
        {t('dom27.preview_json')}
        <textarea className="input mt-1 w-full" data-testid="dom27-preview-json"
          value={previewJson} onChange={(e) => setPreviewJson(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="dom27-mapping-preview"
          onClick={() => previewTool.mutate('mapping-preview')}>
          {t('dom27.mapping_preview')}</button>
        <button type="button" className="btn" data-testid="dom27-cleanup-preview"
          onClick={() => previewTool.mutate('cleanup-preview')}>
          {t('dom27.cleanup_preview')}</button>
      </div>
      {detail && (
        <pre className="overflow-auto rounded bg-card2 p-2 text-xs"
          data-testid="dom27-detail">{detail}</pre>
      )}
    </section>
  );
}
