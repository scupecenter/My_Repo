import { Database } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { useBiDatasets, useBiFeedSetting, useSetBiFeedSetting, type BiDatasetInfo } from '@/api/settings';
import type { UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const TOOLS = ['powerbi', 'excel', 'tableau', 'metabase', 'superset', 'grafana', 'looker'] as const;

/**
 * Settings > Data > BI feed (migration 1701, spec docs/spec/bi-feed.md): the switch, the owner accounts and the row cap of the BI feed, the datasets it
 * exposes and a short connect guide per BI tool. Off by default; only a named owner reads it, through a personal API token that carries only the scope
 * reports:bi_read, and every read is audited. The Report Center source and the OData endpoint are separate changes of the same stack.
 */
export function BiFeed() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const setting = useBiFeedSetting();
  const set = useSetBiFeedSetting();
  const ds = useBiDatasets(setting.data?.enabled ?? false);
  const [draft, setDraft] = useState<{ enabled: boolean; row_cap: number; daily_calls: number; owners: UserPickerItem[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  if (!setting.data) return <QueryFallback queries={[setting]} testid="bi-loading" />;
  const cur = setting.data;
  const v = draft ?? { enabled: cur.enabled, row_cap: cur.row_cap, daily_calls: cur.daily_calls, owners: cur.owners.map((o) => ({ id: o.id, display_name: o.display_name, employee_id: o.employee_id })) };
  const sameOwners = (a: string[], b: string[]) => [...a].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',') === [...b].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',');
  const dirty = v.enabled !== cur.enabled || v.row_cap !== cur.row_cap || v.daily_calls !== cur.daily_calls || !sameOwners(v.owners.map((o) => o.id), cur.owner_ids);
  const valid = Number.isInteger(v.row_cap) && v.row_cap >= 100 && v.row_cap <= 5000 && Number.isInteger(v.daily_calls) && v.daily_calls >= 0 && v.daily_calls <= 100000 && v.owners.length <= 20;
  const body = (reason: string) => ({ version: cur.version, enabled: v.enabled, row_cap: v.row_cap, daily_calls: v.daily_calls, owner_ids: v.owners.map((o) => o.id), reason });
  const dsCols: StdCol<BiDatasetInfo>[] = [
    { id: 'key', label: t('bifeed.col_key'), w: 240, cell: (d) => <span className="mono" dir="ltr">{d.key}</span>, text: (d) => d.key },
    { id: 'title', label: t('bifeed.col_title'), w: 260, cell: (d) => (ar ? d.title_ar : d.title_en), text: (d) => (ar ? d.title_ar : d.title_en) },
    { id: 'group', label: t('bifeed.col_group'), w: 140, cell: (d) => d.group, text: (d) => d.group },
    { id: 'endpoint', label: t('bifeed.col_endpoint'), w: 320, cell: (d) => <span className="mono text-xs" dir="ltr">{`${API_BASE}/bi/datasets/${d.key}`}</span>, text: (d) => `${API_BASE}/bi/datasets/${d.key}` },
  ];

  return (
    <section className="card space-y-5 p-4" data-testid="page-bi-feed">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Database size={16} aria-hidden />{t('bifeed.title')}</h2>
        <p className="text-sm text-mute">{t('bifeed.note')}</p>
      </div>

      <div className="space-y-3" data-testid="bi-setting">
        <label aria-label={t('bifeed.enable')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="bi-enabled" checked={v.enabled} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
          <span><span className="font-semibold">{t('bifeed.enable')}</span><span className="block text-xs text-mute">{t('bifeed.enable_note')}</span></span>
        </label>
        <label className="text-sm">{t('bifeed.row_cap')}<input type="number" min={100} max={5000} step={100} className="input ms-2 w-28" data-testid="bi-row-cap" value={v.row_cap} onChange={(e) => setDraft({ ...v, row_cap: Number(e.target.value) })} /></label>
        <label className="block text-sm">{t('bifeed.daily_calls')}<input type="number" min={0} max={100000} step={50} className="input ms-2 w-28" data-testid="bi-daily-calls" value={v.daily_calls} onChange={(e) => setDraft({ ...v, daily_calls: Number(e.target.value) })} /><span className="ms-2 text-xs text-mute">{t('bifeed.daily_calls_note')}</span></label>
        <div className="space-y-1 text-sm">
          <p className="font-semibold">{t('bifeed.owners')}</p>
          <p className="text-xs text-mute">{t('bifeed.owners_note')}</p>
          <PeoplePicker id="bi-owners" value={v.owners} onChange={(owners) => setDraft({ ...v, owners })} />
        </div>
        <button className="btn btn-accent" data-testid="bi-save" disabled={!dirty || !valid} onClick={() => setConfirm(true)}>{t('bifeed.save')}</button>
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{t('bifeed.datasets')}</h3>
        {!cur.enabled && <p className="text-sm text-mute" data-testid="bi-datasets-off">{t('bifeed.datasets_off')}</p>}
        {cur.enabled && ds.isError && <p className="text-sm text-mute" data-testid="bi-datasets-error">{t('bifeed.datasets_error')}</p>}
        {cur.enabled && ds.data && ds.data.datasets.length === 0 && <p className="text-sm text-mute" data-testid="bi-datasets-none">{t('bifeed.datasets_none')}</p>}
        {cur.enabled && ds.data && ds.data.datasets.length > 0 && (
          <StandardTable screen="bi-feed-datasets" testid="bi-datasets-table" noun="items" cols={dsCols} rows={ds.data.datasets}
            rowId={(d) => d.key} rowTestId={(d) => `bi-dataset-row-${d.key}`} export={false} />
        )}
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{t('bifeed.guide')}</h3>
        <p className="text-sm text-mute" data-testid="bi-guide-common">{t('bifeed.guide_common', { base: API_BASE })}</p>
        {TOOLS.map((tool) => (
          <details key={tool} className="text-sm" data-testid={`bi-guide-${tool}`}>
            <summary className="cursor-pointer font-semibold">{t(`bifeed.guide_${tool}_t`)}</summary>
            <p className="mt-1 text-mute">{t(`bifeed.guide_${tool}`)}</p>
          </details>
        ))}
      </div>

      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {confirm && (
        <FormDialog open onClose={() => setConfirm(false)} testid="bi-dialog" title={t('bifeed.title')} busy={set.isPending} error={set.isError ? errText(set.error as never, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setConfirm(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.confirm_set', { state: t(v.enabled ? 'bifeed.on' : 'bifeed.off_word'), cap: v.row_cap, owners: v.owners.length })}</p>
        </FormDialog>
      )}
    </section>
  );
}
