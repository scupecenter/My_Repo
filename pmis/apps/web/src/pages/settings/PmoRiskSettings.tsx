import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

interface Values {
  trend_weeks: number;
  snapshot_weekday: number;
  top_risks: number;
  include_closed: boolean;
}
interface Doc { version?: number; can_edit?: boolean; settings?: Record<string, unknown>; [k: string]: unknown }

/**
 * Complete settings screen (full-settings rule): every option is clear, simple and bilingual,
 * switches are off by default, and an admin only chooses, activates and adds data — no coding.
 * Saved through the carrier's own guarded door with a reason, If-Match version and audit.
 */
export function PmoRiskSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pmoRiskSet-settings'], queryFn: () => api.get<Doc>('/pmo/risks/settings') });
  const save = useMutation<Doc, ApiError, { version: number; reason: string; v: Values }>({
    mutationFn: ({ version, reason, v }) => api.put('/pmo/risks/settings', { version, body: { settings: { ...v }, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoRiskSet-settings'] }),
  });
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmoRiskSet-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmoRiskSet-loading" />;
  const src = (q.data.settings ?? q.data) as Record<string, unknown>;
  const loaded: Values = { trend_weeks: (src.trend_weeks as never) ?? 12, snapshot_weekday: (src.snapshot_weekday as never) ?? 1, top_risks: (src.top_risks as never) ?? 10, include_closed: (src.include_closed as never) ?? false };
  const v = draft ?? loaded;
  const set = (next: Values) => setDraft(next);
  const canEdit = q.data.can_edit !== false;
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmoRiskSet-settings">
      <div>
        <h2 className="font-bold">{t('pmoRiskSet.title')}</h2>
        <p className="text-sm text-mute">{t('pmoRiskSet.note')}</p>
        <p className="text-xs text-mute">{t('pmoRiskSet.off_by_default')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('pmoRiskSet.trend_weeks')}
        <input type="number" min={1} max={104} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoRiskSet-trend_weeks" value={v.trend_weeks} onChange={(e) => set({ ...v, trend_weeks: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoRiskSet.trend_weeks_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoRiskSet.snapshot_weekday')}
        <input type="number" min={0} max={6} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoRiskSet-snapshot_weekday" value={v.snapshot_weekday} onChange={(e) => set({ ...v, snapshot_weekday: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoRiskSet.snapshot_weekday_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoRiskSet.top_risks')}
        <input type="number" min={1} max={100} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoRiskSet-top_risks" value={v.top_risks} onChange={(e) => set({ ...v, top_risks: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoRiskSet.top_risks_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoRiskSet-include_closed" checked={v.include_closed === true} onChange={(e) => set({ ...v, include_closed: e.target.checked })} />
        <span>{t('pmoRiskSet.include_closed')}<span className="block text-xs font-normal text-mute">{t('pmoRiskSet.include_closed_hint')}</span></span>
      </label>
      {canEdit ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="pmoRiskSet-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pmoRiskSet-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pmoRiskSet-readonly">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmoRiskSet-dialog" title={t('pmoRiskSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version ?? 0, reason, v }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
