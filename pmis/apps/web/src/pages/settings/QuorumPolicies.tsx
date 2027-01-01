import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveQuorumPolicy, type QuorumPolicy } from '@/api/advancedOps';
import { PeoplePicker } from '@/components/PeoplePicker';
import { useToast } from '@/components/Toast';
import type { UserPickerItem } from '@/api/types';

interface Form {
  id?: string; task: string; name_en: string; name_ar: string; n: string; m: string; reject: string;
  value_field: string; value_min: string; value_max: string; active: boolean; kept: string[];
}
const EMPTY: Form = { task: '', name_en: '', name_ar: '', n: '2', m: '3', reject: '1', value_field: '', value_min: '', value_max: '', active: true, kept: [] };
const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Settings > Workflow > Advanced operations > approval policies (GAP2-06, migration 9124).
 * One list and one form for the policies the live approval path reads (area workflow_task).
 */
export function QuorumPolicies({ policies, canEdit }: { policies: QuorumPolicy[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveQuorumPolicy();
  const [f, setF] = useState<Form | null>(null);
  const [people, setPeople] = useState<UserPickerItem[]>([]);
  const [bad, setBad] = useState(false);
  const open = (p?: QuorumPolicy) => {
    setBad(false); setPeople([]);
    setF(p ? {
      id: p.id, task: p.register_key ?? '', name_en: p.name_en, name_ar: p.name_ar, n: String(p.quorum_n), m: String(p.quorum_m),
      reject: String(p.reject_n), value_field: p.value_field ?? '', value_min: p.value_min == null ? '' : String(p.value_min),
      value_max: p.value_max == null ? '' : String(p.value_max), active: p.is_active, kept: p.eligible_user_ids,
    } : { ...EMPTY });
  };
  const submit = () => {
    if (!f) return;
    const n = num(f.n), m = num(f.m), r = num(f.reject);
    const ids = people.length > 0 ? people.map((u) => u.id) : f.kept;
    if (!f.name_en.trim() || !f.name_ar.trim() || n == null || m == null || r == null || n < 1 || m < n || r < 1 || ids.length === 0) { setBad(true); return; }
    setBad(false);
    save.mutate({
      id: f.id, area: 'workflow_task', register_key: f.task.trim() || null, name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
      quorum_n: n, quorum_m: m, reject_n: r, value_field: f.value_field.trim() || null,
      value_min: num(f.value_min), value_max: num(f.value_max), eligible_user_ids: ids, is_active: f.active,
    }, { onSuccess: () => { toast(t('advancedOps.quorum_saved')); setF(null); } });
  };
  const field = (k: keyof Form, label: string, testid: string, type = 'text') => (
    <label className="block text-sm">{label}
      <input className="input mt-1 w-full" type={type} data-testid={testid} value={String(f?.[k] ?? '')}
        onChange={(e) => setF((x) => (x ? { ...x, [k]: e.target.value } : x))} />
    </label>
  );
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="quorum-policies">
      <h3 className="font-semibold">{t('advancedOps.quorum_title')}</h3>
      <p className="text-sm text-mute">{t('advancedOps.quorum_note')}</p>
      {policies.length === 0 && <p className="text-sm text-mute" data-testid="quorum-none">{t('advancedOps.quorum_none')}</p>}
      <ul className="space-y-2">
        {policies.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2" data-testid={`quorum-policy-${p.id}`}>
            <span>
              <span className="font-semibold">{p.name_en}</span>{' '}
              <span className="mono text-xs text-mute">{p.register_key ?? '*'}</span>
              <span className="block text-sm text-mute">{t('advancedOps.quorum_summary', { n: p.quorum_n, m: p.quorum_m, r: p.reject_n })}</span>
            </span>
            {canEdit && <button type="button" className="btn" onClick={() => open(p)} data-testid={`quorum-edit-${p.id}`}>{t('advancedOps.quorum_edit')}</button>}
          </li>
        ))}
      </ul>
      {canEdit && !f && <button type="button" className="btn" onClick={() => open()} data-testid="quorum-new">{t('advancedOps.quorum_new')}</button>}
      {f && (
        <div className="grid gap-2 sm:grid-cols-2" data-testid="quorum-form">
          {field('task', t('advancedOps.quorum_task'), 'quorum-task')}
          {field('name_en', t('advancedOps.quorum_name_en'), 'quorum-name-en')}
          {field('name_ar', t('advancedOps.quorum_name_ar'), 'quorum-name-ar')}
          {field('n', t('advancedOps.quorum_n'), 'quorum-n', 'number')}
          {field('m', t('advancedOps.quorum_m'), 'quorum-m', 'number')}
          {field('reject', t('advancedOps.quorum_reject'), 'quorum-reject', 'number')}
          {field('value_field', t('advancedOps.quorum_value_field'), 'quorum-value-field')}
          {field('value_min', t('advancedOps.quorum_value_min'), 'quorum-value-min', 'number')}
          {field('value_max', t('advancedOps.quorum_value_max'), 'quorum-value-max', 'number')}
          <div className="sm:col-span-2">
            <div className="text-sm">{t('advancedOps.quorum_people')}</div>
            {f.kept.length > 0 && people.length === 0 && <p className="text-xs text-mute" data-testid="quorum-kept">{t('advancedOps.quorum_people_kept', { n: f.kept.length })}</p>}
            <PeoplePicker id="quorum-people" value={people} onChange={setPeople} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.active} data-testid="quorum-active" onChange={(e) => setF({ ...f, active: e.target.checked })} />
            {t('advancedOps.quorum_active')}
          </label>
          <div className="flex items-center gap-2 sm:col-span-2">
            <button type="button" className="btn" onClick={submit} disabled={save.isPending} data-testid="quorum-save">{t('advancedOps.quorum_save')}</button>
            <button type="button" className="btn" onClick={() => setF(null)}>{t('common.cancel')}</button>
            {bad && <span role="alert" className="text-sm text-lateInk" data-testid="quorum-invalid">{t('advancedOps.quorum_invalid')}</span>}
            {save.isError && <span role="alert" className="text-sm text-lateInk" data-testid="quorum-error">{t('advancedOps.save_failed')}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
