import { MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSmsDeliveries, useSmsOptIn, useSmsSettings, useSmsTest } from '@/api/smsChannel';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * SMS as a channel of the central notifications unit (C1-6, migration 10282). A number receives SMS only with an
 * explicit opt-in; every message is a short template (Arabic/English) with no sensitive numbers to outside contacts;
 * a monthly cap applies per recipient; every message is logged with its result. Messages are queued for the provider
 * adapter connected in Connect — nothing is sent until a provider is connected there.
 */
export function SmsChannelPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const settings = useSmsSettings();
  const deliveries = useSmsDeliveries();
  const [phone, setPhone] = useState('');
  const [optedIn, setOptedIn] = useState(true);
  const [template, setTemplate] = useState<'ar' | 'en'>('ar');
  const [err, setErr] = useState<string | null>(null);
  const optIn = useSmsOptIn();
  const test = useSmsTest();
  const doOptIn = () => {
    setErr(null);
    optIn.mutate({ phone: phone.trim(), opted_in: optedIn }, { onSuccess: () => toast(t('smsChannel.optin_saved')), onError: (e) => setErr(errText(e, t)) });
  };
  const doTest = () => {
    setErr(null);
    test.mutate({ phone: phone.trim(), template_key: template }, { onSuccess: (r) => toast(`${t('smsChannel.test_queued')} (${r.delivery_id})`), onError: (e) => setErr(errText(e, t)) });
  };

  if (!settings.data || !deliveries.data) return <div data-testid="page-sms-channel"><PageHeader title={t('smsChannel.title')} subtitle={t('smsChannel.subtitle')} /><QueryFallback queries={[settings, deliveries]} testid="sms-channel-loading" /></div>;
  if (!settings.data.enabled) return <div data-testid="page-sms-channel"><PageHeader title={t('smsChannel.title')} subtitle={t('smsChannel.subtitle')} /><EmptyState title={t('smsChannel.disabled')} /></div>;
  return (
    <div data-testid="page-sms-channel" className="space-y-4">
      <PageHeader title={t('smsChannel.title')} subtitle={t('smsChannel.subtitle')} />
      <p className="text-sm text-mute">{t('smsChannel.provider_line', { provider: settings.data.provider || '—', cap: settings.data.monthly_cap_per_recipient })}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" aria-label={t('smsChannel.consent')}>
          <h2 className="flex items-center gap-2 text-sm font-bold"><MessageSquareText size={16} aria-hidden /> {t('smsChannel.consent')}</h2>
          <label className="block text-sm">{t('smsChannel.phone')}
            <input className="input mt-1 w-full" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+218900000000" data-testid="sms-channel-phone" />
          </label>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={optedIn} onChange={(e) => setOptedIn(e.target.checked)} data-testid="sms-channel-optin" />{t('smsChannel.optin')}</label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={!phone.trim() || optIn.isPending} onClick={doOptIn} data-testid="sms-channel-save-optin">{t('smsChannel.save_optin')}</button>
            <select className="input" value={template} onChange={(e) => setTemplate(e.target.value as 'ar' | 'en')} aria-label={t('smsChannel.template')} data-testid="sms-channel-template">
              <option value="ar">{t('smsChannel.arabic')}</option><option value="en">{t('smsChannel.english')}</option>
            </select>
            <button type="button" className="btn" disabled={!phone.trim() || test.isPending} onClick={doTest} data-testid="sms-channel-test">{t('smsChannel.test')}</button>
          </div>
          {err && <p className="text-sm text-bad" role="alert" data-testid="sms-channel-error">{err}</p>}
          <p className="text-xs text-mute">{t('smsChannel.test_note')}</p>
        </section>
        <section className="card space-y-2 p-4" aria-label={t('smsChannel.deliveries')}>
          <h2 className="text-sm font-bold">{t('smsChannel.deliveries')}</h2>
          {deliveries.data.length === 0 ? <p className="text-sm text-mute" data-testid="sms-channel-none">{t('smsChannel.no_deliveries')}</p> : (
            <ul className="space-y-1 text-sm" data-testid="sms-channel-list">
              {deliveries.data.map((d) => <li key={d.id}>{d.phone} — {d.kind} — {t(`smsChannel.status_${d.status}`)} — {d.created_at}{d.error ? ` (${d.error})` : ''}</li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
