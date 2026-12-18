import { Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectSearch } from '@/api/types';
import { useConnectSearchSettings, useSetConnectSearchSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Search (migration 8068, contract 0.15.9863; design docs/spec/connect-search.md). OFF by default: while off, the search boxes
 * disappear and the search door refuses every request. Every option of the shape is editable here; a change takes a reason and a step-up and is
 * audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ConnectSearchSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectSearchSettings(), set = useSetConnectSearchSettings();
  const [draft, setDraft] = useState<ConnectSearch | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="srch-loading" />;
  const cur = q.data;
  const base: ConnectSearch = { enabled: cur.enabled, fuzzy: cur.fuzzy, max_results: cur.max_results, min_query_length: cur.min_query_length, search_archived_channels: cur.search_archived_channels };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectSearch>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'fuzzy' | 'search_archived_channels', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-search-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Search size={16} aria-hidden />{t('srch.title')}</h2>
        <p className="text-sm text-mute">{t('srch.note')}</p>
      </div>
      {toggle('enabled', 'srch-enabled', 'srch.enabled', 'srch.enabled_note')}
      {toggle('fuzzy', 'srch-fuzzy', 'srch.fuzzy', 'srch.fuzzy_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('srch.limits')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('srch.max_results')}
          <input type="number" min={1} max={100} className="input w-24" data-testid="srch-max-results" value={v.max_results ?? 25}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_results: Math.min(100, Math.floor(n)) }); }} /></label>
        <label className="flex items-center gap-2 text-sm">{t('srch.min_query_length')}
          <input type="number" min={1} max={10} className="input w-24" data-testid="srch-min-query" value={v.min_query_length ?? 2}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ min_query_length: Math.min(10, Math.floor(n)) }); }} /></label>
        {toggle('search_archived_channels', 'srch-archived', 'srch.archived', 'srch.archived_note')}
      </fieldset>
      <p className="text-xs text-mute" data-testid="srch-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="srch-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="srch-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('srch.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="srch-dialog" title={t('srch.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="srch-confirm">{t('srch.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
