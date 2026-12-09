import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationTemplates, useSaveTemplate } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Integration > Templates (41): connector, format, value-map, payload and mapping templates are DATA rows - a shipped
 * (builtin) one is copied on apply, never edited in place. The box ships the engine and one neutral generic REST/JSON template.
 */
const KINDS = ['connector', 'format', 'value_map', 'payload', 'mapping'] as const;

export function IntegrationTemplates() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useIntegrationTemplates();
  const save = useSaveTemplate();
  const [editing, setEditing] = useState<{ id: string | null; code: string; label: string; kind: string; body: string } | null>(null);
  const [reason, setReason] = useState('');

  return (
    <section className="space-y-3" data-testid="integration-templates">
      <div className="flex justify-end">
        <button type="button" className="btn btn-accent" data-testid="templates-new" onClick={() => setEditing({ id: null, code: '', label: '', kind: 'connector', body: '{}' })}>{t('integration.template_new')}</button>
      </div>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !q.data?.items.length ? (
        <EmptyState title={t('integration.templates_empty')} hint={t('integration.templates_empty_body')} />
      ) : (
        <table className="table" data-testid="integration-templates-table">
          <thead><tr><th>{t('integration.col_code')}</th><th>{t('integration.col_label')}</th><th>{t('integration.col_kind')}</th><th>{t('integration.col_origin')}</th><th></th></tr></thead>
          <tbody>
            {q.data.items.map((tp) => (
              <tr key={tp.id} data-testid={`template-${tp.code}`}>
                <td className="font-mono text-xs">{tp.code}</td>
                <td>{tp.label}</td>
                <td>{t(`integration.tkind_${tp.kind}`)}</td>
                <td>{tp.builtin ? t('integration.origin_shipped') : t('integration.origin_local')}</td>
                <td><button type="button" className="btn px-2 py-1 text-xs" data-testid={`template-edit-${tp.code}`}
                  onClick={() => setEditing({ id: tp.builtin ? null : tp.id, code: tp.builtin ? `${tp.code}-copy` : tp.code, label: tp.label, kind: tp.kind, body: JSON.stringify(tp.body, null, 2) })}>
                  {tp.builtin ? t('integration.template_copy') : t('common.edit')}
                </button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <div className="card space-y-2 p-4" data-testid="template-editor">
          <h2 className="font-bold">{editing.id ? t('integration.template_edit') : t('integration.template_new')}</h2>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_code')}</span>
            <input className="input mt-1 w-full" data-testid="template-code" value={editing.code} disabled={!!editing.id} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_label')}</span>
            <input className="input mt-1 w-full" data-testid="template-label" value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} /></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_kind')}</span>
            <select className="input mt-1 w-full" data-testid="template-kind" value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value })}>
              {KINDS.map((k) => <option key={k} value={k}>{t(`integration.tkind_${k}`)}</option>)}
            </select></label>
          <label className="block text-sm"><span className="text-mute">{t('integration.col_body')}</span>
            <textarea className="input mt-1 h-48 w-full font-mono text-xs" data-testid="template-body" value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /></label>
          <input className="input w-full" data-testid="template-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent" data-testid="template-save" disabled={!editing.code.trim() || !editing.label.trim() || !reason.trim() || save.isPending}
              onClick={() => {
                let body: Record<string, unknown>;
                try { body = JSON.parse(editing.body) as Record<string, unknown>; } catch { toast(t('integration.template_bad_json')); return; }
                save.mutate({ id: editing.id, body: { code: editing.code.trim(), label: editing.label.trim(), kind: editing.kind as 'connector', body }, reason: reason.trim() },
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
