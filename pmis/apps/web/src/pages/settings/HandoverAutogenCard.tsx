import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetHandoverAutogen, useHandoverAutogen } from '@/api/handover';
import { useFormTemplates } from '@/api/library';
import type { HandoverAutogenRule } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const STREAMS = ['CW', 'TE'] as const;

/** Handover package auto-generation: the switch (off by default) and one rule per approved form template. Audited, with a reason. */
export function HandoverAutogenCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHandoverAutogen(), set = useSetHandoverAutogen();
  const tpls = useFormTemplates();
  const [on, setOn] = useState<boolean | null>(null);
  const [rules, setRules] = useState<HandoverAutogenRule[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="handover-loading" />;
  const cur = q.data;
  const curRules: HandoverAutogenRule[] = cur.rules.map((r) => ({ template_code: r.template_code, on: r.on, streams: r.streams, ...(r.kinds ? { kinds: r.kinds } : {}) }));
  const enabled = on ?? cur.enabled;
  const list = rules ?? curRules;
  const dirty = enabled !== cur.enabled || JSON.stringify(list) !== JSON.stringify(curRules);
  const codes = [...new Set((tpls.data ?? []).filter((x) => x.status === 'approved').map((x) => x.code))].filter((c) => !list.some((r) => r.template_code === c));
  const upd = (i: number, patch: Partial<HandoverAutogenRule>) => setRules(list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const state = (code: string) => cur.rules.find((r) => r.template_code === code);
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-handover-settings">
      <h2 className="font-bold">{t('handover.title')}</h2>
      <p className="text-sm text-mute">{t('handover.note')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="handover-enabled" checked={enabled} disabled={!cur.can_edit} onChange={(e) => setOn(e.target.checked)} />
        {t('handover.enabled')}
      </label>
      {cur.since && <p className="text-xs text-mute" data-testid="handover-since">{t('handover.since', { date: cur.since.slice(0, 10) })}</p>}
      <ul className="space-y-2" data-testid="handover-rules">
        {list.map((r, i) => {
          const st = state(r.template_code);
          return (
            <li key={r.template_code} className="rounded border border-line p-3" data-testid={`handover-rule-${r.template_code}`}>
              <div className="flex flex-wrap items-center gap-3">
                <strong>{r.template_code}</strong>
                <select className="input min-h-11" aria-label={t('handover.on')} data-testid={`handover-on-${r.template_code}`} value={r.on} disabled={!cur.can_edit} onChange={(e) => upd(i, { on: e.target.value as HandoverAutogenRule['on'] })}>
                  <option value="task_close">{t('handover.on_task_close')}</option>
                  <option value="movement_posted">{t('handover.on_movement_posted')}</option>
                </select>
                {STREAMS.map((s) => (
                  <label key={s} className="flex items-center gap-1 text-sm">
                    <input type="checkbox" data-testid={`handover-stream-${r.template_code}-${s}`} checked={r.streams.includes(s)} disabled={!cur.can_edit}
                      onChange={(e) => upd(i, { streams: STREAMS.filter((x) => (x === s ? e.target.checked : r.streams.includes(x))) })} />
                    {s === 'TE' ? 'TE (TI)' : s}
                  </label>
                ))}
                {cur.can_edit && <button className="btn min-h-11" aria-label={t('common.remove')} data-testid={`handover-remove-${r.template_code}`} onClick={() => setRules(list.filter((_, k) => k !== i))}><Trash2 size={14} /></button>}
              </div>
              {st && <p className="mt-1 text-xs text-mute" data-testid={`handover-state-${r.template_code}`}>{t(`handover.tpl_${st.template_status}`)} · {t('handover.pending', { n: st.pending })} · {t('handover.generated', { n: st.generated })}</p>}
            </li>
          );
        })}
        {list.length === 0 && <li className="text-sm text-mute" data-testid="handover-empty">{t('handover.empty')}</li>}
      </ul>
      {cur.can_edit && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="input min-h-11" aria-label={t('handover.add')} data-testid="handover-add" value="" onChange={(e) => { if (e.target.value) setRules([...list, { template_code: e.target.value, on: 'task_close', streams: ['CW', 'TE'] }]); }}>
            <option value="">{t('handover.add')}</option>
            {codes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <Plus size={14} aria-hidden />
          <button className="btn btn-accent min-h-11" data-testid="handover-save" disabled={!dirty || list.some((r) => r.streams.length === 0)} onClick={() => setOpen(true)}>{t('common.save')}</button>
        </div>
      )}
      {!cur.can_edit && <p className="text-sm text-mute" data-testid="handover-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="handover-dialog" title={t('handover.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled, rules: list, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setOn(null); setRules(null); } })}>
          <p className="text-sm text-mute">{t('handover.confirm', { state: enabled ? t('handover.state_on') : t('handover.state_off') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
