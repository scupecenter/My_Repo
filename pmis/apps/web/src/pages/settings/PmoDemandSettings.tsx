import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  usePmoDemandSettings, usePmoFundingScenario, usePmoFundingScenarios, useSavePmoDemandSettings, useSavePmoFundingScenario,
  type PmoDemandSettings, type PmoScoringCriterion, type PmoType,
} from '@/api/pmoDemand';
import { useMe } from '@/api/hooks';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useRowIds } from '@/lib/rowIds';
import { Select } from '@/components/ui/Select';

const TYPES: PmoType[] = ['supportive', 'controlling', 'directive', 'strategic'];
const CODE = /^[a-z][a-z0-9_]{1,40}$/;
const num = (s: string) => (s === '' || Number.isNaN(Number(s)) ? 0 : Number(s));

type Dlg = { t: 'settings' } | { t: 'scenario'; id?: string };

/**
 * Settings > Screens > Demand intake and scoring (PMO-02, migration 9612): the scoring criteria and weights,
 * the funding ceiling, and the funding scenarios. The PMO type is shown read-only, read live from the PMO type
 * settings (PMO-13) where it is switched; it gates nothing: every feature and every setting stays available
 * under every type. Every save has a reason and an audit row.
 */
export function PmoDemandSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const q = usePmoDemandSettings();
  const scenarios = usePmoFundingScenarios();
  const save = useSavePmoDemandSettings();
  const saveScenario = useSavePmoFundingScenario();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [allocId, setAllocId] = useState('');
  const alloc = usePmoFundingScenario(allocId, !!allocId);
  const [type, setType] = useState<PmoType>('controlling');
  const [criteria, setCriteria] = useState<PmoScoringCriterion[]>([]);
  const criterionIds = useRowIds(criteria.length);
  const [ceiling, setCeiling] = useState('');
  const [scName, setScName] = useState('');
  const [scLevel, setScLevel] = useState('');
  const [scNote, setScNote] = useState('');
  const [scActive, setScActive] = useState(true);
  if (!q.data) return <QueryFallback queries={[q]} testid="pmodem-loading" />;
  const cur: PmoDemandSettings = q.data;
  const isAdmin = me.data?.is_system_admin === true;
  const total = criteria.reduce((n, c) => n + c.weight, 0);
  const criteriaOk = criteria.length >= 1 && criteria.length <= 12 && total === 100
    && criteria.every((c) => CODE.test(c.code.trim()) && c.label_en.trim() && c.weight >= 1 && c.weight <= 100)
    && new Set(criteria.map((c) => c.code.trim())).size === criteria.length;
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const openSettings = () => {
    setType(cur.pmo_type);
    setCriteria(cur.scoring_criteria.map((c) => ({ ...c })));
    setCeiling(cur.funding_ceiling === null ? '' : String(cur.funding_ceiling));
    setDlg({ t: 'settings' });
  };
  const openScenario = (id?: string) => {
    const sc = id ? scenarios.data?.find((x) => x.id === id) : undefined;
    setScName(sc?.name ?? '');
    setScLevel(sc ? String(sc.funding_level) : '');
    setScNote(sc?.note ?? '');
    setScActive(sc?.is_active ?? true);
    setDlg({ t: 'scenario', id });
  };
  const setCriterion = (i: number, p: Partial<PmoScoringCriterion>) => setCriteria(criteria.map((c, j) => (j === i ? { ...c, ...p } : c)));

  return (
    <div className="space-y-3" data-testid="page-pmodem">
      <section className="card space-y-2 p-4" data-testid="pmodem-settings">
        <h2 className="font-bold">{t('pmodem.title')}</h2>
        <p className="text-sm text-mute">{t('pmodem.note')}</p>
        <p className="text-sm" data-testid="pmodem-settings-line">
          {t(`pmodem.type_${cur.pmo_type}`)} · {t('pmodem.criteria_count', { count: cur.scoring_criteria.length })} · {cur.funding_ceiling === null ? t('pmodem.no_ceiling') : t('pmodem.ceiling_line', { amount: cur.funding_ceiling })}
        </p>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <button type="button" className="btn px-2 py-1 text-xs" data-testid="pmodem-settings-edit" onClick={openSettings}>{t('pmodem.edit_settings')}</button>}
          <Link className="btn btn-accent px-2 py-1 text-xs" to="/pmo-demands" data-testid="pmodem-demands-link">{t('pmodem.demands_link')}</Link>
        </div>
      </section>

      <section className="card space-y-2 p-4" data-testid="pmodem-scenarios">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">{t('pmodem.scenarios')}</h3>
          {isAdmin && <button type="button" className="btn px-2 py-1 text-xs" data-testid="pmodem-scenario-new" onClick={() => openScenario()}>{t('pmodem.new_scenario')}</button>}
        </div>
        <p className="text-sm text-mute">{t('pmodem.scenarios_note')}</p>
        {!scenarios.data ? <QueryFallback queries={[scenarios]} testid="pmodem-scenarios-loading" /> : scenarios.data.length === 0 ? (
          <p className="text-sm text-mute" data-testid="pmodem-scenarios-empty">{t('pmodem.scenarios_empty')}</p>
        ) : (
          <ul className="space-y-2">
            {scenarios.data.map((sc) => (
              <li key={sc.id} className="rounded border border-line p-2 text-sm" data-testid={`pmodem-sc-${sc.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{sc.name} · {sc.funding_level}</span>
                  <span className="chip">{sc.is_active ? t('pmodem.active') : t('pmodem.inactive')}</span>
                </div>
                {sc.note && <p className="text-xs text-mute">{sc.note}</p>}
                <div className="mt-1 flex flex-wrap gap-2">
                  <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodem-sc-view-${sc.id}`} onClick={() => setAllocId(sc.id)}>{t('pmodem.view_allocation')}</button>
                  {isAdmin && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmodem-sc-edit-${sc.id}`} onClick={() => openScenario(sc.id)}>{t('pmodem.edit')}</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {allocId && alloc.data && (
          <div className="rounded border border-line p-2 text-sm" data-testid="pmodem-allocation">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{alloc.data.name} · {t('pmodem.remaining', { amount: alloc.data.remaining })}</span>
              <button type="button" className="btn px-2 py-1 text-xs" onClick={() => setAllocId('')}>{t('pmodem.close')}</button>
            </div>
            <ul className="mt-1 space-y-1">
              {alloc.data.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-2 text-xs" data-testid={`pmodem-alloc-${l.id}`}>
                  <span>{l.code} · {l.title} · {l.site_name} · {l.total_score === null ? '—' : l.total_score}</span>
                  <span>{l.committed ? t('pmodem.committed') : l.included ? t('pmodem.included') : t('pmodem.excluded')} · {l.funding_amount ?? '—'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {dlg?.t === 'settings' && (
        <FormDialog open onClose={close} testid="pmodem-settings-dialog" title={t('pmodem.edit_settings')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          disabled={!criteriaOk}
          onSubmit={(reason) => save.mutate({ version: cur.version, body: { pmo_type: type, scoring_criteria: criteria.map((c) => ({ ...c, code: c.code.trim(), label_en: c.label_en.trim(), label_ar: c.label_ar?.trim() || null })), funding_ceiling: ceiling.trim() === '' ? null : num(ceiling), reason } }, { onSuccess: done })}>
          <label className="block text-sm">{t('pmodem.pmo_type')}
            <Select className="input w-full" value={type} disabled data-testid="pmodem-type">
              {TYPES.map((x) => <option key={x} value={x}>{t(`pmodem.type_${x}`)}</option>)}
            </Select>
          </label>
          <p className="text-xs text-mute">{t('pmodem.type_note')}</p>
          <label className="block text-sm">{t('pmodem.funding_ceiling')}
            <input className="input w-full" type="number" min={0} value={ceiling} placeholder={t('pmodem.no_ceiling')} onChange={(e) => setCeiling(e.target.value)} data-testid="pmodem-ceiling" />
          </label>
          <p className="text-xs text-mute">{t('pmodem.ceiling_note')}</p>
          <div className="space-y-2">
            <span className="block text-sm font-semibold">{t('pmodem.criteria')} · {t('pmodem.weights_total', { total })}</span>
            {!criteriaOk && <p role="alert" id="pmodem-weights-error" className="text-xs text-lateInk">{t('pmodem.weights_must_100')}</p>}
            {criteria.map((c, i) => (
              <div key={criterionIds.ids[i]} className="grid grid-cols-2 gap-2 rounded border border-line p-2">
                <label className="block text-sm">{t('pmodem.criterion_code')}<input className="input w-full" value={c.code} onChange={(e) => setCriterion(i, { code: e.target.value })} data-testid={`pmodem-crit-code-${i}`} /></label>
                <label className="block text-sm">{t('pmodem.weight')}<input className="input w-full" type="number" min={1} max={100} aria-invalid={!criteriaOk || undefined} aria-describedby={!criteriaOk ? 'pmodem-weights-error' : undefined} value={c.weight} onChange={(e) => setCriterion(i, { weight: num(e.target.value) })} data-testid={`pmodem-crit-weight-${i}`} /></label>
                <label className="block text-sm">{t('pmodem.label_en')}<input className="input w-full" value={c.label_en} onChange={(e) => setCriterion(i, { label_en: e.target.value })} data-testid={`pmodem-crit-en-${i}`} /></label>
                <label className="block text-sm">{t('pmodem.label_ar')}<input className="input w-full" value={c.label_ar ?? ''} onChange={(e) => setCriterion(i, { label_ar: e.target.value })} data-testid={`pmodem-crit-ar-${i}`} /></label>
                <button type="button" className="btn px-2 py-1 text-xs" disabled={criteria.length <= 1} onClick={() => { criterionIds.removeAt(i); setCriteria(criteria.filter((_, j) => j !== i)); }}>{t('pmodem.remove')}</button>
              </div>
            ))}
            <button type="button" className="btn px-2 py-1 text-xs" disabled={criteria.length >= 12} onClick={() => setCriteria([...criteria, { code: '', label_en: '', label_ar: null, weight: 10 }])}>{t('pmodem.add_criterion')}</button>
          </div>
        </FormDialog>
      )}

      {dlg?.t === 'scenario' && (
        <FormDialog open onClose={close} testid="pmodem-scenario-dialog" title={dlg.id ? t('pmodem.edit_scenario') : t('pmodem.new_scenario')} busy={saveScenario.isPending} error={saveScenario.isError ? errText(saveScenario.error, t) : null}
          disabled={!scName.trim() || num(scLevel) <= 0}
          onSubmit={(reason) => saveScenario.mutate({ version: dlg.id ? scenarios.data?.find((x) => x.id === dlg.id)?.row_version : undefined, body: { id: dlg.id ?? null, name: scName.trim(), funding_level: num(scLevel), note: scNote.trim() || null, is_active: scActive, reason } }, { onSuccess: done })}>
          <label className="block text-sm">{t('pmodem.scenario_name')}<input className="input w-full" value={scName} onChange={(e) => setScName(e.target.value)} data-testid="pmodem-sc-name" /></label>
          <label className="block text-sm">{t('pmodem.funding_level')}<input className="input w-full" type="number" min={0} value={scLevel} onChange={(e) => setScLevel(e.target.value)} data-testid="pmodem-sc-level" /></label>
          <label className="block text-sm">{t('pmodem.scenario_note')}<input className="input w-full" maxLength={1000} value={scNote} onChange={(e) => setScNote(e.target.value)} data-testid="pmodem-sc-note" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={scActive} onChange={(e) => setScActive(e.target.checked)} data-testid="pmodem-sc-active" />{t('pmodem.active')}</label>
        </FormDialog>
      )}
    </div>
  );
}
