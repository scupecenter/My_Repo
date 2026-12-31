import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  useAssetDetail, useAssetHistory, useAssetsSettings, useCompletePmPlan,
  useMeterReading, usePatchAsset, useTransitionAsset, type AssetStatus,
} from '@/api/assets';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { EntityRelated } from '@/components/EntityRelated';
import { useToast } from '@/components/Toast';

const NEXT: Record<string, AssetStatus[]> = {
  planned: ['stored', 'in_service', 'retired', 'disposed'],
  stored: ['planned', 'in_service', 'retired', 'disposed'],
  in_service: ['stored', 'under_maintenance', 'warranty_claim', 'retired', 'disposed'],
  under_maintenance: ['in_service', 'warranty_claim', 'retired', 'disposed'],
  warranty_claim: ['in_service', 'under_maintenance', 'retired', 'disposed'],
  retired: ['stored', 'disposed'],
  disposed: [],
};

const TABS = [
  'overview', 'tree', 'warranty', 'work_orders', 'pm', 'telemetry',
  'documents', 'costs', 'history',
] as const;
type Tab = (typeof TABS)[number];

/**
 * Asset detail (999611, REL-14): Overview, Tree, Warranty, Work orders, PM,
 * Telemetry, Documents, Costs and History over the one asset_lifecycle row,
 * with edit (null fields unchanged), status transitions and meter readings.
 */
export function AssetDetail() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const toast = useToast();
  const { id = '' } = useParams();
  const [tab, setTab] = useState<Tab>('overview');
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState('');
  const [metric, setMetric] = useState('running_hours');
  const [meterValue, setMeterValue] = useState('');

  const settings = useAssetsSettings();
  const enabled = settings.data?.register.enabled === true;
  const detail = useAssetDetail(id || null, enabled);
  const history = useAssetHistory(id || null, enabled && tab === 'history');
  const patch = usePatchAsset();
  const transition = useTransitionAsset();
  const completePlan = useCompletePmPlan();
  const meter = useMeterReading();
  const a = detail.data;

  const tabLabel = (k: Tab): string => ({
    overview: L('Overview', 'نظرة عامة'),
    tree: L('Tree', 'الشجرة'),
    warranty: L('Warranty', 'الضمان'),
    work_orders: L('Work orders', 'أوامر العمل'),
    pm: L('PM', 'الصيانة الوقائية'),
    telemetry: L('Telemetry', 'القياسات'),
    documents: L('Documents', 'المستندات'),
    costs: L('Costs', 'التكاليف'),
    history: L('History', 'السجل'),
  })[k];

  const row = (label: string, value: unknown) => (
    <div className="flex justify-between gap-4 border-b py-1 text-sm">
      <span className="text-mute">{label}</span>
      <span>{value === null || value === undefined || value === '' ? '—' : String(value)}</span>
    </div>
  );

  return (
    <div className="space-y-4" data-testid="page-asset-detail">
      <Link className="text-sm hover:underline" to="/assets">
        ← {L('Assets', 'الأصول')}
      </Link>
      {settings.isError || detail.isError ? (
        <p role="alert" className="card p-4 text-lateInk">
          {errText(settings.error ?? detail.error, t)}
        </p>
      ) : !settings.data || (enabled && !a) ? (
        <QueryFallback queries={[settings, detail]} />
      ) : !enabled ? (
        <p className="card p-4 text-mute" data-testid="asset-detail-disabled">
          {L('The asset register is off.', 'سجل الأصول متوقف.')}
        </p>
      ) : a ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-lg font-bold">
                {a.code} — {(ar && a.title_ar) || a.title_en}
              </h1>
              <p className="text-sm text-mute">
                {a.status} · {a.asset_class ?? '—'} · {a.site_code ?? a.site_ref ?? '—'}
                {' · '}{a.serial_no ?? '—'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(NEXT[a.status] ?? []).map((to) => (
                <button
                  key={to} className="btn" data-testid={`asset-transition-${to}`}
                  onClick={() => transition.mutate(
                    { id: a.id, to_status: to, reason: reason || `Move asset to ${to}` },
                    { onSuccess: () => toast(L(`Asset moved to ${to}.`, `نُقل الأصل إلى ${to}.`)) },
                  )}
                >
                  {to}
                </button>
              ))}
            </div>
          </div>

          <EntityRelated kind="asset" id={a.id} />
          <input
            className="input w-full" data-testid="asset-detail-reason" value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={L('Reason for every change', 'سبب كل تغيير')}
          />
          {transition.isError && (
            <p role="alert" className="text-lateInk">{errText(transition.error, t)}</p>
          )}

          <div className="flex flex-wrap gap-1" role="tablist">
            {TABS.map((k) => (
              <button
                key={k} role="tab" aria-selected={tab === k}
                className={`btn ${tab === k ? 'btn-accent' : ''}`}
                data-testid={`asset-tab-${k}`} onClick={() => setTab(k)}
              >
                {tabLabel(k)}
              </button>
            ))}
          </div>

          <section className="card space-y-2 p-4" data-testid={`asset-panel-${tab}`}>
            {tab === 'overview' && (
              <>
                {row(L('Class / kind', 'الفئة / النوع'), `${a.asset_class ?? '—'} / ${a.asset_kind ?? '—'}`)}
                {row(L('Criticality', 'الأهمية'), a.criticality)}
                {row(L('Manufacturer / model / firmware', 'الصانع / الطراز / البرنامج'),
                  [a.manufacturer, a.model, a.firmware].filter(Boolean).join(' · '))}
                {row(L('Item', 'الصنف'), a.item_code ? `${a.item_code} — ${a.item_name ?? ''}` : null)}
                {row(L('Quantity', 'الكمية'), a.quantity)}
                {row(L('Custody', 'العهدة'), a.custody)}
                {row(L('Condition', 'الحالة الفنية'), a.condition)}
                {row(L('Installed / commissioned', 'التركيب / التشغيل'),
                  [a.installed_date, a.commissioned_at].filter(Boolean).join(' · '))}
                {row(L('Parent asset', 'الأصل الأب'), a.parent_code)}
                <div className="flex flex-wrap gap-2 pt-2">
                  <input
                    className="input" data-testid="asset-edit-title" value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={L('New English title (warranty stays)', 'عنوان إنجليزي جديد (يبقى الضمان)')}
                  />
                  <button
                    className="btn" data-testid="asset-edit-save"
                    onClick={() => patch.mutate(
                      {
                        id: a.id,
                        asset: { title_en: title, version: a.version },
                        reason: reason || 'Asset title edited',
                      },
                      { onSuccess: () => toast(L('Asset saved.', 'حُفظ الأصل.')) },
                    )}
                  >
                    {L('Save title', 'حفظ العنوان')}
                  </button>
                </div>
                {patch.isError && <p role="alert" className="text-lateInk">{errText(patch.error, t)}</p>}
              </>
            )}
            {tab === 'tree' && (
              a.children.length === 0
                ? <p className="text-sm text-mute">{L('No child assets.', 'لا أصول فرعية.')}</p>
                : a.children.map((c) => (
                  <p key={c.id} className="text-sm">
                    <Link className="hover:underline" to={`/assets/${c.id}`}>{c.code}</Link>
                    {' — '}{(ar && c.title_ar) || c.title_en} · {c.status}
                  </p>
                ))
            )}
            {tab === 'warranty' && (
              <>
                {row(L('Warranty start', 'بداية الضمان'), a.warranty_start)}
                {row(L('Warranty end', 'نهاية الضمان'), a.warranty_end)}
                {row(L('Days left', 'الأيام المتبقية'), a.warranty_days_left)}
                {row(L('Expiring soon', 'ينتهي قريبًا'), a.warranty_expiring ? L('yes', 'نعم') : L('no', 'لا'))}
                {row(L('Replacement due', 'استحقاق الاستبدال'), a.replacement_due)}
              </>
            )}
            {tab === 'work_orders' && (
              a.work_orders.length === 0
                ? <p className="text-sm text-mute">{L('No corrective work orders.', 'لا أوامر عمل تصحيحية.')}</p>
                : a.work_orders.map((w) => (
                  <p key={w.entity_id} className="text-sm">
                    {w.title ?? w.asset_ref ?? w.entity_id} · {w.state}
                  </p>
                ))
            )}
            {tab === 'pm' && (
              a.pm_plans.length === 0
                ? <p className="text-sm text-mute">
                    {L('No PM plans. Commissioning creates them from class templates.',
                      'لا خطط صيانة. ينشئها التشغيل من قوالب الفئة.')}
                  </p>
                : a.pm_plans.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold">{p.code}</span>
                    <span>{p.title_en}</span>
                    <span className="text-mute">
                      {p.trigger_kind} · {L('due', 'مستحق')} {p.next_due_at ?? '—'}
                      {' · '}{L('last done', 'آخر تنفيذ')} {p.last_done_at ?? '—'}
                    </span>
                    {p.status === 'active' && (
                      <button
                        className="btn" data-testid={`asset-pm-complete-${p.code}`}
                        onClick={() => completePlan.mutate({
                          id: p.id, reason: reason || 'PM completed',
                        })}
                      >
                        {L('Complete', 'إكمال')}
                      </button>
                    )}
                  </div>
                ))
            )}
            {tab === 'telemetry' && (
              <>
                <div className="flex flex-wrap gap-2">
                  <input
                    className="input" data-testid="asset-meter-metric" value={metric}
                    onChange={(e) => setMetric(e.target.value)}
                    placeholder={L('Metric', 'المقياس')}
                  />
                  <input
                    className="input" data-testid="asset-meter-value" value={meterValue}
                    onChange={(e) => setMeterValue(e.target.value)}
                    placeholder={L('Value', 'القيمة')} inputMode="decimal"
                  />
                  <button
                    className="btn" data-testid="asset-meter-save"
                    onClick={() => meter.mutate(
                      {
                        id: a.id, metric, value: Number(meterValue),
                        reason: reason || 'Meter reading recorded',
                      },
                      {
                        onSuccess: (r) => toast(
                          L(`Reading saved; ${r.plans_due} PM plan(s) due.`,
                            `حُفظت القراءة؛ ${r.plans_due} خطة مستحقة.`),
                        ),
                      },
                    )}
                  >
                    {L('Record reading', 'تسجيل قراءة')}
                  </button>
                </div>
                {a.meter_readings.map((m) => (
                  <p key={m.id} className="text-sm">
                    {m.metric}: {String(m.value)} · {m.read_at.slice(0, 19).replace('T', ' ')}
                  </p>
                ))}
              </>
            )}
            {tab === 'documents' && (
              <>
                {row(L('Contract record', 'سجل العقد'), a.contract_record_id)}
                {row(L('Contractor record', 'سجل المقاول'), a.contractor_record_id)}
                {row(L('Cost source reference', 'مرجع مصدر التكلفة'), a.cost_source_ref)}
                {a.disposal_requests.map((d) => (
                  <p key={d.id} className="text-sm">
                    {d.code} · {d.state}
                    {d.certificate_ref ? ` · ${L('certificate', 'شهادة')} ${d.certificate_ref}` : ''}
                  </p>
                ))}
              </>
            )}
            {tab === 'costs' && (
              <>
                {row(L('Purchase cost', 'تكلفة الشراء'),
                  a.purchase_cost === null ? null : `${a.purchase_cost} ${a.currency ?? ''}`)}
                {row(L('Useful life (months)', 'العمر الإنتاجي (شهر)'), a.useful_life_months)}
                {row(L('Salvage value', 'القيمة المتبقية'), a.salvage_value)}
                {row(L('Age (years)', 'العمر (سنة)'), a.age_years)}
                {row(L('Book value', 'القيمة الدفترية'),
                  a.book_value === null ? null : `${a.book_value} ${a.currency ?? ''}`)}
              </>
            )}
            {tab === 'history' && (
              history.isError
                ? <p role="alert" className="text-lateInk">{errText(history.error, t)}</p>
                : !history.data
                  ? <QueryFallback queries={[history]} />
                  : history.data.items.map((e) => (
                    <p key={e.id} className="text-sm">
                      <span className="text-mute">{e.created_at.slice(0, 19).replace('T', ' ')}</span>
                      {' — '}{e.event_type}
                      {e.from_status || e.to_status ? ` ${e.from_status ?? ''} → ${e.to_status ?? ''}` : ''}
                      {e.reason ? ` · ${e.reason}` : ''}
                    </p>
                  ))
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
