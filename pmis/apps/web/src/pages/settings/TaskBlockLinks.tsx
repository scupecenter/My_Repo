import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveTaskBlockLink, useTaskBlockLinks } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

/**
 * Settings, Alerts, Task block rules (admin only; contract 0.15.4099, migration 4099, LNK-S4). Opt-in, per register and task code: the pending records of the
 * register on the task's site then show as an extra reason in the task's "what it waits for". Nothing is locked or stopped. A rule starts switched off.
 */
export function TaskBlockLinks() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTaskBlockLinks();
  const save = useSaveTaskBlockLink();
  const [reg, setReg] = useState('');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="tbl-loading" />;
  const ar = i18n.language.startsWith('ar');
  const canAdd = reg !== '' && /^[A-Za-z0-9_.-]{1,40}$/.test(code) && reason.trim().length >= 3 && !save.isPending;
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  return (
    <section className="space-y-4" data-testid="task-block-links">
      <header>
        <h2 className="text-lg font-semibold">{t('taskBlockLinks.title')}</h2>
        <p className="text-sm text-mute">{t('taskBlockLinks.intro')}</p>
      </header>
      {q.data.rules.length === 0 ? <p className="text-sm text-mute" data-testid="tbl-empty">{t('taskBlockLinks.empty')}</p> : (
        <ul className="space-y-2" data-testid="tbl-list">
          {q.data.rules.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 rounded border border-line p-3 text-sm" data-testid={`tbl-row-${x.id}`}>
              <span className="font-semibold">{(ar ? x.register_name_ar : null) ?? x.register_name_en ?? x.register_key}</span>
              <span className="text-mute" dir="ltr">{x.task_code}{x.task_name_en ? ` (${x.task_name_en})` : ''}</span>
              <label className="ms-auto flex items-center gap-2">
                <input type="checkbox" checked={x.enabled} disabled={save.isPending} data-testid={`tbl-enabled-${x.id}`} title={t('taskBlockLinks.enabled_help')}
                  onChange={(e) => {
                    const r = window.prompt(t('taskBlockLinks.reason'));
                    if (r && r.trim().length >= 3) save.mutate({ id: x.id, body: { enabled: e.target.checked, reason: r.trim() } }, { onError: fail });
                  }} />
                {t('taskBlockLinks.enabled')}
              </label>
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap items-end gap-3 rounded border border-line p-3 text-sm" data-testid="tbl-form"
        onSubmit={(e) => { e.preventDefault(); if (canAdd) save.mutate({ id: null, body: { register_key: reg, task_code: code.trim(), enabled: false, reason: reason.trim() } }, { onSuccess: () => { setReg(''); setCode(''); setReason(''); }, onError: fail }); }}>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskBlockLinks.register')}</span>
          <select className="input" data-testid="tbl-register" value={reg} onChange={(e) => setReg(e.target.value)}>
            <option value="">{t('registers.choose')}</option>
            {q.data.registers.map((k) => <option key={k} value={k}>{k}</option>)}
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskBlockLinks.task_code')}</span>
          <input className="input w-40" dir="ltr" data-testid="tbl-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskBlockLinks.reason')}</span>
          <input className="input w-64" data-testid="tbl-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit" className="btn btn-accent" disabled={!canAdd} data-testid="tbl-add">{t('taskBlockLinks.add')}</button>
        <p className="w-full text-xs text-mute">{t('taskBlockLinks.add_help')}</p>
      </form>
    </section>
  );
}
