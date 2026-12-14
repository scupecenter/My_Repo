import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useLegalHold, useRetention, useSetLegalHold, useSetRetention } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { isReduction, RETENTION_MIN, retentionErrors } from '@/lib/policy';
import { FieldErr } from './Calendar';
import { QueryFallback } from '@/components/States';

export function Retention() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRetention(), set = useSetRetention();
  const hold = useLegalHold(), setHold = useSetLegalHold();
  const [holdF, setHoldF] = useState<{ matter: string; scope: string[]; until: string; notify: boolean } | null>(null);
  const [holdMode, setHoldMode] = useState<'enable' | 'save' | 'release' | null>(null);
  const [f, setF] = useState<{ sys: string; sec: string; aud: string; mon: string } | null>(null);
  const [open, setOpen] = useState(false);
  const cur = q.data;
  if (!cur) return <QueryFallback queries={[q]} testid="ret-loading" />;
  const v = f ?? { sys: String(cur.system_log_days), sec: String(cur.security_log_days), aud: String(cur.audit_log_days), mon: String(cur.audit_log_months ?? 12) };
  const next = { system_log_days: Number(v.sys), security_log_days: Number(v.sec), audit_log_days: Number(v.aud), audit_log_months: Number(v.mon) };
  const errs = { ...fieldErrors(set.error), ...retentionErrors(next) };
  const reduce = isReduction({ ...cur, audit_log_months: cur.audit_log_months ?? 12 }, next);
  return (
    <section className="card space-y-3 p-4" data-testid="page-retention">
      <h2 className="font-bold">{t('ret.title')}</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-sm font-semibold">{t('ret.system')}<input type="number" className="input mt-1 font-normal" data-testid="ret-system" value={v.sys} onChange={(e) => setF({ ...v, sys: e.target.value })} />
          <span className="text-xs font-normal text-mute" data-testid="ret-system-min">{t('ret.minimum', { min: RETENTION_MIN.system_log_days })}</span><FieldErr errs={errs} path="/system_log_days" /></label>
        <label className="text-sm font-semibold">{t('ret.security')}<input type="number" className="input mt-1 font-normal" data-testid="ret-security" value={v.sec} onChange={(e) => setF({ ...v, sec: e.target.value })} />
          <span className="text-xs font-normal text-mute" data-testid="ret-security-min">{t('ret.minimum', { min: RETENTION_MIN.security_log_days })}</span><FieldErr errs={errs} path="/security_log_days" /></label>
        <label className="text-sm font-semibold">{t('ret.audit')}<input type="number" className="input mt-1 font-normal" data-testid="ret-audit" value={v.aud} onChange={(e) => setF({ ...v, aud: e.target.value })} />
          <span className="text-xs font-normal text-mute" data-testid="ret-audit-min">{t('ret.minimum', { min: RETENTION_MIN.audit_log_days })}</span><FieldErr errs={errs} path="/audit_log_days" /><span className="text-xs font-normal text-mute">{t('ret.audit_note')}</span></label>
        <label className="text-sm font-semibold">{t('ret.audit_months')}<input type="number" className="input mt-1 font-normal" data-testid="ret-audit-months" value={v.mon} onChange={(e) => setF({ ...v, mon: e.target.value })} />
          <span className="text-xs font-normal text-mute">{t('ret.audit_months_note', { min: RETENTION_MIN.audit_log_months })}</span><FieldErr errs={errs} path="/audit_log_months" /></label>
      </div>
      {reduce && <div role="alert" className="flex gap-2 rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid="ret-warning"><AlertTriangle size={16} />{t('ret.warning')}</div>}
      <button className="btn btn-accent" data-testid="ret-save" data-sui-save="" disabled={Object.keys(retentionErrors(next)).length > 0 || !f} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!f && Object.keys(retentionErrors(next)).length === 0} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, body: { reason, ...next } }, { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ret-dialog" title={t('ret.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, body: { reason, ...next } }, { onSuccess: () => { toast(t(reduce ? 'ret.saved_reduced' : 'settings.audited')); setOpen(false); setF(null); } })}>
          {reduce && <p className="rounded-md bg-card2 p-2 text-sm text-mute">{t('ret.warning')}</p>}
        </FormDialog>
      )}
      {hold.data && (() => {
        const hv = holdF ?? { matter: hold.data.matter, scope: hold.data.scope, until: hold.data.hold_until?.slice(0, 16) ?? '', notify: hold.data.notify_on_release };
        const toggleScope = (x: string) => setHoldF({ ...hv, scope: hv.scope.includes(x) ? hv.scope.filter((y) => y !== x) : [...hv.scope, x] });
        return (
        <div className="space-y-2 border-t border-line pt-3" data-testid="legal-hold">
          <h3 className="font-bold">{t('ret.legal_hold')}</h3>
          <p className="text-sm text-mute">{hold.data.active ? t('ret.legal_hold_active', { matter: hold.data.matter }) : t('ret.legal_hold_off')}</p>
          <label className="block text-sm font-semibold">{t('ret.legal_hold_matter')}<input className="input mt-1 font-normal" data-testid="legal-hold-matter" value={hv.matter} onChange={(e) => setHoldF({ ...hv, matter: e.target.value })} /></label>
          <div className="flex flex-wrap gap-3 text-sm">
            <span className="font-semibold">{t('ret.legal_hold_scope')}</span>
            {['audit_log', 'security_log', 'system_log'].map((x) => (
              <label key={x} className="flex items-center gap-1"><input type="checkbox" data-testid={`legal-hold-scope-${x}`} checked={hv.scope.includes(x)} onChange={() => toggleScope(x)} />{t(`ret.legal_hold_scope_${x}`)}</label>
            ))}
          </div>
          <label className="block text-sm font-semibold">{t('ret.legal_hold_until')}<input type="datetime-local" className="input mt-1 font-normal" data-testid="legal-hold-until" value={hv.until} onChange={(e) => setHoldF({ ...hv, until: e.target.value })} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="legal-hold-notify" checked={hv.notify} onChange={(e) => setHoldF({ ...hv, notify: e.target.checked })} />{t('ret.legal_hold_notify')}</label>
          <div className="flex gap-2">
            {!hold.data.enabled && <button className="btn" data-testid="legal-hold-enable" disabled={hv.matter.trim().length < 3 || hv.scope.length === 0} onClick={() => setHoldMode('enable')}>{t('ret.legal_hold_enable')}</button>}
            {hold.data.enabled && <button className="btn" data-testid="legal-hold-save" disabled={hv.matter.trim().length < 3 || hv.scope.length === 0} onClick={() => setHoldMode('save')}>{t('ret.legal_hold_save')}</button>}
            {hold.data.enabled && <button className="btn" data-testid="legal-hold-release" onClick={() => setHoldMode('release')}>{t('ret.legal_hold_release')}</button>}
          </div>
          {holdMode && (
            <FormDialog open onClose={() => setHoldMode(null)} testid="legal-hold-dialog" title={t('ret.legal_hold')} busy={setHold.isPending} error={setHold.isError ? errText(setHold.error, t) : null}
              onSubmit={(reason) => setHold.mutate({ version: hold.data!.version, body: { enabled: holdMode !== 'release', scope: hv.scope as never, matter: hv.matter.trim(), hold_until: hv.until ? new Date(hv.until).toISOString() : null, notify_on_release: hv.notify, reason } }, { onSuccess: () => { toast(t('settings.audited')); setHoldMode(null); setHoldF(null); } })} />
          )}
        </div>
        );
      })()}
    </section>
  );
}
