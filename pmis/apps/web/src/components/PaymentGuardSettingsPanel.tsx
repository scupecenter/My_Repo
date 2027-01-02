import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useApprovePaymentGuardException, usePaymentGuardExceptions, usePaymentGuardRestorePreview,
  usePaymentGuardSettings, useRequestPaymentGuardException, useRestorePaymentGuardDefaults,
  useRevokePaymentGuardException, useSavePaymentGuardSettings,
  type PaymentGuardSettings,
} from '@/api/paymentGuard';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { fieldAria, fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { FieldErr } from '../pages/settings/Calendar';

const BOOLS = [
  'block_payment', 'require_order_or_contract', 'require_receipt',
  'require_currency_match', 'payment_milestones', 'exception_enabled', 'deduct_advance',
] as const;
const NUMS = [
  ['tolerance_amount', 0, 1_000_000, 'any'],
  ['tolerance_pct', 0, 100, 'any'],
  ['rounding_minor_units', 0, 1000, '1'],
  ['retention_pct', 0, 100, 'any'],
  ['exception_required_approvals', 2, 5, '1'],
  ['exception_reason_min_length', 3, 500, '1'],
  ['exception_expiry_days', 1, 90, '1'],
] as const;

/**
 * SEC-VIDEO14-P4: the dedicated payment-guard Settings panel. Every control is
 * typed and visible (no manual JSON); the one source of truth is the
 * finance.payment_guard registry key, saved with If-Match, a reason and an
 * audit row, guarded against unsaved loss. Restore previews the diff against
 * the secure shipped defaults before it writes. Dual-approval exceptions are
 * requested, approved (qualified approvers only, never the requester or the
 * invoice creator) and revoked here with recorded reasons.
 */
export function PaymentGuardSettingsPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePaymentGuardSettings();
  const save = useSavePaymentGuardSettings();
  const restore = useRestorePaymentGuardDefaults();
  const exceptions = usePaymentGuardExceptions();
  const approve = useApprovePaymentGuardException();
  const revoke = useRevokePaymentGuardException();
  const request = useRequestPaymentGuardException();
  const [f, setF] = useState<PaymentGuardSettings | null>(null);
  const [dialog, setDialog] = useState<'save' | 'restore' | 'request' | null>(null);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [req, setReq] = useState({ invoice_entity_id: '', amount: 0, currency: 'LYD' });
  const preview = usePaymentGuardRestorePreview(dialog === 'restore');
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pg-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const base = q.data.settings;
  const v = f ?? base;
  const can = q.data.can_edit;
  const set = (patch: Partial<PaymentGuardSettings>) => setF({ ...v, ...patch });
  const invalid = !/^[A-Z]{3}$/.test(v.default_currency)
    || NUMS.some(([k, lo, hi]) => !(v[k] >= lo && v[k] <= hi));
  const reqInvalid = !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.invoice_entity_id)
    || !(req.amount > 0) || !/^[A-Z]{3}$/.test(req.currency);
  const diffKeys = (Object.keys(q.data.defaults) as (keyof PaymentGuardSettings)[])
    .filter((k) => JSON.stringify(base[k]) !== JSON.stringify(q.data.defaults[k]));
  return (
    <section className="card space-y-3 p-4" data-testid="pg-settings">
      <div>
        <h2 className="font-bold">{t('pgd.title')}</h2>
        <p className="text-sm text-mute">{t('pgd.note')}</p>
      </div>
      {BOOLS.map((k) => (
        <SwitchRow key={k} label={t(`pgd.${k}`)} hint={t(`pgd.${k}_hint`)}
          checked={v[k]} def={q.data.defaults[k]} disabled={!can}
          testid={`pg-${k.replaceAll('_', '-')}`}
          onChange={(on) => set({ [k]: on })} />
      ))}
      {NUMS.map(([k, lo, hi, step]) => (
        <div key={k}>
          <label className="flex items-center gap-2 text-sm">
            <span className="min-w-52">{t(`pgd.${k}`)}</span>
            <input type="number" min={lo} max={hi} step={step} disabled={!can}
              data-testid={`pg-${k.replaceAll('_', '-')}`} className="input w-28"
              value={v[k]} onChange={(e) => set({ [k]: Number(e.target.value) })}
              {...fieldAria(errs, `/${k}`)} />
          </label>
          <p className="text-xs text-mute">{t(`pgd.${k}_hint`)}</p>
          <FieldErr errs={errs} path={`/${k}`} />
        </div>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <span className="min-w-52">{t('pgd.default_currency')}</span>
        <input type="text" maxLength={3} disabled={!can} data-testid="pg-default-currency"
          className="input w-28 uppercase" value={v.default_currency}
          onChange={(e) => set({ default_currency: e.target.value.toUpperCase() })}
          {...fieldAria(errs, '/default_currency')} />
      </label>
      <FieldErr errs={errs} path="/default_currency" />
      <label className="flex items-center gap-2 text-sm">
        <span className="min-w-52">{t('pgd.exception_approver_module')}</span>
        <select disabled={!can} data-testid="pg-approver-module" className="input w-52"
          value={v.exception_approver_module}
          onChange={(e) => set({ exception_approver_module: e.target.value })}>
          <option value="admin.settings">{t('pgd.approver_admin_settings')}</option>
          <option value="settings">{t('pgd.approver_settings')}</option>
        </select>
      </label>
      {can ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-accent" data-testid="pg-save"
            disabled={!f || invalid} onClick={() => setDialog('save')}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pg-discard"
            disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
          <button type="button" className="btn" data-testid="pg-restore"
            onClick={() => setDialog('restore')}>{t('pgd.restore_defaults')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pg-read-only">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate(
          { settings: v, reason, version: q.data.version },
          { onSuccess: () => { setF(null); res(true); }, onError: () => res(false) }))} />
      <div className="space-y-2" data-testid="pg-exceptions">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold">{t('pgd.exceptions_title')}</h3>
          <button type="button" className="btn" data-testid="pg-request-open"
            onClick={() => setDialog('request')}>{t('pgd.request_exception')}</button>
        </div>
        {(exceptions.data?.items ?? []).length === 0
          ? <p className="text-sm text-mute">{t('pgd.exceptions_empty')}</p>
          : exceptions.data?.items.map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`pg-exception-${e.id}`}>
              <span>{e.max_amount} {e.currency}</span>
              <span className="text-mute">{t(`pgd.status_${e.status}`)}</span>
              <span className="text-mute">{e.approvals}/{e.required_approvals}</span>
              <span className="min-w-0 flex-1 truncate" title={e.reason}>{e.reason}</span>
              {e.status === 'pending' && e.can_approve && (
                <button type="button" className="btn" data-testid={`pg-approve-${e.id}`}
                  onClick={() => setApproveId(e.id)}>{t('pgd.approve')}</button>
              )}
              {(e.status === 'pending' || e.status === 'approved') && (
                <button type="button" className="btn" data-testid={`pg-revoke-${e.id}`}
                  onClick={() => setRevokeId(e.id)}>{t('pgd.revoke')}</button>
              )}
            </div>
          ))}
      </div>
      {dialog === 'save' && (
        <FormDialog open onClose={() => setDialog(null)} testid="pg-save-dialog"
          title={t('pgd.title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ settings: v, reason, version: q.data.version },
            { onSuccess: () => { toast(t('settings.audited')); setDialog(null); setF(null); } })} />
      )}
      {dialog === 'restore' && (
        <FormDialog open onClose={() => setDialog(null)} testid="pg-restore-dialog"
          title={t('pgd.restore_defaults')} busy={restore.isPending}
          error={restore.isError ? errText(restore.error, t) : null}
          onSubmit={(reason) => restore.mutate({ reason, version: q.data.version },
            { onSuccess: () => { toast(t('settings.audited')); setDialog(null); setF(null); } })}>
          <div data-testid="pg-restore-diff" className="space-y-1 text-sm">
            <p className="text-mute">{t('pgd.restore_diff_note')}</p>
            {preview.isError
              ? <p role="alert">{errText(preview.error, t)}</p>
              : diffKeys.length === 0
                ? <p>{t('pgd.restore_no_diff')}</p>
                : diffKeys.map((k) => (
                  <p key={k}>
                    <span className="font-medium">{t(`pgd.${k}`)}</span>
                    {`: ${String(base[k])} → ${String(q.data.defaults[k])}`}
                  </p>
                ))}
          </div>
        </FormDialog>
      )}
      {dialog === 'request' && (
        <FormDialog open onClose={() => setDialog(null)} testid="pg-request-dialog"
          title={t('pgd.request_exception')} busy={request.isPending}
          error={request.isError ? errText(request.error, t) : null}
          onSubmit={(reason) => {
            if (reqInvalid) return;
            request.mutate({ ...req, reason },
              { onSuccess: () => { toast(t('settings.audited')); setDialog(null); } });
          }}>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm">
              <span className="min-w-52">{t('pgd.invoice_entity_id')}</span>
              <input type="text" data-testid="pg-request-invoice" className="input w-72"
                value={req.invoice_entity_id}
                onChange={(e) => setReq({ ...req, invoice_entity_id: e.target.value.trim() })} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="min-w-52">{t('pgd.exception_amount')}</span>
              <input type="number" min={0} step="any" data-testid="pg-request-amount" className="input w-28"
                value={req.amount}
                onChange={(e) => setReq({ ...req, amount: Number(e.target.value) })} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="min-w-52">{t('pgd.exception_currency')}</span>
              <input type="text" maxLength={3} data-testid="pg-request-currency"
                className="input w-28 uppercase" value={req.currency}
                onChange={(e) => setReq({ ...req, currency: e.target.value.toUpperCase() })} />
            </label>
            {reqInvalid && <p className="text-sm text-mute">{t('pgd.request_invalid')}</p>}
          </div>
        </FormDialog>
      )}
      {approveId && (
        <FormDialog open onClose={() => setApproveId(null)} testid="pg-approve-dialog"
          title={t('pgd.approve')} busy={approve.isPending}
          error={approve.isError ? errText(approve.error, t) : null}
          onSubmit={(reason) => approve.mutate({ id: approveId, reason },
            { onSuccess: () => { toast(t('settings.audited')); setApproveId(null); } })} />
      )}
      {revokeId && (
        <FormDialog open onClose={() => setRevokeId(null)} testid="pg-revoke-dialog"
          title={t('pgd.revoke')} busy={revoke.isPending}
          error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ id: revokeId, reason },
            { onSuccess: () => { toast(t('settings.audited')); setRevokeId(null); } })} />
      )}
    </section>
  );
}
