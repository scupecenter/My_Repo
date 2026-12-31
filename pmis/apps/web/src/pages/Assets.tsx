import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  ASSET_STATUSES, downloadAssetExport, downloadAssetTemplate, useAssetReconcile,
  useAssetsList, useAssetsSettings, useAssetTree, useCompletePmPlan, useCreateAsset,
  useDecideDisposal, useDisposalList, useImportAssets, usePmPlans,
  useProposeDisposal, useSaveAssetSettings, useSavePmPlan,
  type AssetStatus,
} from '@/api/assets';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { Table } from '@/components/Table';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Asset register (999611, REL-14/15/16/24): the list over asset_lifecycle
 * with create, Excel template/import/export, PM templates and plans,
 * disposal proposals and the serial reconciliation report. The four
 * settings switches ship OFF; an admin turns them on here with a reason.
 */
export function Assets() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({
    code: '', title_en: '', title_ar: '', asset_class: '', site_ref: '',
    serial_no: '', manufacturer: '', model: '', purchase_cost: '', currency: 'LYD',
    warranty_end: '', maintenance_interval_days: '',
  });
  const [planForm, setPlanForm] = useState<Record<string, string>>({
    code: '', title_en: '', asset_class: '', interval_days: '90', trigger_kind: 'calendar',
  });

  useUnsavedGuard({ scope: 'pages', dirty: showCreate && Object.values(form).some((v) => v.trim() !== '' && v !== 'LYD'),
    label: L('Assets', 'الأصول') });
  const settings = useAssetsSettings();
  const enabled = settings.data?.register.enabled === true;
  const pmEnabled = settings.data?.pm.enabled === true;
  const disposalEnabled = settings.data?.decommission.enabled === true;
  const list = useAssetsList(
    { status: status || undefined, search: search || undefined, limit: 100 }, enabled,
  );
  const tree = useAssetTree(enabled);
  const plans = usePmPlans(undefined, enabled && pmEnabled);
  const disposal = useDisposalList(enabled && disposalEnabled);
  const reconcile = useAssetReconcile(enabled);
  const saveSettings = useSaveAssetSettings();
  const create = useCreateAsset();
  const importAssets = useImportAssets();
  const savePlan = useSavePmPlan();
  const completePlan = useCompletePmPlan();
  const propose = useProposeDisposal();
  const decide = useDecideDisposal();

  const toggle = (key: string, current: Record<string, unknown>, on: boolean) => {
    if (reason.trim().length < 3) {
      toast(L('Write a reason first (3+ characters).', 'اكتب سببًا أولًا (3 أحرف فأكثر).'));
      return;
    }
    saveSettings.mutate(
      { key, settings: { ...current, enabled: on }, reason },
      { onSuccess: () => toast(L('Settings saved.', 'حُفظت الإعدادات.')) },
    );
  };

  const submitCreate = () => {
    const asset: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(form)) {
      if (v.trim() === '') continue;
      asset[k] = ['purchase_cost', 'maintenance_interval_days'].includes(k) ? Number(v) : v.trim();
    }
    create.mutate(
      { asset, reason: reason || 'Asset created from the register page' },
      {
        onSuccess: () => {
          toast(L('Asset created.', 'أُنشئ الأصل.'));
          setShowCreate(false);
        },
      },
    );
  };

  const switches: { key: string; label: string; value: Record<string, unknown> | undefined }[] = [
    { key: 'assets.register', label: L('Asset register', 'سجل الأصول'), value: settings.data?.register },
    { key: 'assets.auto_create', label: L('Automatic creation', 'الإنشاء التلقائي'), value: settings.data?.auto_create },
    { key: 'assets.pm', label: L('Preventive maintenance', 'الصيانة الوقائية'), value: settings.data?.pm },
    { key: 'assets.decommission', label: L('Decommission and disposal', 'التقاعد والتخلص'), value: settings.data?.decommission },
  ];

  return (
    <div className="space-y-4" data-testid="page-assets">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">{L('Assets', 'الأصول')}</h1>
          <p className="text-sm text-mute">
            {L(
              'One register for every asset: site, serial, warranty, maintenance, cost and disposal.',
              'سجل واحد لكل أصل: الموقع والرقم التسلسلي والضمان والصيانة والتكلفة والتخلص.',
            )}
          </p>
        </div>
        {enabled && (
          <div className="flex flex-wrap gap-2">
            <button className="btn" data-testid="assets-template" onClick={() => void downloadAssetTemplate()}>
              {L('Excel template', 'قالب Excel')}
            </button>
            <button className="btn" data-testid="assets-export" onClick={() => void downloadAssetExport()}>
              {L('Export', 'تصدير')}
            </button>
            <label className="btn cursor-pointer" data-testid="assets-import-label">
              {L('Import', 'استيراد')}
              <input
                type="file" accept=".xlsx" className="hidden" data-testid="assets-import"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  importAssets.mutate(
                    { file, reason: reason || 'Asset import from the register page' },
                    {
                      onSuccess: (r) => toast(
                        L(`Imported: ${r.created} created, ${r.patched} updated.`,
                          `استُورد: ${r.created} أُنشئ، ${r.patched} حُدّث.`),
                      ),
                    },
                  );
                }}
              />
            </label>
            <button className="btn btn-accent" data-testid="assets-new" onClick={() => setShowCreate((v) => !v)}>
              {L('New asset', 'أصل جديد')}
            </button>
          </div>
        )}
      </div>

      <section className="card space-y-2 p-4" data-testid="assets-settings">
        <h2 className="font-bold">{L('Activation', 'التفعيل')}</h2>
        <input
          className="input w-full" data-testid="assets-reason" value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={L('Reason for every change on this page', 'سبب كل تغيير في هذه الصفحة')}
        />
        {settings.isError ? (
          <p role="alert" className="text-lateInk">{errText(settings.error, t)}</p>
        ) : !settings.data ? (
          <QueryFallback queries={[settings]} />
        ) : (
          <div className="flex flex-wrap gap-3">
            {switches.map((s) => (
              <label key={s.key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox" data-testid={`assets-switch-${s.key}`}
                  checked={s.value?.enabled === true}
                  onChange={(e) => toggle(s.key, s.value ?? {}, e.target.checked)}
                />
                {s.label}
              </label>
            ))}
          </div>
        )}
        {!enabled && settings.data && (
          <p className="text-sm text-mute" data-testid="assets-disabled">
            {L(
              'The asset register is off. Turn it on above, grant the Assets permission, then import the Excel template.',
              'سجل الأصول متوقف. فعّله أعلاه، وامنح صلاحية الأصول، ثم استورد قالب Excel.',
            )}
          </p>
        )}
      </section>

      {enabled && showCreate && (
        <section className="card space-y-2 p-4" data-testid="assets-create">
          <h2 className="font-bold">{L('New asset', 'أصل جديد')}</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {Object.keys(form).map((k) => (
              <label key={k} className="text-sm">
                <span className="text-mute">{k}</span>
                <input
                  className="input w-full" data-testid={`assets-field-${k}`}
                  value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button className="btn btn-accent" data-testid="assets-create-save" onClick={submitCreate}>
            {L('Create', 'إنشاء')}
          </button>
          {create.isError && <p role="alert" className="text-lateInk">{errText(create.error, t)}</p>}
        </section>
      )}

      {enabled && (
        <section className="card space-y-2 p-4" data-testid="assets-list">
          <div className="flex flex-wrap gap-2">
            <Select
              data-testid="assets-status-filter" value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label={L('Status', 'الحالة')}
            >
              <option value="">{L('All statuses', 'كل الحالات')}</option>
              {ASSET_STATUSES.map((s: AssetStatus) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
            <input
              className="input" data-testid="assets-search" value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={L('Search code, title or serial', 'ابحث بالرمز أو العنوان أو التسلسلي')}
            />
            {list.data && (
              <span className="text-sm text-mute">
                {list.data.total} {L('assets', 'أصل')}{tree.data ? ` · ${L('tree roots', 'جذور الشجرة')}: ${tree.data.items.length}` : ''}
                {Object.entries(list.data.by_status).map(([k, n]) => ` · ${k}: ${n}`).join('')}
              </span>
            )}
          </div>
          {list.isError ? (
            <p role="alert" className="text-lateInk">{errText(list.error, t)}</p>
          ) : !list.data ? (
            <QueryFallback queries={[list]} />
          ) : (
            <div className="overflow-x-auto">
              <Table className="w-full text-sm" caption={L('Asset register', 'سجل الأصول')}>
                <thead>
                  <tr className="text-start text-mute">
                    <th className="p-2 text-start">{L('Code', 'الرمز')}</th>
                    <th className="p-2 text-start">{L('Title', 'العنوان')}</th>
                    <th className="p-2 text-start">{L('Class', 'الفئة')}</th>
                    <th className="p-2 text-start">{L('Site', 'الموقع')}</th>
                    <th className="p-2 text-start">{L('Serial', 'التسلسلي')}</th>
                    <th className="p-2 text-start">{L('Status', 'الحالة')}</th>
                    <th className="p-2 text-start">{L('Warranty end', 'نهاية الضمان')}</th>
                    <th className="p-2 text-start">{L('Next maintenance', 'الصيانة التالية')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((a) => (
                    <tr key={a.id} className="border-t" data-testid={`asset-row-${a.code}`}>
                      <td className="p-2">
                        <Link className="hover:underline" to={`/assets/${a.id}`}>{a.code}</Link>
                      </td>
                      <td className="p-2">{(ar && a.title_ar) || a.title_en}</td>
                      <td className="p-2">{a.asset_class ?? '—'}</td>
                      <td className="p-2">{a.site_code ?? a.site_ref ?? '—'}</td>
                      <td className="p-2">{a.serial_no ?? '—'}</td>
                      <td className="p-2">{a.status}</td>
                      <td className={`p-2 ${a.warranty_expiring ? 'text-lateInk' : ''}`}>
                        {a.warranty_end ?? '—'}
                      </td>
                      <td className={`p-2 ${a.maintenance_due ? 'text-lateInk' : ''}`}>
                        {a.next_maintenance_date ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </section>
      )}

      {enabled && reconcile.data && (
        <section className="card space-y-1 p-4" data-testid="assets-reconcile">
          <h2 className="font-bold">{L('Reconciliation', 'المطابقة')}</h2>
          <p className="text-sm">
            {L('Serials on site without an asset', 'أرقام تسلسلية في موقع بلا أصل')}:
            {' '}{reconcile.data.serials_without_asset.length}
            {' · '}
            {L('Assets whose serial left their site', 'أصول غادر رقمها موقعها')}:
            {' '}{reconcile.data.assets_without_serial_on_site.length}
          </p>
          {reconcile.data.serials_without_asset.slice(0, 20).map((s) => (
            <p key={s.serial_id} className="text-sm text-mute">
              {s.serial_no} · {s.item_code} · {s.status}
            </p>
          ))}
        </section>
      )}

      {enabled && pmEnabled && (
        <section className="card space-y-2 p-4" data-testid="assets-pm">
          <h2 className="font-bold">{L('Preventive maintenance', 'الصيانة الوقائية')}</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
            {Object.keys(planForm).map((k) => (
              <label key={k} className="text-sm">
                <span className="text-mute">{k}</span>
                <input
                  className="input w-full" data-testid={`pm-field-${k}`}
                  value={planForm[k]} onChange={(e) => setPlanForm({ ...planForm, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button
            className="btn" data-testid="pm-template-save"
            onClick={() => savePlan.mutate(
              {
                plan: {
                  code: planForm.code, title_en: planForm.title_en,
                  asset_class: planForm.asset_class || null, is_template: true,
                  trigger_kind: planForm.trigger_kind,
                  interval_days: planForm.interval_days ? Number(planForm.interval_days) : null,
                },
                reason: reason || 'PM template from the assets page',
              },
              { onSuccess: () => toast(L('PM template saved.', 'حُفظ قالب الصيانة.')) },
            )}
          >
            {L('Save class template', 'حفظ قالب الفئة')}
          </button>
          {plans.data?.items.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`pm-row-${p.code}`}>
              <span className="font-semibold">{p.code}</span>
              <span>{p.title_en}</span>
              <span className="text-mute">
                {p.is_template
                  ? `${L('template', 'قالب')} · ${p.asset_class ?? ''}`
                  : `${p.asset_code ?? ''} · ${L('due', 'مستحق')} ${p.next_due_at ?? '—'}`}
                {' · '}{p.trigger_kind}
                {p.interval_days ? ` · ${p.interval_days}d` : ''}
              </span>
              {!p.is_template && p.status === 'active' && (
                <button
                  className="btn" data-testid={`pm-complete-${p.code}`}
                  onClick={() => completePlan.mutate(
                    { id: p.id, reason: reason || 'PM completed from the assets page' },
                    { onSuccess: () => toast(L('PM completed.', 'اكتملت الصيانة.')) },
                  )}
                >
                  {L('Complete', 'إكمال')}
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      {enabled && disposalEnabled && disposal.data && (
        <section className="card space-y-2 p-4" data-testid="assets-disposal">
          <h2 className="font-bold">{L('Decommission and disposal', 'التقاعد والتخلص')}</h2>
          <p className="text-xs text-mute">{L('Replacement proposals are computed from age, condition, warranty, failures and repair cost.', 'تُحسب مقترحات الاستبدال من العمر والحالة والضمان والأعطال وتكلفة الإصلاح.')}</p>
          {disposal.data.candidates.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`disposal-candidate-${a.code}`}>
              <Link className="hover:underline" to={`/assets/${a.id}`}>{a.code}</Link>
              <span className="text-mute">{(a.candidate_score.reasons ?? []).join(', ')}</span>
              <button
                className="btn" data-testid={`disposal-propose-${a.code}`}
                onClick={() => propose.mutate(
                  { asset_id: a.id, reason: reason || 'Decommission candidate from the assets page' },
                  { onSuccess: () => toast(L('Disposal proposed.', 'اقتُرح التخلص.')) },
                )}
              >
                {L('Propose disposal', 'اقتراح التخلص')}
              </button>
            </div>
          ))}
          {disposal.data.items.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`disposal-row-${d.code}`}>
              <span className="font-semibold">{d.code}</span>
              <span>{d.asset_code}</span>
              <span className="text-mute">{d.state}</span>
              {d.steering_submission_id && <span className="text-mute">{L('steering linked', 'مرتبط بالتوجيه')}</span>}
              {d.dismantle_record_id && <span className="text-mute">{L('dismantle linked', 'مرتبط بالفك')}</span>}
              {d.warehouse_return_record_id && <span className="text-mute">{L('warehouse return linked', 'مرتبط بإرجاع المخزن')}</span>}
              {d.state === 'proposed' && (
                <>
                  <button
                    className="btn" data-testid={`disposal-approve-${d.code}`}
                    onClick={() => decide.mutate({ id: d.id, action: 'approve', reason: reason || 'Disposal approved' })}
                  >
                    {L('Approve', 'اعتماد')}
                  </button>
                  <button
                    className="btn" data-testid={`disposal-reject-${d.code}`}
                    onClick={() => decide.mutate({ id: d.id, action: 'reject', reason: reason || 'Disposal rejected' })}
                  >
                    {L('Reject', 'رفض')}
                  </button>
                </>
              )}
              {d.state === 'dismantling' && (
                <button
                  className="btn" data-testid={`disposal-close-${d.code}`}
                  onClick={() => decide.mutate({
                    id: d.id, action: 'close', reason: reason || 'Disposal closed', method: 'scrap',
                  })}
                >
                  {L('Close as disposed', 'إغلاق كمُتخلَّص منه')}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
