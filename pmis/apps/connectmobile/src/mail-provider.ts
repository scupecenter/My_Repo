/**
 * Package 7 (Resend / SendGrid / Mailgun) on Connect Mobile: the phone shows
 * the mail provider state the admin activated in Settings — provider, state
 * and 24h counts only. No API key, webhook secret or recipient ever reaches
 * the mobile client; activation stays in Settings (OFF by default there).
 */
export type MailProviderKey = 'resend' | 'sendgrid' | 'mailgun' | 'smtp' | null;

export interface MailProviderStatus {
  enabled: boolean;
  provider: MailProviderKey;
  state: 'disabled' | 'unverified' | 'verified' | 'failing';
  counts: { queued: number; sent_24h: number; dead_24h: number; suppressed_24h: number };
  verified_at: string | null;
  last_sent_at: string | null;
}

export interface MailProviderCard {
  /** Central catalogue tab 2 (messaging_notifications), package 7. */
  tab: 2; tab_key: 'messaging_notifications'; catalog_id: string | null;
  provider_label_en: string;
  provider_label_ar: string;
  state_label_en: string;
  state_label_ar: string;
  /** True only for an API provider (Resend/SendGrid/Mailgun), not SMTP/off. */
  is_api_provider: boolean;
  sent_24h: number;
  dead_24h: number;
  suppressed_24h: number;
}

const PROVIDER_LABEL: Record<string, [string, string]> = {
  resend: ['Resend', 'Resend'],
  sendgrid: ['SendGrid', 'SendGrid'],
  mailgun: ['Mailgun', 'Mailgun'],
  smtp: ['SMTP', 'SMTP'],
};
const STATE_LABEL: Record<MailProviderStatus['state'], [string, string]> = {
  disabled: ['Off', 'مطفأ'],
  unverified: ['Not tested yet', 'لم يُختبر بعد'],
  verified: ['Verified', 'موثّق'],
  failing: ['Failing', 'يفشل'],
};

/** Pure card model for the mobile surface; unknown shapes read as off. */
export function mailProviderCard(raw: unknown): MailProviderCard {
  const o = (raw ?? {}) as Partial<MailProviderStatus>;
  const provider = typeof o.provider === 'string' ? o.provider : null;
  const state = o.state && o.state in STATE_LABEL ? o.state : 'disabled';
  const counts = (o.counts ?? {}) as Partial<MailProviderStatus['counts']>;
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const [labelEn, labelAr] = PROVIDER_LABEL[provider ?? ''] ?? ['Mail', 'البريد'];
  const [stateEn, stateAr] = STATE_LABEL[state];
  return {
    tab: 2, tab_key: 'messaging_notifications', catalog_id: provider,
    provider_label_en: labelEn,
    provider_label_ar: labelAr,
    state_label_en: stateEn,
    state_label_ar: stateAr,
    is_api_provider: provider === 'resend' || provider === 'sendgrid' || provider === 'mailgun',
    sent_24h: num(counts.sent_24h),
    dead_24h: num(counts.dead_24h),
    suppressed_24h: num(counts.suppressed_24h),
  };
}
