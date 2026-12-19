import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCheckout, useLanguages, useSettlementStatus, useLicenseKey, usePaymentSettings, useSaveLanguage, useSaveLicenseKey,
  useRevokePaymentSecret, useRotatePaymentSecret, useSavePayment, useSetLanguageEnabled, useTestLanguage, useTestLicenseKey, useTestPayment, useWipeLanguage,
} from '@/api/activation';
import { api } from '@/api/client';
import { applyLanguagePack, forgetLanguagePack, nextLanguageGeneration } from '@/i18n';
import { useToast } from '@/components/Toast';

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
      <LanguageSection />
    </section>
  );
}

function PaymentSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = usePaymentSettings(); const save = useSavePayment(); const test = useTestPayment(); const checkout = useCheckout();
  const settlement = useSettlementStatus();
  const rotate = useRotatePaymentSecret(); const revoke = useRevokePaymentSecret();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState('');
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { provider: cur.provider, base_url: cur.base_url, client_id: cur.client_id, secret: '',
    currency: cur.currency, test_path: cur.test_path, checkout_path: cur.checkout_path,
    webhook_secret: '', status_path: cur.status_path,
    settlement_timeout_minutes: String(cur.settlement_timeout_minutes) };
  const on = enabled ?? cur.enabled;
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  const body = { provider: f.provider as 'stripe' | 'paypal' | 'generic', base_url: f.base_url || undefined,
    client_id: f.client_id, secret: f.secret || undefined, currency: f.currency,
    test_path: f.test_path, checkout_path: f.checkout_path,
    webhook_secret: f.webhook_secret || undefined, status_path: f.status_path,
    settlement_timeout_minutes: Number(f.settlement_timeout_minutes) || 1440 };
  const field = (k: string, label: string, type = 'text') => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" type={type} data-testid={`pay-${k}`} value={f[k]}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" /></label>
  );
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-payment">
      <div><h3 className="font-semibold">{t('activation.pay_title')}</h3>
      <p className="text-sm text-mute">{t('activation.pay_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pay-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('activation.pay_enabled')}</label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">{t('activation.pay_provider')}
          <select className="input mt-1 w-full" data-testid="pay-provider" value={f.provider} onChange={(e) => set('provider', e.target.value)}>
            <option value="stripe">Stripe</option><option value="paypal">PayPal</option>
            <option value="generic">{t('activation.pay_generic')}</option></select></label>
        {field('base_url', 'activation.pay_base_url')}{field('client_id', 'activation.pay_client_id')}
        {field('secret', 'activation.pay_secret', 'password')}{field('currency', 'activation.pay_currency')}
        {field('webhook_secret', 'activation.pay_webhook_secret', 'password')}
        {f.provider === 'generic' && <>{field('test_path', 'activation.pay_test_path')}{field('checkout_path', 'activation.pay_checkout_path')}{field('status_path', 'activation.pay_status_path')}</>}
        {field('settlement_timeout_minutes', 'activation.pay_settlement_timeout', 'number')}
      </div>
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
          onClick={() => test.mutate(body, { onSuccess: (r) => setResult(r.detail), onError: err })}>{t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="pay-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: on, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); toast(t('activation.saved')); }, onError: err })}>
          {t('activation.save')}</button>
        <button type="button" className="btn" data-testid="pay-wipe" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ provider: 'stripe', client_id: '', clear_secret: true, enabled: false,
              currency: 'USD', test_path: '/health', checkout_path: '/checkout',
              clear_webhook_secret: true, status_path: '/status', settlement_timeout_minutes: 1440,
              reason, version: cur.version },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); setResult(null); toast(t('activation.wiped')); }, onError: err })}>
          {t('activation.wipe')}</button>
        <button type="button" className="btn" data-testid="pay-rotate-secret" disabled={rotate.isPending || !f.secret || reason.trim().length < 3}
          onClick={() => rotate.mutate({ secret: f.secret, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setReason(''); toast(t('activation.pay_secret_rotated_done')); }, onError: err })}>
          {t('activation.pay_rotate_secret')}</button>
        <button type="button" className="btn" data-testid="pay-revoke-secret" disabled={revoke.isPending || !cur.has_secret || reason.trim().length < 3}
          onClick={() => revoke.mutate({ reason, version: cur.version },
            { onSuccess: () => { setForm(null); setEnabled(null); setReason(''); toast(t('activation.pay_secret_revoked_done')); }, onError: err })}>
          {t('activation.pay_revoke_secret')}</button>
        <label className="block text-sm">{t('activation.pay_invoice_id')}
          <input className="input mt-1 w-full font-mono" dir="ltr" data-testid="pay-invoice-id" value={invoiceId}
            onChange={(e) => setInvoiceId(e.target.value)} autoComplete="off" /></label>
        <button type="button" className="btn" data-testid="pay-checkout"
          disabled={checkout.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => checkout.mutate({ invoice_id: invoiceId,
            idempotency_key: `invoice-${invoiceId}-${Date.now().toString(36)}`,
            success_url: `${window.location.origin}/admin/settings/data/activation`,
            cancel_url: `${window.location.origin}/admin/settings/data/activation`, reason },
            { onSuccess: (r) => setResult(`${r.settlement_state}: ${r.url}`), onError: err })}>
          {t('activation.pay_checkout_invoice')}</button>
        <button type="button" className="btn" data-testid="pay-settlement-status"
          disabled={settlement.isPending || !invoiceId || reason.trim().length < 3}
          onClick={() => settlement.mutate({ invoice_id: invoiceId, reason },
            { onSuccess: (r) => setResult(r.settlement_state), onError: err })}>
          {t('activation.pay_settlement_status')}</button>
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
