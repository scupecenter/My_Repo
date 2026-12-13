import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

interface Entry { key: string; register: string; group: string; title_en: string; title_ar: string; group_by: string; default_view: string; enabled: boolean; sort_order: number }
interface Design { id: string; report_key: string; name: string; options: Record<string, unknown>; shared: boolean; mine: boolean }
const GROUPS = ['projects', 'procurement', 'quality', 'risk', 'warehouse', 'finance', 'equipment'] as const;

/**
 * Settings > Data > Report catalogue: the complete Report Center settings in one clear bilingual
 * screen. An admin adds catalogue entries over the same report_key (register, group, bilingual
 * titles, grouping, default view), enables or disables them (off by default) and removes them;
 * saved designs are listed with their sharing switch (private by default, shared is read-only).
 * Admin chooses/activates/adds data only; every save carries a reason and is audited.
 */
export function ReportCatalogueSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['report-catalogue'], queryFn: () => api.get<{ items: Entry[] }>('/reports/catalogue') });
  const designs = useQuery({ queryKey: ['report-designs-settings'], queryFn: () => api.get<{ items: Design[] }>('/reports/designs') });
  const save = useMutation<Entry, ApiError, { entry: Entry; reason: string }>({
    mutationFn: ({ entry, reason }) => api.put('/reports/catalogue', { body: { ...entry, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['report-catalogue'] }),
  });
  const share = useMutation<Design, ApiError, Design>({
    mutationFn: (d) => api.put('/reports/designs', { body: { id: d.id, report_key: d.report_key, name: d.name, options: d.options, shared: !d.shared } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['report-designs-settings'] }),
  });
  const blank: Entry = { key: '', register: '', group: 'projects', title_en: '', title_ar: '', group_by: 'state', default_view: 'table', enabled: false, sort_order: 100 };
  const [form, setForm] = useState<Entry>(blank);
  const [open, setOpen] = useState(false);
  useUnsavedGuard({
    scope: 'settings', needsReason: true, label: t('reportCatalogueSet.title'),
    dirty: JSON.stringify(form) !== JSON.stringify(blank),
    onSave: async (reason) => {
      if (!/^[a-z][a-z0-9_]{1,59}$/.test(form.key) || !form.register.trim() || !form.title_en.trim()) return false;
      await save.mutateAsync({ entry: form, reason });
      setForm(blank);
      return true;
    },
  });
  if (!q.data) return <QueryFallback queries={[q]} testid="report-catalogue-loading" />;
  const valid = /^[a-z][a-z0-9_]{1,59}$/.test(form.key) && form.register.trim() && form.title_en.trim();
  return (
    <section className="card space-y-4 p-4" data-testid="page-report-catalogue-settings">
      <div>
        <h2 className="font-bold">{t('reportCatalogueSet.title')}</h2>
        <p className="text-sm text-mute">{t('reportCatalogueSet.note')}</p>
        <p className="text-xs text-mute">{t('reportCatalogueSet.off_by_default')}</p>
      </div>
      <div className="space-y-2">
        {q.data.items.length === 0 && <p className="text-sm text-mute" data-testid="report-catalogue-empty">{t('reportCatalogueSet.empty')}</p>}
        {q.data.items.map((e) => (
          <div key={e.key} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-catalogue-${e.key}`}>
            <span className="font-semibold">{e.title_en}</span><span className="text-mute">{e.key} · {e.register} · {e.group}</span>
            <span className="chip">{e.enabled ? t('reportCatalogueSet.enabled') : t('reportCatalogueSet.disabled')}</span>
            <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setForm(e)}>{t('reportCatalogueSet.edit')}</button>
          </div>
        ))}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.key')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.register')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-register" value={form.register} onChange={(e) => setForm({ ...form, register: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.group')}
          <select className="input mt-1 w-full font-normal" data-testid="report-catalogue-group" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })}>
            {GROUPS.map((g) => <option key={g} value={g}>{t(`reportCatalogueSet.group_${g}`)}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.title_en')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-title-en" value={form.title_en} onChange={(e) => setForm({ ...form, title_en: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.title_ar')}
          <input className="input mt-1 w-full font-normal" data-testid="report-catalogue-title-ar" value={form.title_ar} onChange={(e) => setForm({ ...form, title_ar: e.target.value })} /></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.group_by')}
          <select className="input mt-1 w-full font-normal" data-testid="report-catalogue-group-by" value={form.group_by} onChange={(e) => setForm({ ...form, group_by: e.target.value })}>
            {['state', 'region', 'record_type', 'site_code'].map((g) => <option key={g} value={g}>{g}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('reportCatalogueSet.default_view')}
          <select className="input mt-1 w-full font-normal" data-testid="report-catalogue-view" value={form.default_view} onChange={(e) => setForm({ ...form, default_view: e.target.value })}>
            {['table', 'grouped', 'chart', 'cards'].map((g) => <option key={g} value={g}>{t(`reportCatalogueSet.view_${g}`)}</option>)}
          </select></label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" data-testid="report-catalogue-enabled" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          {t('reportCatalogueSet.enabled')}</label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="report-catalogue-save" disabled={!valid} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('reportCatalogueSet.designs')}</h3>
        <p className="text-sm text-mute">{t('reportCatalogueSet.designs_note')}</p>
        {(designs.data?.items ?? []).map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2 text-sm" data-testid={`report-design-${d.id}`}>
            <span className="font-semibold">{d.name}</span><span className="text-mute">{d.report_key}</span>
            <span className="chip">{d.shared ? t('reportCatalogueSet.shared') : t('reportCatalogueSet.private')}</span>
            {d.mine && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`report-design-share-${d.id}`} onClick={() => share.mutate(d)}>
              {d.shared ? t('reportCatalogueSet.make_private') : t('reportCatalogueSet.make_shared')}</button>}
          </div>
        ))}
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="report-catalogue-dialog" title={t('reportCatalogueSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ entry: form, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(blank); } })} />
      )}
    </section>
  );
}
