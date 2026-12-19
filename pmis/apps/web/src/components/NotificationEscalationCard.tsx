import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationEscalation, useSetNotificationEscalation, type EscalationStep, type NotificationEscalation } from '@/api/notificationPersonal';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings > Alerts: notify-only escalation of unread notices (contract 0.15.1010, setting notifications.escalation). Empty means off. Audited, reason required.
 * It only writes in-app notices to people whose role covers the record; it never changes a record.
 */
const KINDS = ['approval_due', 'task_assigned', 'task_returned', 'task_rejected', 'mention'] as const;

export function NotificationEscalationCard() {
  const q = useNotificationEscalation();
  if (!q.data) return <QueryFallback queries={[q]} testid="esc-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

interface Row { kind: string; hours: string; target: 'manager' | 'role'; role: string; steps: string; channels: string[]; method: 'in_app_only' | 'in_app_and_channels'; respect: boolean; action: 'defer' | 'in_app_only' }
const toRow = (x: EscalationStep): Row => ({ kind: x.kind, hours: String(x.after_hours), target: x.to_role ? 'role' : 'manager', role: x.to_role ?? '', steps: String(x.max_steps ?? 1), channels: x.channels ?? ['in_app'], method: x.method ?? 'in_app_only', respect: x.respect_quiet_hours ?? false, action: x.quiet_hours_action ?? 'defer' });

function Card({ s }: { s: NotificationEscalation }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationEscalation();
  const [rows, setRows] = useState<Row[]>(s.steps.map(toRow));
  const [open, setOpen] = useState(false);
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const hoursOk = (r: Row) => /^\d{1,3}$/.test(r.hours) && Number(r.hours) >= 1 && Number(r.hours) <= 720;
  const stepsOk = (r: Row) => r.target === 'role' || (/^[1-5]$/.test(r.steps));
  const bad = rows.some((r) => !hoursOk(r) || !stepsOk(r) || (r.target === 'role' && r.role.trim() === ''));
  const extra = (r: Row) => ({ channels: r.channels, method: r.method, respect_quiet_hours: r.respect, quiet_hours_action: r.action });
  const body: EscalationStep[] = rows.map((r) => (r.target === 'role'
    ? { kind: r.kind, after_hours: Number(r.hours), to_role: r.role.trim(), max_steps: 1, ...extra(r) }
    : { kind: r.kind, after_hours: Number(r.hours), to_manager: true, max_steps: Number(r.steps), ...extra(r) }));
  const dirty = JSON.stringify(body) !== JSON.stringify(s.steps.map((x) => toRow(x)).map((r) => (r.target === 'role'
    ? { kind: r.kind, after_hours: Number(r.hours), to_role: r.role.trim(), max_steps: 1, ...extra(r) }
    : { kind: r.kind, after_hours: Number(r.hours), to_manager: true, max_steps: Number(r.steps), ...extra(r) })));
  return (
    <section className="card space-y-3 p-4" data-testid="np-escalation">
      <h2 className="font-bold">{t('npp.esc_title')}</h2>
      <p className="text-sm text-mute">{t('npp.esc_note')}</p>
      {rows.length === 0 && <p className="text-sm text-mute" data-testid="esc-empty">{t('npp.esc_empty')}</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-end gap-3" data-testid={`esc-row-${i}`}>
          <label className="text-sm">{t('npp.esc_kind')}
            <select className="input mt-1 block" data-testid={`esc-kind-${i}`} value={r.kind} onChange={(e) => set(i, { kind: e.target.value })}>
              {KINDS.map((k) => <option key={k} value={k}>{t(`npp.k_${k}`)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('npp.esc_hours')}<PlainInput type="text" code="field" value={r.hours} onChange={(nv) => set(i, { hours: nv })} extra={{ inputMode: "numeric", className: "input mt-1 block w-24", testid: `esc-hours-${i}`, 'aria-invalid': !hoursOk(r) }} /></label>
          <label className="text-sm">{t('npp.esc_to')}
            <select className="input mt-1 block" data-testid={`esc-to-${i}`} value={r.target} onChange={(e) => set(i, { target: e.target.value as Row['target'] })}>
              <option value="manager">{t('npp.esc_manager')}</option>
              <option value="role">{t('npp.esc_role')}</option>
            </select>
          </label>
          {r.target === 'role'
            ? <label className="text-sm">{t('npp.esc_role_name')}<input className="input mt-1 block w-40" data-testid={`esc-role-${i}`} value={r.role} onChange={(e) => set(i, { role: e.target.value })} /></label>
            : <label className="text-sm">{t('npp.esc_steps')}<input inputMode="numeric" className="input mt-1 block w-20" data-testid={`esc-steps-${i}`} value={r.steps} onChange={(e) => set(i, { steps: e.target.value })} aria-invalid={!stepsOk(r)} /></label>}
          <label className="text-sm">{t('npp.esc_method')}
            <select className="input mt-1 block" data-testid={`esc-method-${i}`} value={r.method} onChange={(e) => set(i, { method: e.target.value as Row['method'] })}>
              <option value="in_app_only">{t('npp.esc_method_in_app')}</option>
              <option value="in_app_and_channels">{t('npp.esc_method_channels')}</option>
            </select>
          </label>
          <fieldset className="space-y-1" data-testid={`esc-channels-${i}`}>
            <legend className="text-sm">{t('npp.esc_channels')}</legend>
            {(['sms', 'whatsapp', 'telegram', 'web_push'] as const).map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid={`esc-channel-${i}-${c}`} checked={r.channels.includes(c)}
                  onChange={(e) => set(i, { channels: e.target.checked ? [...new Set(['in_app', ...r.channels, c])] : r.channels.filter((x) => x !== c) })} />
                {t(`np.ch_${c}`)}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`esc-respect-quiet-${i}`} checked={r.respect} onChange={(e) => set(i, { respect: e.target.checked })} />
            {t('npp.esc_respect_quiet')}
          </label>
          <label className="text-sm">{t('npp.esc_quiet_action')}
            <select className="input mt-1 block" data-testid={`esc-quiet-action-${i}`} value={r.action} disabled={!r.respect} onChange={(e) => set(i, { action: e.target.value as Row['action'] })}>
              <option value="defer">{t('npp.esc_quiet_defer')}</option>
              <option value="in_app_only">{t('npp.esc_quiet_in_app')}</option>
            </select>
          </label>
            ? <label className="text-sm">{t('npp.esc_role_name')}<PlainInput type="text" code="field" value={r.role} onChange={(nv) => set(i, { role: nv })} extra={{ className: "input mt-1 block w-40", testid: `esc-role-${i}` }} /></label>
            : <label className="text-sm">{t('npp.esc_steps')}<PlainInput type="text" code="field" value={r.steps} onChange={(nv) => set(i, { steps: nv })} extra={{ inputMode: "numeric", className: "input mt-1 block w-20", testid: `esc-steps-${i}`, 'aria-invalid': !stepsOk(r) }} /></label>}
          <button type="button" className="btn" data-testid={`esc-remove-${i}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('npp.esc_remove')}</button>
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" className="btn" data-testid="esc-add" disabled={rows.length >= 20} onClick={() => setRows([...rows, { kind: 'approval_due', hours: '24', target: 'manager', role: '', steps: '1', channels: ['in_app'], method: 'in_app_only', respect: false, action: 'defer' }])}>{t('npp.esc_add')}</button>
        <button type="button" className="btn btn-accent" data-testid="esc-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="esc-dialog" title={t('npp.esc_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { steps: body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
