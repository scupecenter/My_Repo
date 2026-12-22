import { useState } from 'react';
import { Table } from '@/components/Table';
import { useTranslation } from 'react-i18next';
import { useArchiveTemplate, useIntegrationTemplates, useSaveTemplate } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Templates (41): connector, format, value-map, payload and mapping templates are DATA rows - a shipped
 * (builtin) one is copied on apply, never edited in place. The box ships the engine and one neutral generic REST/JSON template.
 */
const FORMATS = ['json', 'csv', 'fixed', 'xml', 'edifact'] as const;
const DIRECTIONS = ['in', 'out', 'both'] as const;

export function IntegrationTemplates() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useIntegrationTemplates();
  const save = useSaveTemplate();
  const archive = useArchiveTemplate();
  const [archiving, setArchiving] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; code: string; label: string; format: string; direction: string; body: string } | null>(null);
  const [reason, setReason] = useState('');

  return (
    <section className="space-y-3" data-testid="integration-templates">
      <UnsavedGuard scope="settings" dirty={!!editing || !!archiving || !!reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        let did = false;
        if (editing) {
          if (!editing.code.trim() || !editing.label.trim()) return false;
          let body: Record<string, unknown>;
          try { body = JSON.parse(editing.body) as Record<string, unknown>; if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(); } catch { toast(t('integration.template_bad_json')); return false; }
          await save.mutateAsync({ id: editing.id, version: q.data?.items.find((x) => x.id === editing.id)?.version, body: { code: editing.code.trim(), label: editing.label.trim(), format: editing.format as 'json', direction: editing.direction as 'both', body }, reason: why });
          setEditing(null); did = true;
        }
        if (archiving) { await archive.mutateAsync({ id: archiving, reason: why }); setArchiving(null); did = true; }
        if (!did) return false;
        setReason(''); toast(t('integration.done')); return true;
      }} />
      <div className="flex justify-end">
        <button type="button" className="btn btn-accent" data-testid="templates-new" onClick={() => setEditing({ id: null, code: '', label: '', format: 'json', direction: 'both', body: '{}' })}>{t('integration.template_new')}</button>
      </div>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !q.data?.items.length ? (
        <EmptyState title={t('integration.templates_empty')} hint={t('integration.templates_empty_body')} />
      ) : (
        <Table caption={t('integration.title')} className="table" data-testid="integration-templates-table">
          <thead><tr><th>{t('integration.col_code')}</th><th>{t('integration.col_label')}</th><th>{t('integration.col_format')}</th><th>{t('integration.col_direction')}</th><th>{t('integration.col_origin')}</th><th></th></tr></thead>
          <tbody>
            {q.data.items.map((tp) => (
              <tr key={tp.id} data-testid={`template-${tp.code}`}>
                <td className="font-mono text-xs">{tp.code}</td>
                <td>{tp.label}</td>
                <td>{t(`integration.tformat_${tp.format}`)}</td>
                <td>{t(`integration.dir_${tp.direction}`)}</td>
                <td>{tp.builtin ? t('integration.origin_shipped') : t('integration.origin_local')}</td>
                <td className="flex gap-1"><button type="button" className="btn px-2 py-1 text-xs" data-testid={`template-edit-${tp.code}`}
                  onClick={() => setEditing({ id: tp.builtin ? null : tp.id, code: tp.builtin ? `${tp.code}-copy` : tp.code, label: tp.label, format: tp.format, direction: tp.direction, body: JSON.stringify(tp.body, null, 2) })}>
                  {tp.builtin ? t('integration.template_copy') : t('common.edit')}
                </button>{!tp.builtin && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`template-archive-${tp.code}`} onClick={() => setArchiving(tp.id)}>{t('integration.archive')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {archiving && (
        <div className="card flex flex-wrap items-center gap-2 p-4" data-testid="template-archive-confirm">
          <span className="text-sm">{t('integration.archive')}</span>
          <input className="input min-w-0 flex-1" data-testid="template-archive-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
          <button type="button" className="btn" onClick={() => setArchiving(null)}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-accent" data-testid="template-archive-save" disabled={reason.trim().length < 3 || archive.isPending}
            onClick={() => archive.mutate({ id: archiving, reason: reason.trim() }, { onSuccess: () => { toast(t('integration.done')); setArchiving(null); setReason(''); }, onError: (e) => toast(e.message) })}>{t('integration.archive')}</button>
        </div>
      )}
      {editing && (
        <div className="card space-y-2 p-4" data-testid="template-editor">
          <h2 className="font-bold">{editing.id ? t('integration.template_edit') : t('integration.template_new')}</h2>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_code')}</span>
            <input className="input mt-1 w-full" data-testid="template-code" value={editing.code} disabled={!!editing.id} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_label')}</span>
            <input className="input mt-1 w-full" data-testid="template-label" value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} /></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_format')}</span>
            <select className="input mt-1 w-full" data-testid="template-format" value={editing.format} onChange={(e) => setEditing({ ...editing, format: e.target.value })}>
              {FORMATS.map((k) => <option key={k} value={k}>{t(`integration.tformat_${k}`)}</option>)}
            </select></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_direction')}</span>
            <select className="input mt-1 w-full" data-testid="template-direction" value={editing.direction} onChange={(e) => setEditing({ ...editing, direction: e.target.value })}>
              {DIRECTIONS.map((k) => <option key={k} value={k}>{t(`integration.dir_${k}`)}</option>)}
            </select></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_body')}</span>
            <textarea className="input mt-1 h-48 w-full font-mono text-xs" data-testid="template-body" value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /></label>
          <input className="input w-full" data-testid="template-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent" data-testid="template-save" disabled={!editing.code.trim() || !editing.label.trim() || !reason.trim() || save.isPending}
              onClick={() => {
                let body: Record<string, unknown>;
                try { body = JSON.parse(editing.body) as Record<string, unknown>; if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(); } catch { toast(t('integration.template_bad_json')); return; }
                save.mutate({ id: editing.id, version: q.data?.items.find((x) => x.id === editing.id)?.version, body: { code: editing.code.trim(), label: editing.label.trim(), format: editing.format as 'json', direction: editing.direction as 'both', body }, reason: reason.trim() },
                  { onSuccess: () => { toast(t('integration.done')); setEditing(null); setReason(''); }, onError: (e) => toast(e.message) });
              }}>
              {t('common.save')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
