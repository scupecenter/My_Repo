import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useRowIds } from '@/lib/rowIds';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useListCatalogues } from '@/api/lists';
import { FINANCE_HUB_SEED, FINANCE_WIDGETS, type FinanceWidget, type UiFinanceHub } from '@/api/financeHub';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { useAssignPmoHubAdvisor, usePmoHubAdvisor } from '@/api/pmoFinance';
import { useUsers } from '@/api/admin';


/**
 * Financial Advisor assignment (contract 12323): an admin assigns the FIN_ADVISOR
 * position to a user with an explicitly named scope — all regions/modules, or the named
 * ones, optionally narrowed to named projects — saves with a reason, and the assignment
 * is active with its project scope enforced. There is no clearing here: an
 * assignment ends through the identity screens. Only a user holding an active assignment
 * gives expense money out of the central Financial Hub.
 */
function AdvisorSettingsSection() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePmoHubAdvisor(), save = useAssignPmoHubAdvisor();
  const users = useUsers({ q: '', status: '', role_id: '' });
  const [sel, setSel] = useState('');
  const [allRegions, setAllRegions] = useState(false);
  const [regionIds, setRegionIds] = useState('');
  const [allModules, setAllModules] = useState(false);
  const [moduleKeys, setModuleKeys] = useState('');
  const [projectIds, setProjectIds] = useState('');
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  const can = q.data?.can_assign === true;
  const people = users.data?.items ?? [];
  const nameOf = (id: string) => people.find((u) => u.id === id)?.display_name ?? id.slice(0, 8);
  const parsedRegionIds = regionIds.split(/[\s,]+/).filter(Boolean).map(Number);
  const regionIdsValid = parsedRegionIds.every((n) => Number.isInteger(n));
  const parsedModuleKeys = moduleKeys.split(/[\s,]+/).filter(Boolean);
  const parsedProjectIds = projectIds.split(/[\s,]+/).filter(Boolean);
  const scopeValid = (allRegions || (parsedRegionIds.length > 0 && regionIdsValid))
    && (allModules || parsedModuleKeys.length > 0);
  const dirty = Boolean(sel) && scopeValid;
  const roleName = q.data?.role ? (i18n.language === 'ar' ? q.data.role.name_ar : q.data.role.name_en) : null;
  return (
    <section className="card space-y-3 p-4" data-testid="fh-advisor-settings">
      <div><h2 className="font-bold">{t('fhs.advisor_title')}</h2><p className="text-sm text-mute">{t('fhs.advisor_note')}</p></div>
      {q.isError && <p role="alert" className="text-lateInk" data-testid="fh-advisor-error">{errText(q.error, t)}</p>}
      {!q.isError && !q.data && <QueryFallback queries={[q]} />}
      {q.data && (
        <>
          <p className="text-sm" data-testid="fh-advisor-current">
            {t('fhs.advisor_current')}: <strong>{roleName ?? t('fhs.advisor_role_missing')}</strong>
            {q.data.is_advisor ? <span className="text-mute"> · {t('fhs.advisor_you_are')}</span> : null}
          </p>
          {q.data.advisors.length === 0
            ? <p className="text-sm text-mute" data-testid="fh-advisor-none">{t('fhs.advisor_none_assigned')}</p>
            : (
              <ul className="text-sm" data-testid="fh-advisor-list">
                {q.data.advisors.map((a) => (
                  <li key={a.assignment_id} className="flex flex-wrap gap-2 border-t border-line py-1" data-testid={`fh-advisor-row-${a.assignment_id}`}>
                    <strong>{nameOf(a.user_id)}</strong>
                    <span className="text-mute">{t('fhs.advisor_valid_from', { at: a.valid_from })}</span>
                    <span className="text-mute">{a.valid_to ? t('fhs.advisor_valid_to', { at: a.valid_to }) : t('fhs.advisor_no_end')}</span>
                    <span className="chip">{t(a.active ? 'fhs.advisor_active' : 'fhs.advisor_inactive')}</span>
                  </li>
                ))}
              </ul>
            )}
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-52">{t('fhs.advisor_label')}</span>
            <select className="input font-normal" data-testid="fh-advisor-select" disabled={!can || users.isLoading} value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">{t('fhs.advisor_select_person')}</option>
              {people.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="fh-advisor-all-regions" disabled={!can} checked={allRegions} onChange={(e) => setAllRegions(e.target.checked)} />
            {t('fhs.advisor_all_regions')}
          </label>
          {!allRegions && (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-52">{t('fhs.advisor_region_ids')}</span>
              <input className="input font-normal" data-testid="fh-advisor-region-ids" disabled={!can} value={regionIds} onChange={(e) => setRegionIds(e.target.value)} placeholder={t('fhs.advisor_region_ids_hint')} />
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="fh-advisor-all-modules" disabled={!can} checked={allModules} onChange={(e) => setAllModules(e.target.checked)} />
            {t('fhs.advisor_all_modules')}
          </label>
          {!allModules && (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-52">{t('fhs.advisor_module_keys')}</span>
              <input className="input font-normal" data-testid="fh-advisor-module-keys" disabled={!can} value={moduleKeys} onChange={(e) => setModuleKeys(e.target.value)} placeholder={t('fhs.advisor_module_keys_hint')} />
            </label>
          )}
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-52">{t('fhs.advisor_project_ids')}</span>
            <input className="input font-normal" data-testid="fh-advisor-project-ids" disabled={!can} value={projectIds} onChange={(e) => setProjectIds(e.target.value)} placeholder={t('fhs.advisor_project_ids_hint')} />
          </label>
          <p className="text-xs text-mute">{t('fhs.advisor_hint')}</p>
          {users.isError && <p role="alert" className="text-lateInk" data-testid="fh-advisor-users-error">{errText(users.error, t)}</p>}
          {!users.isLoading && people.length === 0 && <p className="text-sm text-mute" data-testid="fh-advisor-no-people">{t('fhs.advisor_no_people')}</p>}
          <FieldErr errs={errs} path="/user_id" />
          <FieldErr errs={errs} path="/region_ids" />
          <FieldErr errs={errs} path="/module_keys" />
          <FieldErr errs={errs} path="/project_ids" />
          {can ? (
            <div className="flex gap-2">
              <button type="button" className="btn btn-accent" data-testid="fh-advisor-save" disabled={!dirty || save.isPending} onClick={() => setOpen(true)}>{t('fhs.advisor_assign')}</button>
              <button type="button" className="btn" data-testid="fh-advisor-discard" disabled={!sel && !regionIds && !moduleKeys && !projectIds}
                onClick={() => { setSel(''); setAllRegions(false); setRegionIds(''); setAllModules(false); setModuleKeys(''); setProjectIds(''); }}>{t('common.cancel')}</button>
            </div>
          ) : <p className="text-sm text-mute" data-testid="fh-advisor-read-only">{t('tstd.settings_read_only')}</p>}
          {open && (
            <FormDialog open onClose={() => setOpen(false)} testid="fh-advisor-dialog" title={t('fhs.advisor_title')} busy={save.isPending}
              error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
              onSubmit={(reason) => save.mutate(
                {
                  reason, user_id: sel,
                  all_regions: allRegions, region_ids: allRegions ? [] : parsedRegionIds,
                  all_modules: allModules, module_keys: allModules ? [] : parsedModuleKeys,
                  project_ids: parsedProjectIds,
                },
                { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setSel(''); setProjectIds(''); } },
              )} />
          )}
        </>
      )}
    </section>
  );
}

/**
 * Administration > Settings > Screens > Finance hub: every Finance hub setting in one place. Which cards show on the page, after how many days a
 * disbursed, unsettled advance warns, and the two aging bounds of the open-invoice buckets. Saved with a reason, If-Match and an audit row, like the
 * other interface features (ui.features, section finance_hub).
 */
export function FinanceHubSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFinanceHub | null>(null);
  const [open, setOpen] = useState(false);
  const pkgs = (useListCatalogues(false).data ?? []).find((c) => c.code === 'BoqPackage')?.values ?? [];
  const agingIds = useRowIds((f ?? FINANCE_HUB_SEED).aging_days.length);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="fh-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const base: UiFinanceHub = { ...FINANCE_HUB_SEED, ...saved.finance_hub, widgets: { ...FINANCE_HUB_SEED.widgets, ...saved.finance_hub?.widgets } };
  const v = f ?? base;
  const setNum = (key: 'settle_warn_days', raw: string) => setF({ ...v, [key]: Number(raw) });
  const setAging = (i: number, raw: string) => { const a = [...v.aging_days]; a[i] = Number(raw); setF({ ...v, aging_days: a }); };
  const addBand = () => { const a = [...v.aging_days]; a.push(Math.min(365, (a[a.length - 1] ?? 30) + 30)); setF({ ...v, aging_days: a }); };
  const dropBand = (i: number) => { agingIds.removeAt(i); setF({ ...v, aging_days: v.aging_days.filter((_, j) => j !== i) }); };
  return (
    <div className="space-y-4" data-testid="page-fh-settings">
      <AdvisorSettingsSection />
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('fhs.widgets_title')}</h2><p className="text-sm text-mute">{t('fhs.widgets_note')}</p></div>
        <SaveModelNote model="button" />
        {FINANCE_WIDGETS.map((k: FinanceWidget) => (
          <SwitchRow key={k} label={t(`fhs.widget_${k}`)} checked={v.widgets[k] ?? false} disabled={!can} testid={`fh-widget-${k}`} def={FINANCE_HUB_SEED.widgets[k]} onChange={(on) => setF({ ...v, widgets: { ...v.widgets, [k]: on } })} />
        ))}
      </section>
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('fhs.thresholds_title')}</h2><p className="text-sm text-mute">{t('fhs.thresholds_note')}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('fhs.settle_warn_days')}</span>
          <input type="number" min={1} max={365} disabled={!can} data-testid="fh-settle-warn" className="input w-24" value={v.settle_warn_days} onChange={(e) => setNum('settle_warn_days', e.target.value)}  {...fieldAria(errs, '/sections/finance_hub/settle_warn_days')}/>
        </label>
        <FieldErr errs={errs} path="/sections/finance_hub/settle_warn_days" />
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="fh-aging-list">
          <span className="min-w-52">{t('fhs.aging_days')}</span>
          {v.aging_days.map((d, i) => (
            <span key={agingIds.ids[i]} className="flex items-center gap-1">
              <input type="number" min={1} max={365} disabled={!can} aria-label={t('fhs.aging_band', { n: i + 1 })} title={t('fhs.aging_band_hint')} data-testid={`fh-aging-${i}`} className="input w-24" value={d} onChange={(e) => setAging(i, e.target.value)}  {...fieldAria(errs, '/sections/finance_hub/aging_days')}/>
              {can && v.aging_days.length > 2 && <button type="button" className="btn" aria-label={t('fhs.aging_drop')} title={t('fhs.aging_drop')} data-testid={`fh-aging-drop-${i}`} onClick={() => dropBand(i)}>×</button>}
            </span>
          ))}
          {can && v.aging_days.length < 6 && <button type="button" className="btn" title={t('fhs.aging_add_hint')} data-testid="fh-aging-add" onClick={addBand}>{t('fhs.aging_add')}</button>}
        </div>
        <FieldErr errs={errs} path="/sections/finance_hub/aging_days" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('fhs.match_tolerance')}</span>
          <input type="number" min={0} max={100} step="any" disabled={!can} data-testid="fh-tolerance" className="input w-24" value={v.match_tolerance_pct ?? 5} onChange={(e) => setF({ ...v, match_tolerance_pct: Number(e.target.value) })}  {...fieldAria(errs, '/sections/finance_hub/match_tolerance_pct')}/>
        </label>
        <FieldErr errs={errs} path="/sections/finance_hub/match_tolerance_pct" />
        <label className="flex items-center gap-2 text-sm" title={t('fhs.block_payment_hint')}>
          <input type="checkbox" disabled={!can} data-testid="fh-block-payment" checked={v.block_payment === true} onChange={(e) => setF({ ...v, block_payment: e.target.checked })}  {...fieldAria(errs, '/sections/finance_hub/block_payment')}/>
          {t('fhs.block_payment')}
        </label>
        <p className="text-xs text-mute">{t('fhs.block_payment_hint')}</p>
        <FieldErr errs={errs} path="/sections/finance_hub/block_payment" />
      </section>
      {pkgs.length > 0 && (
        <section className="card space-y-3 p-4" data-testid="fh-budget">
          <div><h2 className="font-bold">{t('fhs.cost_budget_title')}</h2><p className="text-sm text-mute">{t('fhs.cost_budget_note')}</p></div>
          {pkgs.map((p) => (
            <label key={p.code} className="flex items-center gap-2 text-sm">
              <span className="min-w-52">{p.label_en}</span>
              <input type="number" min={0} disabled={!can} data-testid={`fh-budget-${p.code}`} className="input w-40" value={v.cost_budget?.[p.code] ?? ''}
                onChange={(e) => { const b = { ...(v.cost_budget ?? {}) }; if (e.target.value === '') delete b[p.code]; else b[p.code] = Number(e.target.value); setF({ ...v, cost_budget: b }); }} />
            </label>
          ))}
          <FieldErr errs={errs} path="/sections/finance_hub/cost_budget" />
        </section>
      )}
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="fh-save" data-sui-save="" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="fh-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="fh-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, finance_hub: v }, reason, version: q.data.version }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="fh-dialog" title={t('fhs.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...saved, finance_hub: v }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
