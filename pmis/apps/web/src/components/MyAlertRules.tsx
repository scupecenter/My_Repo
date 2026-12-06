import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type MyAlertRule, useMyAlertRules, useSaveMyAlertRule } from '@/api/notificationPersonal';
import { useRegisterDefs } from '@/api/registers';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

const STATES = ['entry', 'in_review', 'in_approval'] as const;

/**
 * Profile > Notifications > My rules (N-091, contract 0.15.838): a person builds their own idle-record rules. A rule watches the records I created or that
 * are pinned to me, in the states I choose, idle for at least N days, optionally in one register; the daily job sends one bell notice per record per day.
 * A rule is switched off, never deleted. The administrator's personal-notification switch turns the builder off.
 */
export function MyAlertRules() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMyAlertRules();
  const defs = useRegisterDefs();
  const save = useSaveMyAlertRule();
  const [d, setD] = useState<{ label: string; register_key: string; states: string[]; days: string }>({ label: '', register_key: '', states: ['entry'], days: '7' });
  if (!q.data) return null;
  const days = /^\d{1,3}$/.test(d.days) ? Number(d.days) : 0;
  const bad = days < 1 || days > 365 || d.states.length === 0;
  const regName = (k: string | null) => {
    if (!k) return t('myrules.all_registers');
    const r = defs.data?.find((x) => x.register_key === k);
    return (i18n.language.startsWith('ar') && r?.name_ar) || r?.name_en || k;
  };
  const toggleState = (s: string) => setD({ ...d, states: d.states.includes(s) ? d.states.filter((x) => x !== s) : [...d.states, s] });
  const add = () => save.mutate({ body: { label: d.label.trim() || null, register_key: d.register_key || null, states: d.states, days } },
    { onSuccess: () => { toast(t('profile.saved')); setD({ ...d, label: '' }); } });
  const flip = (r: MyAlertRule) => save.mutate({ id: r.id, version: r.version, body: { label: r.label, register_key: r.register_key, states: r.states, days: r.days, enabled: !r.enabled } });
  return (
    <div data-testid="my-rules" className="space-y-2">
      <h3 className="text-sm font-semibold">{t('myrules.title')}</h3>
      <p className="text-xs text-mute">{t('myrules.note')}</p>
      {!q.data.allowed && <p className="text-sm text-mute" data-testid="my-rules-off">{t('myrules.off')}</p>}
      {q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="my-rules-none">{t('myrules.none')}</p> : (
        <ul className="space-y-1 text-sm">
          {q.data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-2" data-testid={`my-rule-${r.id}`}>
              <label className="flex items-center gap-1"><input type="checkbox" data-testid={`my-rule-on-${r.id}`} checked={r.enabled} disabled={!q.data.allowed || save.isPending} onChange={() => flip(r)} />{r.label ?? regName(r.register_key)}</label>
              <span className="text-xs text-mute">{regName(r.register_key)} · {r.states.map((s) => t(`myrules.state_${s}`)).join(', ')} · {t('myrules.days_n', { count: r.days })}</span>
            </li>))}
        </ul>)}
      {q.data.allowed && q.data.items.length < q.data.max_rules && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-dashed border-line p-2 text-sm" data-testid="my-rule-form">
          <label>{t('myrules.label')}<input className="input mt-1 block" maxLength={80} data-testid="my-rule-label" value={d.label} onChange={(e) => setD({ ...d, label: e.target.value })} /></label>
          <label>{t('myrules.register')}
            <select className="input mt-1 block" data-testid="my-rule-register" value={d.register_key} onChange={(e) => setD({ ...d, register_key: e.target.value })}>
              <option value="">{t('myrules.all_registers')}</option>
              {(defs.data ?? []).map((r) => <option key={r.register_key} value={r.register_key}>{regName(r.register_key)}</option>)}
            </select>
          </label>
          <fieldset className="flex gap-2"><legend className="text-xs">{t('myrules.states')}</legend>
            {STATES.map((s) => <label key={s} className="flex items-center gap-1"><input type="checkbox" data-testid={`my-rule-state-${s}`} checked={d.states.includes(s)} onChange={() => toggleState(s)} />{t(`myrules.state_${s}`)}</label>)}
          </fieldset>
          <label>{t('myrules.days')}<input inputMode="numeric" className="input mt-1 block w-24" data-testid="my-rule-days" value={d.days} aria-invalid={days < 1 || days > 365} onChange={(e) => setD({ ...d, days: e.target.value })} /></label>
          <button type="button" className="btn btn-accent" data-testid="my-rule-add" disabled={bad || save.isPending} onClick={add}>{t('myrules.add')}</button>
          {save.isError && <span className="text-late" role="alert">{errText(save.error, t)}</span>}
        </div>)}
    </div>
  );
}
