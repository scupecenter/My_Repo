import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCancelPayment, useCheckout, useDisputeAction, useListDisputes, type PaymentDispute, useLanguages, useRefundPayment, useSettlementStatus, useLicenseKey, usePaymentSettings, useSaveLanguage, useSaveLicenseKey,
  useDeletePaymentSettings, useRevokePaymentSecret, useRotatePaymentSecret, useSavePayment, useSaveVoiceMeeting, useSetLanguageEnabled, useTestLanguage, useTestLicenseKey, useTestPayment, useTestVoiceMeeting, useVoiceMeetingSettings, useWipeLanguage,
} from '@/api/activation';
import { api } from '@/api/client';
import { applyLanguagePack, forgetLanguagePack, nextLanguageGeneration } from '@/i18n';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Data > Activation: payment gateway, signed-license vendor key and added languages.
 * Enter, test against the real server, enable or disable, wipe the secret or key. No
 * server-environment edit and no extra code after activation.
 */
export function ActivationSettings() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-4 p-4" data-testid="page-activation-settings">
      <div><h2 className="font-bold">{t('activation.title')}</h2>
      <p className="text-sm text-mute">{t('activation.note')}</p></div>
      <PaymentSection />
      <LicenseKeySection />
      <VoiceMeetingSection />
      <LanguageSection />
    </section>
  );
}

function PaymentSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = usePaymentSettings(); const save = useSavePayment(); const test = useTestPayment(); const checkout = useCheckout();
  const settlement = useSettlementStatus(); const refund = useRefundPayment(); const cancel = useCancelPayment();
  const [refundAmount, setRefundAmount] = useState('');
  const rotate = useRotatePaymentSecret(); const revoke = useRevokePaymentSecret();
  const deleteAll = useDeletePaymentSettings();
  const [marketplaceOn, setMarketplaceOn] = useState<boolean | null>(null);
  const listDisputes = useListDisputes(); const disputeAction = useDisputeAction();
  const [disputes, setDisputes] = useState<PaymentDispute[]>([]);
  const [disputeCursor, setDisputeCursor] = useState<string | null>(null);
  const [evidenceText, setEvidenceText] = useState('');
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState('');
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { provider: cur.provider, environment: cur.environment,
    base_url: cur.base_url, client_id: cur.client_id, secret: '',
    currency: cur.currency, test_path: cur.test_path, checkout_path: cur.checkout_path,
    webhook_secret: '', status_path: cur.status_path,
    refund_path: cur.refund_path, cancel_path: cur.cancel_path,
    settlement_timeout_minutes: String(cur.settlement_timeout_minutes),
    min_amount_minor: String(cur.min_amount_minor), max_amount_minor: String(cur.max_amount_minor),
    allowed_currencies: cur.allowed_currencies.join(', '),
    allowed_countries: cur.allowed_countries.join(', '),
    three_d_secure: cur.three_d_secure,
    marketplace_seller_id: cur.marketplace_seller_id ?? '',
    marketplace_fee_bps: String(cur.marketplace_fee_bps ?? 0) };
  const on = enabled ?? cur.enabled;
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  // Switching gateway or environment loads that slot's own saved values (never the
  // other slot's), so test and production are edited apart.
  const loadSlot = (provider: string, environment: string) => {
    const g = (cur.gateways ?? []).find((x) => x.provider === provider
      && x.environment === environment);
    setEnabled(g ? g.enabled : false);
    setForm({ provider, environment, base_url: g?.base_url ?? '', client_id: g?.client_id ?? '',
      secret: '', currency: g?.currency ?? 'USD', test_path: g?.test_path ?? '/health',
      checkout_path: g?.checkout_path ?? '/checkout', webhook_secret: '',
      status_path: g?.status_path ?? '/status', refund_path: g?.refund_path ?? '/refund',
      cancel_path: g?.cancel_path ?? '/cancel',
      settlement_timeout_minutes: String(g?.settlement_timeout_minutes ?? 1440),
      min_amount_minor: String(g?.min_amount_minor ?? 0),
      max_amount_minor: String(g?.max_amount_minor ?? 0),
      allowed_currencies: (g?.allowed_currencies ?? []).join(', '),
      allowed_countries: (g?.allowed_countries ?? []).join(', '),
      three_d_secure: g?.three_d_secure ?? 'when_supported',
      marketplace_seller_id: g?.marketplace_seller_id ?? '',
      marketplace_fee_bps: String(g?.marketplace_fee_bps ?? 0) });
    setMarketplaceOn(g ? g.marketplace_enabled : false);
  };
  const list = (v: string) => v.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
  const body = { provider: f.provider as 'stripe' | 'paypal' | 'generic',
    environment: f.environment as 'test' | 'production',
    base_url: f.base_url || undefined,
    client_id: f.client_id, secret: f.secret || undefined, currency: f.currency,
    test_path: f.test_path, checkout_path: f.checkout_path,
    webhook_secret: f.webhook_secret || undefined, status_path: f.status_path,
    refund_path: f.refund_path, cancel_path: f.cancel_path,
    settlement_timeout_minutes: Number(f.settlement_timeout_minutes) || 1440,
    min_amount_minor: Number(f.min_amount_minor) || 0,
    max_amount_minor: Number(f.max_amount_minor) || 0,
    allowed_currencies: list(f.allowed_currencies),
    allowed_countries: list(f.allowed_countries),
    three_d_secure: f.three_d_secure as 'off' | 'when_supported' | 'required',
    marketplace_enabled: marketplaceOn ?? cur.marketplace_enabled ?? false,
    marketplace_seller_id: f.marketplace_seller_id ?? '',
    marketplace_fee_bps: Number(f.marketplace_fee_bps) || 0 };
  const field = (k: string, label: string, type = 'text') => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" type={type} data-testid={`pay-${k}`} value={f[k]}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" /></label>
  );
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-payment">
      <UnsavedGuard scope="settings" dirty={form !== null || enabled !== null || reason !== ''} label={t('activation.pay_title')} />
      <div><h3 className="font-semibold">{t('activation.pay_title')}</h3>
      <p className="text-sm text-mute">{t('activation.pay_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pay-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('activation.pay_enabled')}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">{t('activation.pay_provider')}
          <select className="input mt-1 w-full" data-testid="pay-provider" value={f.provider} onChange={(e) => loadSlot(e.target.value, f.environment)}>
            <option value="stripe">Stripe</option><option value="paypal">PayPal</option>
            <option value="generic">{t('activation.pay_generic')}</option></select></label>
        <label className="block text-sm">{t('activation.pay_environment')}
          <select className="input mt-1 w-full" data-testid="pay-environment" value={f.environment}
            onChange={(e) => loadSlot(f.provider, e.target.value)}>
            <option value="test">{t('activation.pay_env_test')}</option>
            <option value="production">{t('activation.pay_env_production')}</option></select></label>
        <label className="block text-sm">{t('activation.pay_three_d_secure')}
          <select className="input mt-1 w-full" data-testid="pay-three-d-secure" value={f.three_d_secure}
            onChange={(e) => set('three_d_secure', e.target.value)}>
            <option value="when_supported">{t('activation.pay_3ds_when_supported')}</option>
            <option value="required">{t('activation.pay_3ds_required')}</option>
            <option value="off">{t('activation.pay_3ds_off')}</option></select></label>
        {field('base_url', 'activation.pay_base_url')}{field('client_id', 'activation.pay_client_id')}
        {field('secret', 'activation.pay_secret', 'password')}{field('currency', 'activation.pay_currency')}
        {field('webhook_secret', 'activation.pay_webhook_secret', 'password')}
        {f.provider === 'generic' && <>{field('test_path', 'activation.pay_test_path')}{field('checkout_path', 'activation.pay_checkout_path')}{field('status_path', 'activation.pay_status_path')}{field('refund_path', 'activation.pay_refund_path')}{field('cancel_path', 'activation.pay_cancel_path')}</>}
        {field('settlement_timeout_minutes', 'activation.pay_settlement_timeout', 'number')}
        {field('min_amount_minor', 'activation.pay_min_amount', 'number')}
        {field('max_amount_minor', 'activation.pay_max_amount', 'number')}
        {field('allowed_currencies', 'activation.pay_allowed_currencies')}
        {field('allowed_countries', 'activation.pay_allowed_countries')}
      </div>
      <div className="space-y-2 border-t border-line pt-3" data-testid="pay-marketplace">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pay-marketplace-enabled"
            checked={marketplaceOn ?? cur.marketplace_enabled ?? false}
            onChange={(e) => setMarketplaceOn(e.target.checked)} />
          {t('activation.pay_marketplace', { defaultValue: 'Marketplace split (off by default) / تقسيم السوق (مغلق افتراضيًا)' })}</label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">{t('activation.pay_marketplace_seller', { defaultValue: 'Seller account id / معرّف حساب البائع' })}
            <input className="input mt-1 w-full font-mono" dir="ltr" data-testid="pay-marketplace-seller-id"
              value={f.marketplace_seller_id ?? ''} onChange={(e) => set('marketplace_seller_id', e.target.value)} autoComplete="off" /></label>
          <label className="block text-sm">{t('activation.pay_marketplace_fee', { defaultValue: 'Platform fee (basis points) / رسم المنصة (نقاط أساس)' })}
            <input className="input mt-1 w-full font-mono" dir="ltr" type="number" min="0" max="10000"
              data-testid="pay-marketplace-fee-bps" value={f.marketplace_fee_bps ?? '0'}
              onChange={(e) => set('marketplace_fee_bps', e.target.value)} autoComplete="off" /></label>
        </div>
        {cur.tested_fingerprint && <p className="text-xs text-mute" data-testid="pay-tested-fingerprint">
          {t('activation.pay_tested_fingerprint', { defaultValue: 'Tested config fingerprint / بصمة الإعداد المختبر' })}: {cur.tested_fingerprint}</p>}
      </div>
      <p className="text-xs text-mute" data-testid="pay-no-card-storage">{t('activation.pay_no_card_storage')}</p>
      {(cur.gateways ?? []).length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="pay-gateways">
          {cur.gateways.map((g) => (
            <span key={`${g.provider}:${g.environment}`} className="chip bg-card2 text-mute"
              data-testid={`pay-gateway-${g.provider}-${g.environment}`}>
              {g.provider} · {t(g.environment === 'test'
                ? 'activation.pay_env_test' : 'activation.pay_env_production')}
              {' · '}{t(g.enabled ? 'activation.on' : 'activation.off')}
            </span>))}
        </div>)}
      {cur.has_secret && <p className="text-xs text-mute" data-testid="pay-has-secret">{t('activation.has_secret')}</p>}
      {cur.has_webhook_secret && <p className="text-xs text-mute" data-testid="pay-has-webhook-secret">{t('activation.pay_has_webhook_secret')}</p>}
      <p className="text-xs text-mute" data-testid="pay-secret-meta">
        {t('activation.pay_secret_generation')}: {cur.secret_generation}
        {cur.secret_rotated_at && <> · {t('activation.pay_secret_rotated')}: {cur.secret_rotated_at}</>}
        {cur.secret_revoked_at && <> · {t('activation.pay_secret_revoked')}: {cur.secret_revoked_at}</>}
      </p>
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="pay-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="pay-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="pay-test" disabled={test.isPending}
          onClick={() => test.mutate(body, { onSuccess: (r) => setResult(r.fingerprint ? `${r.detail} (${r.fingerprint})` : r.detail), onError: err })}>{t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="pay-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: on, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); toast(t('activation.saved')); }, onError: err })}>
          {t('activation.save')}</button>
        <button type="button" className="btn" data-testid="pay-wipe" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ provider: body.provider, environment: body.environment,
              client_id: '', clear_secret: true, enabled: false,
              currency: 'USD', test_path: '/health', checkout_path: '/checkout',
              clear_webhook_secret: true, status_path: '/status', refund_path: '/refund',
              cancel_path: '/cancel', settlement_timeout_minutes: 1440,
              min_amount_minor: 0, max_amount_minor: 0, allowed_currencies: [],
              allowed_countries: [], three_d_secure: 'when_supported',
              marketplace_enabled: false, marketplace_seller_id: '', marketplace_fee_bps: 0,
              reason, version: cur.version },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); setResult(null); toast(t('activation.wiped')); }, onError: err })}>
          {t('activation.wipe')}</button>
        <button type="button" className="btn" data-testid="pay-rotate-secret" disabled={rotate.isPending || !f.secret || reason.trim().length < 3}
          onClick={() => rotate.mutate({ secret: f.secret, reason, version: cur.version, provider: f.provider, environment: f.environment },
            { onSuccess: () => { setForm(null); setReason(''); toast(t('activation.pay_secret_rotated_done')); }, onError: err })}>
          {t('activation.pay_rotate_secret')}</button>
        <button type="button" className="btn" data-testid="pay-revoke-secret" disabled={revoke.isPending || !cur.has_secret || reason.trim().length < 3}
          onClick={() => revoke.mutate({ reason, version: cur.version, provider: f.provider, environment: f.environment },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); toast(t('activation.pay_secret_revoked_done')); }, onError: err })}>
          {t('activation.pay_revoke_secret')}</button>
        <button type="button" className="btn" data-testid="pay-delete-all"
          disabled={deleteAll.isPending || reason.trim().length < 3}
          onClick={() => deleteAll.mutate({ reason },
            { onSuccess: () => { setForm(null); setEnabled(null); setMarketplaceOn(null); setReason('');
                toast(t('activation.pay_deleted_all', { defaultValue: 'Payment settings deleted / حُذفت إعدادات الدفع' })); },
              onError: err })}>
          {t('activation.pay_delete_all', { defaultValue: 'Delete all payment settings / حذف كل إعدادات الدفع' })}</button>
        <label className="block text-sm">{t('activation.pay_invoice_id')}
          <input className="input mt-1 w-full font-mono" dir="ltr" data-testid="pay-invoice-id" value={invoiceId}
            onChange={(e) => setInvoiceId(e.target.value)} autoComplete="off" /></label>
        <button type="button" className="btn" data-testid="pay-checkout"
          disabled={checkout.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => checkout.mutate({ invoice_id: invoiceId,
            idempotency_key: `invoice-${invoiceId}-${Date.now().toString(36)}`,
            success_url: `${window.location.origin}/admin/settings/data/activation`,
            cancel_url: `${window.location.origin}/admin/settings/data/activation`, reason,
            provider: f.provider, environment: f.environment },
            { onSuccess: (r) => setResult(`${r.settlement_state}: ${r.url}`), onError: err })}>
          {t('activation.pay_checkout_invoice')}</button>
        <button type="button" className="btn" data-testid="pay-settlement-status"
          disabled={settlement.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => settlement.mutate({ invoice_id: invoiceId, reason },
            { onSuccess: (r) => setResult(r.settlement_state), onError: err })}>
          {t('activation.pay_settlement_status')}</button>
        <label className="block text-sm">{t('activation.pay_refund_amount')}
          <input className="input mt-1 w-full font-mono" dir="ltr" type="number" min="1"
            data-testid="pay-refund-amount" value={refundAmount}
            onChange={(e) => setRefundAmount(e.target.value)} autoComplete="off" /></label>
        <button type="button" className="btn" data-testid="pay-refund"
          disabled={refund.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => refund.mutate({ invoice_id: invoiceId, confirm: true, reason,
              amount_minor: refundAmount ? Number(refundAmount) : undefined },
            { onSuccess: (r) => setResult(r.settlement_state), onError: err })}>
          {t('activation.pay_refund')}</button>
        <button type="button" className="btn" data-testid="pay-cancel"
          disabled={cancel.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => cancel.mutate({ invoice_id: invoiceId, confirm: true, reason },
            { onSuccess: (r) => setResult(r.settlement_state), onError: err })}>
          {t('activation.pay_cancel')}</button>
      </div>
      <div className="space-y-2 border-t border-line pt-3" data-testid="pay-disputes">
        <h4 className="font-semibold">{t('activation.pay_disputes_title')}</h4>
        <p className="text-sm text-mute">{t('activation.pay_disputes_note')}</p>
        <label className="block text-sm">{t('activation.pay_dispute_evidence')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="pay-dispute-evidence" value={evidenceText}
            onChange={(e) => setEvidenceText(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="pay-disputes-list"
            disabled={listDisputes.isPending || f.provider === 'generic' || reason.trim().length < 3}
            onClick={() => listDisputes.mutate({ provider: f.provider, environment: f.environment, limit: 50, reason },
              { onSuccess: (r) => { setDisputes(r.items); setDisputeCursor(r.next_cursor); }, onError: err })}>
            {t('activation.pay_disputes_list')}</button>
          {disputeCursor && (
            <button type="button" className="btn" data-testid="pay-disputes-next"
              disabled={listDisputes.isPending || reason.trim().length < 3}
              onClick={() => listDisputes.mutate({ provider: f.provider, environment: f.environment, limit: 50, cursor: disputeCursor, reason },
                { onSuccess: (r) => { setDisputes([...disputes, ...r.items]); setDisputeCursor(r.next_cursor); }, onError: err })}>
              {t('activation.pay_disputes_next')}</button>
          )}
        </div>
        {disputes.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`pay-dispute-${d.id}`}>
            <span className="font-mono" dir="ltr">{d.id}</span>
            <span>{d.state}</span>
            {d.amount_minor !== null && <span>{d.amount_minor} {d.currency}</span>}
            {d.reason && <span className="text-mute">{d.reason}</span>}
            <button type="button" className="btn" data-testid={`pay-dispute-${d.id}-evidence`}
              disabled={disputeAction.isPending || !invoiceId || evidenceText.trim().length < 3 || reason.trim().length < 3}
              onClick={() => disputeAction.mutate({ invoice_id: invoiceId, dispute_id: d.id, action: 'evidence', evidence_text: evidenceText, confirm: true, reason },
                { onSuccess: (r) => setResult(`${r.dispute_id}: ${r.dispute_state}`), onError: err })}>
              {t('activation.pay_dispute_submit_evidence')}</button>
            <button type="button" className="btn" data-testid={`pay-dispute-${d.id}-accept`}
              disabled={disputeAction.isPending || !invoiceId || reason.trim().length < 3}
              onClick={() => disputeAction.mutate({ invoice_id: invoiceId, dispute_id: d.id, action: 'accept', evidence_text: evidenceText, confirm: true, reason },
                { onSuccess: (r) => setResult(`${r.dispute_id}: ${r.dispute_state}`), onError: err })}>
              {t('activation.pay_dispute_accept')}</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function LicenseKeySection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useLicenseKey(); const save = useSaveLicenseKey(); const test = useTestLicenseKey();
  const [pem, setPem] = useState(''); const [enabled, setEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  if (!q.data) return null;
  const cur = q.data; const on = enabled ?? cur.enabled;
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-license-key">
      <UnsavedGuard scope="settings" dirty={pem !== '' || enabled !== null || reason !== ''} label={t('activation.lic_title')} />
      <div><h3 className="font-semibold">{t('activation.lic_title')}</h3>
      <p className="text-sm text-mute">{t('activation.lic_note')}</p></div>
      {cur.has_key && <p className="text-sm font-mono" dir="ltr" data-testid="lic-fingerprint">{cur.fingerprint}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="lic-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('activation.lic_enabled')}</label>
      <label className="block text-sm">{t('activation.lic_pem')}
        <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={4} data-testid="lic-pem" value={pem}
          onChange={(e) => setPem(e.target.value)} autoComplete="off" /></label>
      <label className="block text-sm">{t('activation.lic_file')}
        <input className="input mt-1 w-full" type="file" accept=".pem,.pub,.txt,text/plain" data-testid="lic-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setPem); }} /></label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="lic-confirm-replace" checked={confirmReplace}
          onChange={(e) => setConfirmReplace(e.target.checked)} />
        {t('activation.lic_confirm_replace')}</label>
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="lic-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="lic-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="lic-test" disabled={!pem || test.isPending}
          onClick={() => test.mutate({ public_key_pem: pem }, { onSuccess: (r) => setResult(r.detail), onError: err })}>{t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="lic-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ enabled: on, public_key_pem: pem, confirm_replace: confirmReplace, reason, version: cur.version },
            { onSuccess: () => { setPem(''); setEnabled(null); setReason(''); toast(t('activation.saved')); }, onError: err })}>
          {t('activation.save')}</button>
        <button type="button" className="btn" data-testid="lic-wipe" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ enabled: false, public_key_pem: '', clear_key: true, confirm_replace: confirmReplace, reason, version: cur.version },
            { onSuccess: () => { setPem(''); setEnabled(null); setReason(''); toast(t('activation.wiped')); }, onError: err })}>
          {t('activation.wipe')}</button>
      </div>
    </div>
  );
}

function VoiceMeetingSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useVoiceMeetingSettings(); const save = useSaveVoiceMeeting(); const test = useTestVoiceMeeting();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [flags, setFlags] = useState<Record<string, boolean> | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { provider: cur.provider, base_url: cur.base_url, region: cur.region,
    model: cur.model, translation_model: cur.translation_model,
    source_language: cur.source_language, target_languages: cur.target_languages.join(', '),
    retention_days: String(cur.retention_days),
    voiceover_rate: String(cur.voiceover_rate), secret: '' };
  const fl = flags ?? { enabled: cur.enabled, captions_enabled: cur.captions_enabled,
    translation_enabled: cur.translation_enabled, transcription_enabled: cur.transcription_enabled,
    voiceover_enabled: cur.voiceover_enabled,
    store_transcript: cur.store_transcript };
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  const body = { provider: f.provider as typeof cur.provider,
    base_url: f.base_url, region: f.region, model: f.model,
    translation_model: f.translation_model, source_language: f.source_language || 'auto',
    target_languages: f.target_languages.split(/[\\s,]+/).map((x) => x.trim()).filter(Boolean),
    retention_days: Number(f.retention_days) || 30,
    captions_enabled: fl.captions_enabled, translation_enabled: fl.translation_enabled,
    transcription_enabled: fl.transcription_enabled,
    voiceover_enabled: fl.voiceover_enabled,
    voiceover_rate: Math.min(2, Math.max(0.5, Number(f.voiceover_rate) || 1)),
    store_transcript: fl.store_transcript,
    secret: f.secret || undefined };
  const err = (e: { problem?: { detail?: string; code?: string } }) =>
    setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  const check = (key: string, label: string, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={fl[key]}
        onChange={(e) => setFlags({ ...fl, [key]: e.target.checked })} />{label}
    </label>
  );
  const field = (key: string, label: string, testid: string, type = 'text') => (
    <label className="block text-sm">{label}
      <input className="input mt-1 w-full" dir="ltr" type={type} data-testid={testid} value={f[key]}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        onChange={(e) => set(key, e.target.value)} /></label>
  );
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-voice-meeting">
      <UnsavedGuard scope="settings" dirty={form !== null || flags !== null || reason !== ''}
        label={t('activation.voice_title')} />
      <div><h3 className="font-semibold">{t('activation.voice_title')}</h3>
      <p className="text-sm text-mute">{t('activation.voice_note')}</p></div>
      <p className="text-sm" data-testid="voice-state">
        {t(cur.enabled ? 'activation.on' : 'activation.off')}
        {cur.has_secret ? ` · ${t('activation.has_secret')}` : ''}</p>
      {check('enabled', t('activation.turn_on'), 'voice-enabled')}
      <label className="block text-sm">{t('activation.voice_provider')}
        <select className="input mt-1 w-full" data-testid="voice-provider" value={f.provider}
          onChange={(e) => set('provider', e.target.value)}>
          <option value="browser">{t('activation.voice_browser')}</option>
          <option value="openai">OpenAI</option>
          <option value="azure">Azure</option>
          <option value="deepgram">Deepgram</option>
          <option value="google">Google</option>
          <option value="custom">{t('activation.voice_custom')}</option>
        </select></label>
      {field('base_url', t('activation.voice_base_url'), 'voice-base-url')}
      {field('region', t('activation.voice_region'), 'voice-region')}
      {field('model', t('activation.voice_model'), 'voice-model')}
      {field('translation_model', t('activation.voice_translation_model'), 'voice-translation-model')}
      {field('source_language', t('activation.voice_source_language'), 'voice-source-language')}
      {field('target_languages', t('activation.voice_target_languages'), 'voice-target-languages')}
      {field('secret', t('activation.voice_key'), 'voice-secret', 'password')}
      {check('captions_enabled', t('activation.voice_captions'), 'voice-captions')}
      {check('translation_enabled', t('activation.voice_translation'), 'voice-translation')}
      {check('transcription_enabled', t('activation.voice_transcription'), 'voice-transcription')}
      {check('voiceover_enabled', t('activation.voice_voiceover'), 'voice-voiceover')}
      {field('voiceover_rate', t('activation.voice_voiceover_rate'), 'voice-voiceover-rate', 'number')}
      {check('store_transcript', t('activation.voice_store_transcript'), 'voice-store-transcript')}
      {field('retention_days', t('activation.voice_retention_days'), 'voice-retention-days', 'number')}
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="voice-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="voice-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="voice-test" disabled={test.isPending}
          onClick={() => test.mutate(body, { onSuccess: (r) => setResult(r.detail), onError: err })}>
          {t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="voice-save"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: fl.enabled, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setFlags(null); setReason(''); toast(t('activation.saved')); },
              onError: err })}>{t('activation.save')}</button>
        <button type="button" className="btn" data-testid="voice-wipe"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: false, secret: undefined,
              clear_secret: true, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setFlags(null); setReason(''); toast(t('activation.wiped')); },
              onError: err })}>{t('activation.wipe')}</button>
      </div>
    </div>
  );
}

function LanguageSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useLanguages(); const test = useTestLanguage(); const save = useSaveLanguage();
  const toggle = useSetLanguageEnabled(); const wipe = useWipeLanguage();
  const [text, setText] = useState(''); const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const pack = () => { try { return JSON.parse(text) as unknown; } catch { setResult(t('activation.lang_bad_json')); return null; } };
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  const apply = async (code: string, dir: 'ltr' | 'rtl') => {
    const generation = nextLanguageGeneration();
    const data = await api.get<{ translations: Record<string, string> }>(`/settings/languages/${code}`);
    await applyLanguagePack(code, dir, data.translations, generation);
    toast(t('activation.lang_applied'));
  };
  const returned = (code: string) => {
    const back = forgetLanguagePack(code);
    if (back) toast(t('activation.lang_returned', { name: back === 'ar' ? 'العربية' : 'English' }));
  };
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-languages">
      <UnsavedGuard scope="settings" dirty={text !== '' || reason !== ''} label={t('activation.lang_title')} />
      <div><h3 className="font-semibold">{t('activation.lang_title')}</h3>
      <p className="text-sm text-mute">{t('activation.lang_note')}</p></div>
      <label className="block text-sm">{t('activation.lang_file')}
        <input className="input mt-1 w-full" type="file" accept=".json,application/json" data-testid="lang-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setText); }} /></label>
      <label className="block text-sm">{t('activation.lang_json')}
        <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={5} data-testid="lang-json" value={text}
          onChange={(e) => setText(e.target.value)} /></label>
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="lang-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="lang-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="lang-test" disabled={!text || test.isPending}
          onClick={() => { const p = pack(); if (p) test.mutate({ pack: p }, { onSuccess: (r) => setResult(r.detail), onError: err }); }}>
          {t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="lang-save"
          disabled={!text || save.isPending || reason.trim().length < 3}
          onClick={() => { const p = pack(); if (p) save.mutate({ pack: p, enabled: false, reason },
            { onSuccess: (r) => { setText(''); setReason('');
              toast(t(r.completeness.complete ? 'activation.saved' : 'activation.lang_saved_draft')); }, onError: err }); }}>
          {t('activation.lang_add')}</button>
      </div>
      {(q.data?.items ?? []).map((lang) => (
        <div key={lang.code} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm" data-testid={`lang-${lang.code}`}>
          <span className="font-semibold">{lang.name}</span>
          <span className="font-mono text-xs">{lang.code} · {lang.dir} · {lang.keys}</span>
          <span className="chip bg-card2 text-mute">{t(lang.enabled ? 'activation.on' : 'activation.off')}</span>
          <span className="chip bg-card2 text-mute" data-testid={`lang-completeness-${lang.code}`}>
            {t(lang.completeness.complete ? 'activation.lang_complete' : 'activation.lang_draft')}
            {' · '}{t('activation.lang_completeness', { percent: lang.completeness.percent,
              missing: lang.completeness.missing_count, errors: lang.completeness.error_count,
              extra: lang.completeness.extra_count })}
            {lang.completeness.stale ? ` · ${t('activation.lang_stale')}` : ''}
          </span>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-apply-${lang.code}`}
            disabled={!lang.enabled || !lang.completeness.complete}
            onClick={() => void apply(lang.code, lang.dir)}>{t('activation.lang_apply')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-toggle-${lang.code}`}
            disabled={toggle.isPending || reason.trim().length < 3}
            onClick={() => toggle.mutate({ code: lang.code, enabled: !lang.enabled, reason }, { onError: err, onSuccess: () => { if (lang.enabled) returned(lang.code); } })}>
            {t(lang.enabled ? 'activation.turn_off' : 'activation.turn_on')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-wipe-${lang.code}`}
            disabled={wipe.isPending || reason.trim().length < 3}
            onClick={() => wipe.mutate({ code: lang.code, reason }, { onError: err, onSuccess: () => returned(lang.code) })}>{t('activation.wipe')}</button>
        </div>
      ))}
    </div>
  );
}
