import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegions } from '@/api/sites';
import { SITE_TEMPLATE_FIELDS, useSetSiteTemplates, useSiteTemplatesSetting, type SiteTemplate } from '@/api/siteTemplates';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const FLAGS = ['scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only'];
const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation'];

/**
 * Settings, Data, Site templates (migration 8027, FT-20). Named sets of new-site fields that pre-fill the empty fields of the New site form. Off by default (no templates).
 * Blank values are left out of the template, so a template fills only what it names.
 */
export function SiteTemplatesScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSiteTemplatesSetting(), set = useSetSiteTemplates();
  const regions = useRegions();
  const [draft, setDraft] = useState<SiteTemplate[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-sitetpl"><QueryFallback queries={[q]} testid="sitetpl-loading" /></section>;
  const cur = draft ?? q.data.templates;
  const edit = (i: number, patch: Partial<SiteTemplate>) => setDraft(cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setValue = (i: number, k: string, v: string) => {
    const values = { ...cur[i]!.values };
    if (v === '') delete values[k]; else values[k] = k === 'region_id' ? Number(v) : v;
    edit(i, { values });
  };
  const blank = (): SiteTemplate => {
    let n = cur.length + 1;
    while (cur.some((x) => x.id === `template-${n}`)) n += 1;
    return { id: `template-${n}`, name: '', name_ar: null, enabled: false, values: {} };
  };
  const invalid = cur.some((r) => !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(r.id) || !r.name.trim() || Object.keys(r.values).length === 0);
  const dup = cur.some((r, i) => cur.findIndex((x) => x.id === r.id || x.name.trim().toLowerCase() === r.name.trim().toLowerCase()) !== i);
  const save = (reason: string) => set.mutate({ version: q.data!.version, body: { templates: cur.map((r) => ({ ...r, name: r.name.trim() })), reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } });
  const rname = (r: { name_en?: string; name_ar?: string | null }) => (i18n.language === 'ar' && r.name_ar) || r.name_en || '';

  return (
    <section className="card space-y-3 p-4" data-testid="page-sitetpl">
      <h2 className="font-bold">{t('siteTemplates.title')}</h2>
      <p className="text-sm text-mute">{t('siteTemplates.note')}</p>
      <p className="mono text-xs text-mute" data-testid="sitetpl-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      {cur.length === 0 && <p className="text-sm" data-testid="sitetpl-off">{t('siteTemplates.off')}</p>}
      {cur.map((r, i) => (
        <fieldset key={i} className="space-y-2 rounded-md border border-line p-2" data-testid={`sitetpl-row-${i}`}>
          <div className="grid gap-2 md:grid-cols-4">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid={`sitetpl-enabled-${i}`} checked={r.enabled} onChange={(e) => edit(i, { enabled: e.target.checked })} />{t('siteTemplates.enabled')}
            </label>
            <label className="text-sm">{t('siteTemplates.id')}<input className="input mt-1" dir="ltr" data-testid={`sitetpl-id-${i}`} value={r.id} onChange={(e) => edit(i, { id: e.target.value })} /></label>
            <label className="text-sm">{t('siteTemplates.name')}<input className="input mt-1" data-testid={`sitetpl-name-${i}`} maxLength={60} value={r.name} onChange={(e) => edit(i, { name: e.target.value })} /></label>
            <label className="text-sm">{t('siteTemplates.name_ar')}<input className="input mt-1" dir="rtl" data-testid={`sitetpl-namear-${i}`} maxLength={60} value={r.name_ar ?? ''} onChange={(e) => edit(i, { name_ar: e.target.value || null })} /></label>
          </div>
          <p className="text-sm font-semibold">{t('siteTemplates.fields')}</p>
          <div className="grid gap-2 md:grid-cols-3">
            {SITE_TEMPLATE_FIELDS.map((k) => {
              const v = r.values[k] === undefined || r.values[k] === null ? '' : String(r.values[k]);
              const tid = `sitetpl-${k}-${i}`;
              return (
                <label key={k} className="text-sm">{k === 'region_id' ? t('siteTemplates.region') : k}
                  {k === 'region_id' ? (
                    <select className="input mt-1" data-testid={tid} value={v} onChange={(e) => setValue(i, k, e.target.value)}>
                      <option value="">{t('siteTemplates.value_blank')}</option>
                      {(regions.data ?? []).map((x) => <option key={x.id} value={x.id}>{rname(x as { name_en?: string; name_ar?: string | null })}</option>)}
                    </select>
                  ) : FLAGS.includes(k) ? (
                    <select className="input mt-1" data-testid={tid} value={v} onChange={(e) => setValue(i, k, e.target.value)}>
                      <option value="">{t('siteTemplates.value_blank')}</option><option value="yes">Yes</option><option value="na">No</option>
                    </select>
                  ) : k === 'delivery_scenario' ? (
                    <select className="input mt-1" data-testid={tid} value={v} onChange={(e) => setValue(i, k, e.target.value)}>
                      <option value="">{t('siteTemplates.value_blank')}</option>{SCENARIOS.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  ) : (
                    <input className="input mt-1" data-testid={tid} maxLength={200} value={v} onChange={(e) => setValue(i, k, e.target.value)} />
                  )}
                </label>
              );
            })}
          </div>
          <button type="button" className="btn btn-ghost text-sm" data-testid={`sitetpl-remove-${i}`} onClick={() => setDraft(cur.filter((_, j) => j !== i))}><X size={14} />{t('siteTemplates.remove')}</button>
        </fieldset>
      ))}
      {dup && <p className="text-sm text-late" role="alert" data-testid="sitetpl-dup">{t('siteTemplates.duplicate')}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="sitetpl-add" disabled={cur.length >= 50} onClick={() => setDraft([...cur, blank()])}><Plus size={14} />{t('siteTemplates.add')}</button>
        <button className="btn btn-accent" data-testid="sitetpl-save" disabled={!draft || invalid || dup} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { templates: cur.map((r) => ({ ...r, name: r.name.trim() })), reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && <FormDialog open onClose={() => setOpen(false)} testid="sitetpl-dialog" title={t('siteTemplates.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save} />}
    </section>
  );
}
